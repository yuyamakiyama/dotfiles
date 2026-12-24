// Helpers and playback for index.html. Scenes go in index.html; this file rarely needs edits.
// Progress helpers: everything on screen is a pure function of these.
const clamp = (x) => Math.min(1, Math.max(0, x));
const ease = (x) => (x < 0.5 ? 4 * x ** 3 : 1 - (-2 * x + 2) ** 3 / 2);
const during = (p, from, to) => ease(clamp((p - from) / (to - from)));
const mix = (a, b, p) => a + (b - a) * p;
const tweenBox = (a, b, p) => Object.fromEntries(Object.keys(b).map((k) => [k, mix(a[k], b[k], p)]));
const around = (x, y, w = 300, h = 120) => ({ x: x - w / 2, y: y - h / 2, w, h });
const stagger = (p, i, n) => clamp(p * n - i);
const typed = (text, p) => text.slice(0, Math.round(text.length * p));
const swap = (el, from, to, p) => {
  el.textContent = p < 0.5 ? from : to;
  el.style.opacity = Math.abs(2 * p - 1);
};

// SVG helpers: build once, then call draw(progress) on every seek.
const set = (node, attrs) => {
  Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, value));
  return node;
};
const svg = (parent, tag, attrs = {}, text = "") => {
  const node = set(document.createElementNS("http://www.w3.org/2000/svg", tag), attrs);
  node.textContent = text;
  parent.append(node);
  return node;
};
const stroke = (node, p) =>
  set(node, { "stroke-dashoffset": 1 - p, visibility: p > 0 ? "visible" : "hidden" });
const path = (parent, d, className) =>
  svg(parent, "path", { d, class: className, pathLength: 1, "stroke-dasharray": "1 1" });

// nodes: { id: { x, y, label } }, edges: [[from, to]]
const nodeGraph = (parent, nodes, edges, r = 110) => {
  const lines = edges.map(([a, b]) => path(parent, `M${nodes[a].x} ${nodes[a].y}L${nodes[b].x} ${nodes[b].y}`, "edge"));
  const circles = Object.fromEntries(Object.entries(nodes).map(([id, { x, y, label }]) => {
    const circle = svg(parent, "circle", { cx: x, cy: y, r, class: "node" });
    svg(parent, "text", { x, y: y + r + 45 }, label);
    return [id, circle];
  }));
  return {
    draw: (p) => lines.forEach((line, i) => stroke(line, stagger(p, i, lines.length))),
    along: (a, b, p) => ({ x: mix(nodes[a].x, nodes[b].x, p), y: mix(nodes[a].y, nodes[b].y, p) }),
    highlight: (active) => Object.entries(circles).forEach(([id, c]) => c.classList.toggle("hot", id === active)),
  };
};

// nodes: [{ id, parent, x, y, label, into, merged }], parents listed before children.
// `into` slides a node into another one; `merged` marks the node that appears from the merge.
const tree = (parent, nodes, r = 70) => {
  const byId = Object.fromEntries(nodes.map((n) => [n.id, n]));
  const links = svg(parent, "g");
  const parts = nodes.filter((n) => n.parent).map((n) => {
    const line = path(links, "", "edge");
    const group = svg(parent, "g");
    svg(group, "circle", { r, class: "node" });
    svg(group, "text", { y: r + 40 }, n.label);
    return { n, line, group };
  });
  return {
    draw: (grow, merge = 0) => parts.forEach(({ n, line, group }, i) => {
      const from = byId[n.parent];
      const g = n.merged ? merge : stagger(grow, i, parts.filter((part) => !part.n.merged).length);
      const m = n.into ? merge : 0;
      const to = n.into ? byId[n.into] : n;
      const x = mix(mix(from.x, n.x, g), to.x, m);
      const y = mix(mix(from.y, n.y, g), to.y, m);
      set(group, { transform: `translate(${x} ${y})`, opacity: clamp(g * 3) * (1 - m) });
      set(line, { d: `M${from.x} ${from.y}L${x} ${y}`, opacity: 1 - m });
      stroke(line, g);
    }),
  };
};

// rows: [{ label, from, to }] in the same unit as max
const lanes = (parent, { x, y, w, gap }, rows, max, unit) => {
  const bars = rows.map(({ label, from }, i) => {
    const top = y + i * gap;
    svg(parent, "text", { x: x - 150, y: top + 35 }, label);
    svg(parent, "rect", { x, y: top, width: w, height: 70, rx: 12, class: "track" });
    return svg(parent, "rect", { x: x + (from / max) * w, y: top, height: 70, rx: 12, class: "fill" });
  });
  const axisY = y + (rows.length - 1) * gap + 110;
  [0, max].forEach((v) => svg(parent, "text", { x: x + (v / max) * w, y: axisY, class: "muted" }, `${v} ${unit}`));
  const head = svg(parent, "line", { y1: y - 20, y2: axisY - 35, class: "edge" });
  return {
    draw: (p) => {
      const now = p * max;
      bars.forEach((bar, i) => set(bar, { width: (clamp((now - rows[i].from) / (rows[i].to - rows[i].from)) * (rows[i].to - rows[i].from) / max) * w }));
      set(head, { x1: x + p * w, x2: x + p * w });
    },
  };
};

const axes = (parent, { x, y, w, h }, max, unit, title, horizontal = false) => {
  [0, 0.5, 1].forEach((f) => {
    const [x1, y1, x2, y2] = horizontal ? [x + f * w, y, x + f * w, y + h] : [x, y + h - f * h, x + w, y + h - f * h];
    svg(parent, "line", { x1, y1, x2, y2, class: "grid" });
    svg(parent, "text", horizontal ? { x: x1, y: y + h + 34, class: "muted" } : { x: x - 90, y: y1, class: "muted" }, `${max * f} ${unit}`);
  });
  svg(parent, "text", { x: x + w / 2, y: y - 30, class: "muted" }, title);
};

// data: [{ label, value, at, color }]. A bar with `at` grows when draw(p) passes it, so it can
// follow the voice. `horizontal` suits long labels, which then need room left of the box.
const barChart = (parent, box, data, { max, unit, title, horizontal = false }) => {
  const { x, y, w, h } = box;
  axes(parent, box, max, unit, title, horizontal);
  const slot = (horizontal ? h : w) / data.length;
  const bars = data.map(({ label, value, at, color }, i) => {
    const mid = (horizontal ? y : x) + slot * (i + 0.5);
    svg(parent, "text", horizontal ? { x: x - 30, y: mid, class: "end" } : { x: mid, y: y + h + 40 }, label);
    const size = horizontal ? { y: mid - slot / 4, height: slot / 2 } : { x: mid - slot / 4, width: slot / 2 };
    return {
      value, at, mid,
      rect: svg(parent, "rect", { ...size, rx: 8, class: "fill", style: color ? `fill: ${color}` : "" }),
      text: svg(parent, "text", horizontal ? { y: mid, class: "start" } : { x: mid }, `${value} ${unit}`),
    };
  });
  return {
    draw: (p) => bars.forEach(({ value, at, rect, text }) => {
      const q = at === undefined ? p : during(p, at, at + 0.2);
      const length = (value / max) * (horizontal ? w : h) * q;
      set(rect, horizontal ? { x, width: length } : { y: y + h - length, height: length });
      set(text, horizontal ? { x: x + length + 16 } : { y: y + h - length - 30 });
      set(text, { opacity: clamp(q * 5 - 4) });
    }),
    end: (i) => (horizontal
      ? { x: x + (bars[i].value / max) * w, y: bars[i].mid }
      : { x: bars[i].mid, y: y + h - (bars[i].value / max) * h }),
  };
};

// points: [{ label, value }]
const lineChart = (parent, box, points, { max, unit, title }) => {
  const { x, y, w, h } = box;
  axes(parent, box, max, unit, title);
  const at = points.map(({ value }, i) => ({ x: x + (w * (i + 0.5)) / points.length, y: y + h - (value / max) * h }));
  const lengths = at.map((p, i) => (i ? Math.hypot(p.x - at[i - 1].x, p.y - at[i - 1].y) : 0));
  const reach = lengths.map((_, i) => lengths.slice(0, i + 1).reduce((a, b) => a + b));
  const line = path(parent, `M${at.map((p) => `${p.x} ${p.y}`).join("L")}`, "series");
  const marks = points.map(({ label, value }, i) => {
    svg(parent, "text", { x: at[i].x, y: y + h + 40 }, label);
    const mark = svg(parent, "g");
    svg(mark, "circle", { cx: at[i].x, cy: at[i].y, r: 12, class: "fill" });
    svg(mark, "text", { x: at[i].x, y: at[i].y - 40 }, `${value} ${unit}`);
    return mark;
  });
  return {
    draw: (p) => {
      stroke(line, p);
      marks.forEach((mark, i) => set(mark, { opacity: p > 0 && p >= reach[i] / reach.at(-1) - 0.001 ? 1 : 0 }));
    },
  };
};

// Dots outside `keep` fade out in a fixed scattered order.
const dotGrid = (parent, { x, y, gap }, { count, cols, keep, r = 16 }) => {
  const at = (i) => ({ x: x + (i % cols) * gap, y: y + Math.floor(i / cols) * gap });
  const dots = Array.from({ length: count }, (_, i) => svg(parent, "circle", { cx: at(i).x, cy: at(i).y, r, class: "fill" }));
  return {
    draw: (p) => dots.forEach((dot, i) => {
      const gone = keep.includes(i) ? 0 : clamp((p * 1.1 - ((i * 73) % count) / count) * 10);
      set(dot, { opacity: 1 - 0.88 * gone });
    }),
    at,
    dot: (i) => dots[i],
  };
};

// commits: [{ id, x, y, parents: [], label, color }] in the order they appear; two parents make a merge.
// branches: [{ name, at }] places a name pill above that commit.
const commitGraph = (parent, commits, branches = [], r = 46) => {
  const byId = Object.fromEntries(commits.map((c) => [c.id, c]));
  const links = svg(parent, "g");
  const nodes = commits.map((c) => {
    const edges = (c.parents ?? []).map((id) => {
      const from = byId[id];
      const half = (c.x - from.x) / 2;
      return path(links, `M${from.x} ${from.y}C${from.x + half} ${from.y} ${c.x - half} ${c.y} ${c.x} ${c.y}`, "edge");
    });
    const group = svg(parent, "g");
    svg(group, "circle", { cx: c.x, cy: c.y, r, class: "node", style: c.color ? `fill: ${c.color}; stroke: ${c.color}` : "" });
    if (c.label) svg(group, "text", { x: c.x, y: c.y + r + 34, class: "muted" }, c.label);
    return { group, edges };
  });
  const pills = Object.fromEntries(branches.map(({ name, at }) => {
    const group = svg(parent, "g");
    const width = name.length * 17 + 48;
    svg(group, "rect", { x: -width / 2, y: -28, width, height: 56, rx: 28, class: "pill" });
    svg(group, "text", {}, name);
    return [name, { group, home: byId[at] }];
  }));
  const pin = (name, x, y, opacity) =>
    set(pills[name].group, { transform: `translate(${x} ${y - r - 50})`, opacity });
  return {
    draw: (p) => {
      const shown = (i) => clamp(stagger(p, i, nodes.length));
      nodes.forEach(({ group, edges }, i) => {
        edges.forEach((edge) => stroke(edge, clamp(shown(i) * 2)));
        set(group, { opacity: clamp(shown(i) * 2 - 1) });
      });
      Object.entries(pills).forEach(([name, { home }]) =>
        pin(name, home.x, home.y, clamp(shown(commits.indexOf(home)) * 2 - 1)));
    },
    // Call after draw() to slide a branch name from its commit to another one.
    move: (name, to, p) => pin(name, mix(pills[name].home.x, byId[to].x, p), mix(pills[name].home.y, byId[to].y, p), 1),
    at: (id) => ({ x: byId[id].x, y: byId[id].y }),
  };
};

// A diamond with a way in, a way on (pass) and a way back (bounce). `lines` is the question,
// one short string per line. `spots` are places to put the example with `steps`.
const gate = (parent, { x, y, w = 440, h = 300, lines, from, pass, bounce }) => {
  const ways = [
    path(parent, `M${from.x} ${from.y}L${x - w / 2} ${y}`, "edge"),
    path(parent, `M${x + w / 2} ${y}L${pass.x} ${pass.y}`, "edge"),
    path(parent, `M${x} ${y + h / 2}L${x} ${bounce.y}L${bounce.x} ${bounce.y}`, "edge"),
  ];
  const diamond = svg(parent, "path", { d: `M${x} ${y - h / 2}L${x + w / 2} ${y}L${x} ${y + h / 2}L${x - w / 2} ${y}Z`, class: "node" });
  lines.forEach((line, i) => svg(parent, "text", { x, y: y + (i - (lines.length - 1) / 2) * 42 }, line));
  return {
    draw: (p) => ways.forEach((way, i) => stroke(way, stagger(p, i, ways.length))),
    // ok: true passed, false bounced, undefined not decided
    result: (ok) => {
      diamond.style.stroke = ok === undefined ? "" : ok ? "var(--accent-2)" : "var(--bad)";
    },
    spots: { from, wait: { x: (from.x + x - w / 2) / 2, y }, pass, bounce },
  };
};

// The floating example: card("name") makes one, showCard places it part-way (m) between two
// steps. A step without a box hides it, for scenes where the drawing itself is the example.
const card = (name) => {
  const el = document.createElement("div");
  el.className = "card";
  el.append(document.createElement("b"), document.createElement("span"));
  el.firstChild.textContent = name;
  document.body.append(el);
  return el;
};
const showCard = (el, from, to, m) => {
  const a = from?.box ?? to?.box;
  const b = to?.box ?? from?.box;
  // It appears and leaves at the midpoint, so it is never half-faded.
  const present = from?.box && to?.box ? true : to?.box ? m >= 0.5 : Boolean(from?.box) && m < 0.5;
  el.style.display = present ? "" : "none";
  if (!present) return;
  const box = tweenBox(a, b, m);
  Object.assign(el.style, { width: `${box.w}px`, height: `${box.h}px`, transform: `translate(${box.x}px, ${box.y}px)` });
  const [old, next] = [from?.detail ?? to?.detail ?? "", to?.detail ?? from?.detail ?? ""];
  const detail = el.lastChild;
  // A change that opens a scene keeps the text solid; one inside a scene dips to draw the eye.
  if (to?.at === 0 || old === next) {
    detail.textContent = m < 0.5 ? old : next;
    detail.style.opacity = 1;
  } else swap(detail, old, next, m);
};

const words = (text = "") => text.split(/\s+/).filter(Boolean).length;
const stageWarnings = (used) => {
  const names = [...new Set(used.map((s) => s.stage).filter(Boolean))];
  return [
    ...(names.length < 3 || names.length > 6 ? [`${names.length} distinct stages; aim for 3 to 6`] : []),
    ...[...new Set(used.flatMap((s) => [s.stage, s.note]).filter((label) => words(label) > 8))]
      .map((label) => `label is over 8 words: "${label}"`),
  ];
};

// Defines window.seek(t) from the scene table and window.TIMELINE.
const play = (SCENES, drawExample) => {
  const picture = document.getElementById("picture");
  const { scenes, duration } = window.TIMELINE;
  const setup = scenes.map(({ id }) => {
    if (!SCENES[id]) throw new Error(`index.html has no SCENES entry for scene "${id}"`);
    const g = svg(picture, "g");
    return { steps: [], ...SCENES[id], g, ...SCENES[id].build(g) };
  });
  window.WARNINGS = stageWarnings(setup);

  // Consecutive scenes with the same stage share one segment.
  const runs = setup.reduce((done, { stage }, i) => {
    const last = done.at(-1);
    return last && last.stage === stage && last.last === i - 1
      ? [...done.slice(0, -1), { ...last, last: i }]
      : [...done, { stage, first: i, last: i }];
  }, []).filter((run) => run.stage);
  const segments = runs.map(({ stage, first, last }) => {
    const phase = document.createElement("div");
    const track = document.createElement("i");
    const fill = document.createElement("b");
    phase.className = "phase";
    track.append(fill);
    phase.append(track, stage);
    document.getElementById("progress").append(phase);
    return { phase, fill, first, last, from: scenes[first].start, to: scenes[last + 1]?.start ?? duration };
  });

  const keys = scenes
    .flatMap(({ start, end }, i) =>
      (setup[i].steps.length ? setup[i].steps : [{ at: 0 }]).map((step) => ({ ...step, t: mix(start, end, step.at), length: end - start })))
    .reduce((done, step) => [...done, { ...done.at(-1), ...step }], []);

  window.seek = (t) => {
    const current = Math.max(0, scenes.findLastIndex((scene) => t >= scene.start));
    const progress = (i) => clamp((t - scenes[i].start) / (scenes[i].end - scenes[i].start));
    const { start, end } = scenes[current];
    // render.py --stills samples 0.6 of this window; keep the two in step.
    const arrive = current === 0 ? 1 : ease(clamp((t - start) / Math.min(0.9, (end - start) * 0.4)));

    setup.forEach((scene, i) => {
      // The old picture is gone before the new one starts to show.
      const opacity = i === current ? clamp(arrive * 2 - 1) : i === current - 1 ? clamp(1 - arrive * 2) : 0;
      scene.draw(progress(i));
      scene.g.style.display = opacity > 0 ? "" : "none";
      scene.g.style.opacity = opacity;
    });

    const k = Math.max(0, keys.findLastIndex((key) => t >= key.t));
    const to = keys[k];
    const takes = Math.min(0.9, to.length * 0.4, (keys[k + 1]?.t ?? Infinity) - to.t);
    const m = k === 0 ? 1 : ease(clamp((t - to.t) / takes));
    drawExample(keys[k - 1] ?? to, to, m);
    // render.py skips its collision checks while things are changing places.
    document.body.dataset.moving = arrive < 1 || m < 1;

    const scene = setup[current];
    document.getElementById("title").textContent = scene.stage ?? "";
    document.getElementById("note").textContent = scene.note ?? "";
    document.getElementById("source").textContent = scene.source ?? "";
    document.getElementById("label").style.opacity = arrive;

    segments.forEach(({ phase, fill, first, last, from, to: until }) => {
      phase.classList.toggle("active", current >= first && current <= last);
      fill.style.width = `${clamp((t - from) / (until - from)) * 100}%`;
    });
  };
};

window.VISUALS = true;
