import argparse
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ProcessPoolExecutor
from contextlib import contextmanager
from multiprocessing import get_context
from pathlib import Path

from common import die, read_json, require_setup, workdir_from

require_setup()

import imageio_ffmpeg
from PIL import Image, ImageDraw, ImageFont
from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright

WIDTH, HEIGHT = 1920, 1080
SEEK_TIMEOUT_MS = 30000
THUMB_WIDTH, THUMB_HEIGHT, LABEL_HEIGHT, ROWS_PER_SHEET, COLUMNS = 640, 360, 36, 3, 4
SUBTITLE_AREA = 120
CHROMIUM_ARGS = [
    "--force-color-profile=srgb",
    "--font-render-hinting=none",
    "--disable-partial-raster",
    "--disable-skia-runtime-opts",
    "--disable-threaded-animation",
    "--disable-checker-imaging",
]

SEEK_JS = """async ([t, timeout]) => {
  const late = new Promise((_, reject) =>
    setTimeout(() => reject(new Error(`seek(${t}) did not resolve within ${timeout} ms`)), timeout));
  await Promise.race([Promise.resolve(window.seek(t)), late]);
  await document.fonts.ready;
  if (document.getAnimations().some((a) => a.playState === "running"))
    throw new Error("a CSS or Web Animation is running on the wall clock; draw that motion from seek(t) instead");
  const painted = () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  // Rebuilding the render tree drops cached layers, which otherwise shift text antialiasing by seek history.
  const root = document.documentElement;
  const display = root.style.display;
  root.style.display = "none";
  await painted();
  root.style.display = display;
  await painted();
}"""

OVERFLOW_JS = r"""(reserved) => {
  const chain = (el) => (el ? [el, ...chain(el.parentElement)] : []);
  const shown = (el) => chain(el).every((node) => {
    const s = getComputedStyle(node);
    return s.display !== "none" && s.visibility !== "hidden" && Number(s.opacity) > 0.05;
  });
  const outside = (r, box, slack) =>
    r.left < box.left - slack || r.right > box.right + slack ||
    r.top < box.top - slack || r.bottom > box.bottom + slack;
  const viewport = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
  const opacity = (el) => chain(el).reduce((o, node) => o * Number(getComputedStyle(node).opacity), 1);
  const solid = (el) => shown(el) && getComputedStyle(el).visibility !== "hidden" && opacity(el) >= 0.35;
  const nameOf = (el) => el.tagName.toLowerCase() + (el.id ? `#${el.id}` : "") +
    [...el.classList].map((c) => `.${c}`).join("");
  const textRects = (el) => [...el.childNodes]
    .filter((n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim())
    .flatMap((n) => {
      const range = document.createRange();
      range.selectNodeContents(n);
      return [...range.getClientRects()];
    });
  // Line boxes carry leading above and below the glyphs, which would read as false contact.
  const glyphs = (el) => textRects(el).map((r) => {
    const lead = parseFloat(getComputedStyle(el).fontSize) * 0.18;
    return { left: r.left + 1, right: r.right - 1, top: r.top + lead, bottom: r.bottom - lead };
  });
  const painted = (value) => value !== "none" && value !== "transparent" && !/, 0\)$/.test(value);
  const all = [...document.body.querySelectorAll("*")];
  const labels = all.filter((el) => solid(el) && !el.closest("[data-allow-overflow]"))
    .map((el) => ({ el, rects: glyphs(el), card: el.closest(".card, #example") }))
    .filter((label) => label.rects.length);
  const shapes = all.filter((el) => el instanceof SVGGeometryElement && !el.closest("[data-allow-overflow]") && solid(el))
    .filter((el) => el.tagName !== "line" && (el.tagName !== "path" || /z\s*$/i.test(el.getAttribute("d") ?? "")))
    .filter((el) => painted(getComputedStyle(el).fill) || painted(getComputedStyle(el).stroke))
    .filter((el) => el.getBBox().width > 4 && el.getBBox().height > 4);
  const cards = all.filter((el) => el.matches(".card, #example") && solid(el));
  const touches = (a, b) =>
    Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2;
  const crosses = (shape, rect) => {
    const style = getComputedStyle(shape);
    const pad = 2 + (painted(style.stroke) ? parseFloat(style.strokeWidth) / 2 : 0);
    const toShape = shape.getScreenCTM().inverse();
    const along = (from, to) => [0, 0.25, 0.5, 0.75, 1].map((f) => from + (to - from) * f);
    const inside = along(rect.left - pad, rect.right + pad).flatMap((x) =>
      along(rect.top - pad, rect.bottom + pad).map((y) => shape.isPointInFill(new DOMPoint(x, y).matrixTransform(toShape))));
    return inside.some(Boolean) && !inside.every(Boolean);
  };
  const collisions = ({ el, rects, card }) => {
    if (document.body.dataset.moving === "true") return [];
    if (card) {
      const box = card.getBoundingClientRect();
      const spills = rects.some((r) => outside(r, { left: box.left + 4, right: box.right - 4, top: box.top + 2, bottom: box.bottom - 2 }, 0));
      return spills ? ["spills out of the example card"] : [];
    }
    const shape = shapes.find((s) => rects.some((r) => crosses(s, r)));
    const covered = cards.find((c) => rects.some((r) => touches(r, c.getBoundingClientRect())));
    const other = labels.find((label) => label.el !== el && !label.card && !el.contains(label.el) && !label.el.contains(el) &&
      label.rects.some((a) => rects.some((b) => touches(a, b))));
    return [
      shape ? `crosses the outline of ${nameOf(shape)}` : null,
      covered ? "is covered by the example card" : null,
      other ? `overlaps the text "${other.el.textContent.trim().slice(0, 30)}"` : null,
    ].filter(Boolean);
  };
  const problems = (el) => {
    const rects = textRects(el);
    if (!rects.length || !shown(el) || el.closest("[data-allow-overflow]")) return [];
    const slack = Math.max(2, parseFloat(getComputedStyle(el).fontSize) * 0.25);
    const out = (box, s) => rects.some((r) => outside(r, box, s));
    const block = chain(el).find((n) => getComputedStyle(n).display !== "inline");
    const clipped = chain(el).some((n) =>
      n !== document.documentElement && n !== document.body &&
      getComputedStyle(n).overflow !== "visible" && out(n.getBoundingClientRect(), slack));
    const kind =
      out(viewport, 1) ? "leaves the viewport" :
      clipped ? "is clipped by a container" :
      block && !(el instanceof SVGElement) && out(block.getBoundingClientRect(), slack) ? "overflows its box" :
      null;
    const low = rects.some((r) => r.bottom > innerHeight - reserved + 1);
    const label = labels.find((entry) => entry.el === el);
    const kinds = [kind, low ? `enters the bottom ${reserved}px (subtitle area)` : null, ...(label ? collisions(label) : [])]
      .filter(Boolean);
    if (!kinds.length) return [];
    const name = nameOf(el);
    return kinds.map((problem) => ({ element: name, problem, text: el.textContent.trim().slice(0, 60) }));
  };
  return [...document.body.querySelectorAll("*")].flatMap(problems);
}"""


class PageFailure(RuntimeError):
    pass


@contextmanager
def open_page(workdir, timeline):
    failures = []

    def check():
        if failures:
            raise PageFailure("the page reported errors:\n  " + "\n  ".join(dict.fromkeys(failures)))

    def block(route):
        failures.append(f"external request blocked (use local files): {route.request.url}")
        route.abort()

    def block_socket(socket):
        failures.append(f"external websocket blocked: {socket.url}")
        socket.close()

    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(args=CHROMIUM_ARGS)
        try:
            context = browser.new_context(viewport={"width": WIDTH, "height": HEIGHT}, device_scale_factor=1)
            context.route(re.compile(r"^https?://"), block)
            context.route_web_socket(re.compile(r".*"), block_socket)
            context.add_init_script(f"window.TIMELINE = {json.dumps(timeline)};")
            page = context.new_page()
            page.on("pageerror", lambda error: failures.append(f"page error: {error.message}"))
            page.on("console", lambda m: m.type == "error" and failures.append(f"console error: {m.text}"))
            page.on("requestfailed", lambda r: failures.append(f"request failed: {r.url} ({r.failure})"))
            page.goto((workdir / "index.html").as_uri(), wait_until="load")
            page.evaluate("async () => { await document.fonts.ready; }")
            check()
            if not page.evaluate("typeof window.seek === 'function'"):
                raise PageFailure("index.html does not define window.seek(t); see assets/template.html")

            def seek(t):
                try:
                    page.evaluate(SEEK_JS, [t, SEEK_TIMEOUT_MS])
                except PlaywrightError as error:
                    failures.append(f"seek({t:.3f}) failed: {error.message.splitlines()[0]}")
                check()

            def shoot(path):
                page.screenshot(path=str(path), caret="hide")
                check()

            yield page, seek, shoot
        finally:
            browser.close()


def still_times(scene):
    start, end = scene["start"], scene["end"]
    inset = min(0.15, (end - start) / 4)
    third = (end - start) / 3
    # 0.6 of the template's arrival: the example is still travelling and the new picture is readable.
    arriving = start + min(0.9, (end - start) * 0.4) * 0.6
    return [("arriving", arriving), ("third", start + third), ("two-thirds", start + 2 * third),
            ("end", end - min(0.05, inset))]


def contact_sheet(rows, path):
    sheet = Image.new("RGB", (THUMB_WIDTH * COLUMNS + 8 * (COLUMNS - 1), (THUMB_HEIGHT + LABEL_HEIGHT) * len(rows) + 8 * (len(rows) - 1)), "#ff00aa")
    draw = ImageDraw.Draw(sheet)
    font = ImageFont.load_default(size=24)
    for row, stills in enumerate(rows):
        for column, (label, file) in enumerate(stills):
            x, y = column * (THUMB_WIDTH + 8), row * (THUMB_HEIGHT + LABEL_HEIGHT + 8)
            draw.rectangle((x, y, x + THUMB_WIDTH - 1, y + LABEL_HEIGHT - 1), fill="#000000")
            draw.text((x + 8, y + 5), label, fill="#ffffff", font=font)
            with Image.open(file) as image:
                sheet.paste(image.resize((THUMB_WIDTH, THUMB_HEIGHT), Image.LANCZOS), (x, y + LABEL_HEIGHT))
    sheet.save(path)


def print_warnings(page):
    for warning in page.evaluate("window.WARNINGS ?? []"):
        print(f"warning: {warning}", file=sys.stderr, flush=True)


def render_stills(workdir, timeline):
    out = workdir / "stills"
    shutil.rmtree(out, ignore_errors=True)
    out.mkdir()
    with open_page(workdir, timeline) as (page, seek, shoot):
        print_warnings(page)

        def still(number, scene, position, t):
            file = out / f"{number:02}-{re.sub(r'[^A-Za-z0-9_-]', '_', scene['id'])}-{position}.png"
            seek(t)
            shoot(file)
            return {"file": file, "label": f"{scene['id']}  {position}  t={t:.2f}s", "overflow": page.evaluate(OVERFLOW_JS, SUBTITLE_AREA)}

        rows = [
            [still(number, scene, position, t) for position, t in still_times(scene)]
            for number, scene in enumerate(timeline["scenes"], 1)
        ]

    sheets = [rows[i:i + ROWS_PER_SHEET] for i in range(0, len(rows), ROWS_PER_SHEET)]
    for number, chunk in enumerate(sheets, 1):
        path = out / f"contact-{number:02}.png"
        contact_sheet([[(s["label"], s["file"]) for s in row] for row in chunk], path)
        print(f"contact sheet: {path}")

    overflow = {s["file"].name: s["overflow"] for row in rows for s in row if s["overflow"]}
    (out / "overflow.json").write_text(json.dumps(overflow, indent=2) + "\n", encoding="utf-8")
    if not overflow:
        print("text overflow: none")
    for name, problems in overflow.items():
        for p in problems:
            print(f"text overflow: {name}: {p['element']} {p['problem']}: {p['text']!r}")


def render_chunk(job):
    workdir, timeline, frames_dir, fps, first, last = job
    with open_page(workdir, timeline) as (page, seek, shoot):
        if first == 0:
            print_warnings(page)
        for frame in range(first, last):
            seek(frame / fps)
            shoot(frames_dir / f"{frame:06}.png")


def ffmpeg(*args):
    return subprocess.run(
        [imageio_ffmpeg.get_ffmpeg_exe(), "-hide_banner", "-nostdin", *map(str, args)],
        capture_output=True, text=True,
    )


def encode(frames_dir, workdir, fps, target):
    result = ffmpeg(
        "-y", "-framerate", fps, "-i", frames_dir / "%06d.png",
        "-i", workdir / "narration.wav", "-i", workdir / "captions.srt",
        "-map", "0:v", "-map", "1:a", "-map", "2:s",
        "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709",
        "-c:v", "libx264", "-preset", "medium", "-crf", "18",
        "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709",
        "-c:a", "aac", "-b:a", "160k", "-ar", "48000",
        "-c:s", "mov_text", "-metadata:s:s:0", "language=eng", "-disposition:s:0", "default",
        "-movflags", "+faststart", target,
    )
    if result.returncode:
        die(f"ffmpeg encoding failed:\n{result.stderr[-2000:]}")


def found(pattern, text):
    match = re.search(pattern, text)
    return match.group(1) if match else None


def verify(target, expected_duration, expected_frames):
    info = ffmpeg("-i", target).stderr
    streams = [line.strip() for line in info.splitlines() if line.strip().startswith("Stream #")]
    clock = found(r"Duration: (\d+:\d+:\d+\.\d+)", info)
    duration = sum(float(p) * 60 ** i for i, p in enumerate(reversed(clock.split(":")))) if clock else 0.0
    video = ffmpeg("-i", target, "-map", "0:v", "-f", "null", "-")
    audio = ffmpeg("-i", target, "-map", "0:a", "-af", "volumedetect", "-f", "null", "-")
    frames = max(map(int, re.findall(r"frame=\s*(\d+)", video.stderr)), default=0)
    mean = float(found(r"mean_volume: (-?[\d.]+) dB", audio.stderr) or "-inf")
    peak = float(found(r"max_volume: (-?[\d.]+) dB", audio.stderr) or "-inf")

    def stream(kind):
        return next((s for s in streams if f"{kind}:" in s), "")

    checks = {
        "H.264 yuv420p video stream": "h264" in stream("Video") and "yuv420p" in stream("Video"),
        f"resolution {WIDTH}x{HEIGHT}": f"{WIDTH}x{HEIGHT}" in stream("Video"),
        "AAC audio stream": "aac" in stream("Audio"),
        "mov_text subtitle stream": "mov_text" in stream("Subtitle"),
        f"duration within 0.1s of {expected_duration}s": abs(duration - expected_duration) <= 0.1,
        f"{expected_frames} frames": frames == expected_frames,
        "video and audio decode cleanly": video.returncode == 0 and audio.returncode == 0,
        "audio is not silent": peak > -30 and mean > -50,
        "audio does not clip": peak <= -0.1,
    }
    print("\n".join(streams))
    print(f"duration {duration:.2f}s (timeline {expected_duration}s), {frames} frames, "
          f"volume mean {mean} dB, max {peak} dB")
    return [name for name, ok in checks.items() if not ok]


def render_video(workdir, timeline, fps):
    missing = [n for n in ("narration.wav", "captions.srt") if not (workdir / n).is_file()]
    if missing:
        die(f"missing {', '.join(missing)} in {workdir}; run narrate.py first")
    started = time.monotonic()
    duration = timeline["duration"]
    total = math.ceil(duration * fps - 1e-6)
    cpus = os.cpu_count() or 2
    workers = max(1, min(8, cpus // 2, total))
    size = math.ceil(total / workers)
    partial, target = workdir / "out.partial.mp4", workdir / "out.mp4"
    with tempfile.TemporaryDirectory(prefix=".frames-", dir=workdir) as temp:
        frames_dir = Path(temp)
        jobs = [(workdir, timeline, frames_dir, fps, first, min(first + size, total)) for first in range(0, total, size)]
        print(f"rendering {total} frames with {len(jobs)} workers", flush=True)
        with ProcessPoolExecutor(max_workers=len(jobs), mp_context=get_context("spawn")) as pool:
            list(pool.map(render_chunk, jobs))
        rendered = time.monotonic()
        encode(frames_dir, workdir, fps, partial)
    problems = verify(partial, duration, total)
    if problems:
        failed = partial.replace(workdir / "out.failed.mp4")
        die(f"verification failed: {'; '.join(problems)}. The rejected file is {failed}")
    partial.replace(target)
    (workdir / "out.failed.mp4").unlink(missing_ok=True)
    print(f"wrote {target} (frames {rendered - started:.1f}s, total {time.monotonic() - started:.1f}s)")


def main():
    parser = argparse.ArgumentParser(description="Render index.html to stills or out.mp4")
    parser.add_argument("workdir")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--stills", action="store_true")
    mode.add_argument("--video", action="store_true")
    parser.add_argument("--fps", type=int, default=30, choices=range(1, 61), metavar="1-60")
    args = parser.parse_args()
    workdir = workdir_from(args.workdir)
    timeline = read_json(workdir / "timeline.json", "run narrate.py first")
    if not (workdir / "index.html").is_file():
        die(f"{workdir / 'index.html'} not found; start from assets/template.html")
    script = workdir / "script.json"
    if script.is_file() and script.stat().st_mtime > (workdir / "timeline.json").stat().st_mtime:
        die("script.json is newer than timeline.json; run narrate.py again")
    try:
        if args.stills:
            render_stills(workdir, timeline)
        else:
            render_video(workdir, timeline, args.fps)
    except PageFailure as error:
        die(str(error))
    except PlaywrightError as error:
        die(f"browser failure: {error.message}")


if __name__ == "__main__":
    main()
