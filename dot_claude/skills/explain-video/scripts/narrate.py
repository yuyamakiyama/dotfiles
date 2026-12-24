import argparse
import itertools
import json
import re
import sys

from common import MODELS, die, read_json, require_setup, workdir_from

require_setup()

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

LEAD_IN = 0.5
GAP = 0.45
TAIL = 1.0
PEAK = 0.84
DEFAULT_VOICE = "af_heart"
LINE_CHARS = 42
CUE_LINES = 2
PAUSE_BONUS = 15
WORD_RANGE = (75, 210)
SECONDS_RANGE = (30, 90)


def is_text(value):
    return isinstance(value, str) and bool(value.strip())


def scene_problems(index, scene):
    where = f"scenes[{index}]"
    if not isinstance(scene, dict):
        return [f"{where} must be an object"]
    unknown = sorted(set(scene) - {"id", "say", "caption"})
    return [
        *([f"{where} has unknown keys {unknown}; allowed: id, say, caption"] if unknown else []),
        *([f"{where}.id must be a non-empty string"] if not is_text(scene.get("id")) else []),
        *([f"{where}.say must be a non-empty string"] if not is_text(scene.get("say")) else []),
        *([f"{where}.caption must be a non-empty string"] if "caption" in scene and not is_text(scene["caption"]) else []),
    ]


def script_problems(script):
    if not isinstance(script, dict):
        return ["the top level must be an object"]
    unknown = sorted(set(script) - {"voice", "speed", "scenes"})
    scenes = script.get("scenes")
    speed = script.get("speed", 1.0)
    header = [
        *([f"unknown keys {unknown}; allowed: voice, speed, scenes"] if unknown else []),
        *(["voice must be a non-empty string"] if "voice" in script and not is_text(script["voice"]) else []),
        *(["speed must be a number from 0.5 to 2.0"]
          if isinstance(speed, bool) or not isinstance(speed, (int, float)) or not 0.5 <= speed <= 2.0 else []),
    ]
    if not isinstance(scenes, list) or not scenes:
        return [*header, "scenes must be a non-empty array"]
    per_scene = [problem for index, scene in enumerate(scenes) for problem in scene_problems(index, scene)]
    ids = [scene["id"] for scene in scenes if isinstance(scene, dict) and is_text(scene.get("id"))]
    duplicates = sorted({i for i in ids if ids.count(i) > 1})
    return [*header, *per_scene, *([f"duplicate scene ids: {duplicates}"] if duplicates else [])]


def wrap(cue):
    words = cue.split()
    if len(cue) <= LINE_CHARS or len(words) == 1:
        return [cue]
    two = [[" ".join(words[:i]), " ".join(words[i:])] for i in range(1, len(words))]
    return min(two, key=lambda lines: max(map(len, lines)))


def split_sentence(sentence):
    words = sentence.split()
    ends = list(itertools.accumulate(len(word) + 1 for word in words))

    def cut(target):
        return min(range(1, len(words)),
                   key=lambda i: abs(ends[i - 1] - target) - PAUSE_BONUS * words[i - 1].endswith((",", ";", ":")))

    def parts(count):
        cuts = [0, *sorted({cut(len(sentence) * k / count) for k in range(1, count)}), len(words)]
        return [" ".join(words[a:b]) for a, b in zip(cuts, cuts[1:])]

    def fits(cue):
        lines = wrap(cue)
        return len(words) == 1 or (len(lines) <= CUE_LINES and all(len(line) <= LINE_CHARS or " " not in line for line in lines))

    fewest = max(1, -(-len(sentence) // (LINE_CHARS * CUE_LINES)))
    return next((cues for cues in map(parts, range(fewest, len(words) + 1)) if all(map(fits, cues))), words)


def cues(caption):
    sentences = re.split(r"(?<=[.!?])\s+", " ".join(caption.split()))
    return [cue for sentence in sentences for cue in split_sentence(sentence)]


def timed_cues(scene):
    texts = cues(scene["caption"])
    total = sum(len(t) for t in texts)
    span = scene["end"] - scene["start"]
    edges = [scene["start"] + span * done / total for done in itertools.accumulate([0, *map(len, texts)])]
    return list(zip(edges, edges[1:], texts))


def timestamp(seconds):
    ms = round(seconds * 1000)
    return f"{ms // 3600000:02}:{ms // 60000 % 60:02}:{ms // 1000 % 60:02},{ms % 1000:03}"


def srt(scenes):
    entries = [cue for scene in scenes for cue in timed_cues(scene)]
    return "".join(
        f"{number}\n{timestamp(start)} --> {timestamp(end)}\n{chr(10).join(wrap(text))}\n\n"
        for number, (start, end, text) in enumerate(entries, 1)
    )


def main():
    parser = argparse.ArgumentParser(description="script.json -> narration.wav, captions.srt, timeline.json")
    parser.add_argument("workdir")
    workdir = workdir_from(parser.parse_args().workdir)
    script = read_json(workdir / "script.json", "write it first")
    problems = script_problems(script)
    if problems:
        die("bad script.json:\n  " + "\n  ".join(problems))

    kokoro = Kokoro(str(MODELS / "kokoro-v1.0.onnx"), str(MODELS / "voices-v1.0.bin"))
    voice = script.get("voice", DEFAULT_VOICE)
    english = sorted(v for v in kokoro.get_voices() if v.startswith(("a", "b")))
    if voice not in english:
        die(f"unknown English voice {voice!r}; choose one of: {', '.join(english)}")

    def synthesize(scene):
        try:
            samples, rate = kokoro.create(
                scene["say"],
                voice=voice,
                speed=float(script.get("speed", 1.0)),
                lang="en-gb" if voice.startswith("b") else "en-us",
            )
        except ValueError as error:
            die(f"cannot synthesize scene {scene['id']!r}: {error}")
        return samples, rate

    spoken = [synthesize(scene) for scene in script["scenes"]]
    rate = spoken[0][1]

    def silence(seconds):
        return np.zeros(round(seconds * rate), dtype=np.float32)

    parts = [
        silence(LEAD_IN),
        *[part for index, (samples, _) in enumerate(spoken)
          for part in ([silence(GAP), samples] if index else [samples])],
        silence(TAIL),
    ]
    offsets = [0, *itertools.accumulate(len(p) for p in parts)]
    speech_slots = [1, *range(3, len(parts) - 1, 2)]
    scenes = [
        {
            "id": scene["id"],
            "start": round(offsets[slot] / rate, 3),
            "end": round(offsets[slot + 1] / rate, 3),
            "caption": scene.get("caption", scene["say"]),
        }
        for scene, slot in zip(script["scenes"], speech_slots)
    ]
    audio = np.concatenate(parts)
    peak = float(np.max(np.abs(audio)))
    if peak == 0:
        die("the voice produced silence; check the 'say' texts")
    sf.write(workdir / "narration.wav", audio * (PEAK / peak), rate, subtype="PCM_16")
    (workdir / "captions.srt").write_text(srt(scenes), encoding="utf-8")
    duration = round(len(audio) / rate, 3)
    (workdir / "timeline.json").write_text(
        json.dumps({"duration": duration, "scenes": scenes}, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    words = sum(len(scene["caption"].split()) for scene in scenes)
    print(f"{len(scenes)} scenes, {words} caption words, {duration}s -> {workdir / 'timeline.json'}")
    for scene in scenes:
        print(f"  {scene['id']}: {scene['start']:.2f} - {scene['end']:.2f}")
    for value, (low, high), name in ((words, WORD_RANGE, "caption words"), (duration, SECONDS_RANGE, "seconds")):
        if not low <= value <= high:
            print(f"warning: {value} {name} is outside {low}-{high}; adjust script.json and run again",
                  file=sys.stderr)


if __name__ == "__main__":
    main()
