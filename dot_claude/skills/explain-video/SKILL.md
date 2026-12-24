---
name: explain-video
description: Use when the user asks for a video, animation, narrated walkthrough or MP4 that explains something, e.g. "/explain-video", "make a video explaining this repo", "video of what this PR does", "animate how this flow works". Covers repo architecture, a PR or branch, one feature or flow, and any technical topic, with or without code.
---

# explain-video

Output: one narrated 1080p MP4 with subtitles, made and kept on this machine.

**Core idea: follow one real example from start to finish.** The viewer watches a single concrete thing (a schema, a request, one PR) change on screen. Each part of the system appears when the example reaches it.

Script and asset paths below are inside this skill's folder: use their absolute paths. Work in a new `<scratchpad>/video-<slug>/` folder, called `<workdir>`.

## 1. Find the story

Read the real source first. If the topic is code, run it on a small input when that is safe and cheap, and put its true output on screen. For a server or app, call the few functions on the main path with fake dependencies in a throwaway script. Otherwise, take the values from the source or its tests. Label anything made up as an example. For a PR or commit, use `git archive` to put that version and its parent in `<workdir>`, never a checkout in the user's repo, and check whether later commits already changed the behaviour.

Write these five lines before any narration:

| Line     | Meaning                                                                   |
| -------- | ------------------------------------------------------------------------- |
| Takeaway | The one sentence the viewer should repeat afterwards                      |
| Example  | The one concrete thing followed throughout, with its actual values        |
| Stages   | The 3–6 changes the example goes through, in the order the code runs them |
| Pictures | The visual form of the example in each stage, from the table in step 4 |
| Left out | What the video skips; this goes in your final reply                       |

Pick the example by topic:

| Topic             | Example to follow                          | Shape                                            |
| ----------------- | ------------------------------------------ | ------------------------------------------------ |
| Repo architecture | One input through the main path            | Input beside output, then each stage             |
| PR or branch      | One case whose behaviour the change alters | The case before, the change, the same case after |
| Feature or flow   | One user action                            | Action, each hop, visible result                 |
| Other topic       | One everyday or worked case                | Problem, mechanism, result                       |

If the request does not say what to explain and the conversation does not make it clear, ask. Otherwise choose and go on.

## 2. Write the narration

The script is **75–210 words in total**, which is about 30–90 seconds. Use the low end for one idea and the high end for a whole system. A topic that needs more words needs a narrower takeaway: cut stages, move the detail to "Left out", and count again. `narrate.py` prints the count.

- Scene 1 says what the thing is or does in one sentence, while the example changes from its starting form to its final form.
- Each later scene is one stage: one or two short spoken sentences.
- The last scene ends on the finished result.
- Say what happens; let the screen show names, paths and values.

Save it as `<workdir>/script.json`:

```json
{
  "scenes": [
    {
      "id": "intro",
      "say": "This repo is a compiler: Jason schema in, TypeScript out.",
      "caption": "This repo is a compiler: JSON Schema in, TypeScript out."
    }
  ]
}
```

`say` is what the voice reads, so respell words it would get wrong. `caption` is what the viewer reads, and the word limit counts it. Optional top-level settings: `"speed"` (1 is normal) and `"voice"` (a Kokoro voice name, default `af_heart`).

## 3. Make the voice

```bash
bash scripts/setup.sh
```

It is safe to repeat. The first run downloads the voice model (354 MB), a headless browser and Python packages to `~/.cache/explain-video`, which takes up to 1.3 GB. It prints the Python path to use as `<python>`:

```bash
<python> scripts/narrate.py <workdir>
```

Read the duration in `timeline.json`. If it is outside 30–90 seconds, change the script and run it again. Time the animation from this file, never from estimates.

## 4. Animate

Copy `assets/template.html` to `<workdir>/index.html` and `assets/visuals.js` to `<workdir>/visuals.js`, then replace the demo scenes in `index.html`. The helpers in `visuals.js` draw node graphs, trees, timelines, commit graphs, gates, dot grids, line charts and bar charts (upright or `horizontal`, each bar with its own start `at` and `color`); draw the other forms yourself in the same way. A scene can hold several timed changes: list them in its `steps`, each at a fraction of the narration. Consecutive scenes with the same `stage` share one progress segment. When the example is part of the drawing, hide the floating card with `box: null`; for a comparison, show a second copy with `twin`. Replace the demo's colours too, and empty the demo's card and `play` code when nothing uses it. The page defines `window.seek(t)`, which draws the exact state at `t` seconds. Compute everything from `t`: no timers, CSS transitions, randomness or network.

**Draw the example as a picture.** Give every scene a visual form that matches the idea:

| The idea is about | Draw |
|---|---|
| Parts that talk to each other | A node graph, with the example moving along the edges |
| Order, waiting or overlap | A timeline or lanes, with the example as a bar or dot |
| Structure or nesting | A tree that grows, folds or merges |
| History or versions | A commit graph |
| Choices or checks | A branching path with gates |
| Real numbers: size, time, count, cost | A bar, line or area chart that grows to its values |
| How much is kept or dropped | A funnel, or a grid of dots that thins out |
| What the user sees | A simple sketch of the screen |
| The exact characters matter | Code, JSON or a table row |

Use at least three different forms in a video, and the last row in at most a third of the scenes. Charts show only measured or sourced numbers, with units.

Use real material where it exists: a screenshot of the actual product with numbered markers, or a logo from the official site, saved as files in `<workdir>`. Look at each file after fetching it. Hide names and private data. If a logo can't be fetched, write the name instead of redrawing it. Use line icons, no emoji.

The example stays recognisable from scene to scene: same colour, same name, moving on from where it was. In each scene it does one of these, as the voice says it:

| Change | Use it when |
|---|---|
| Travel to a new place | Another part of the system takes over |
| Swap a value in place | Data is resolved, renamed or updated |
| Split or merge | Work fans out or results combine |
| Change form (JSON to tree, row to card) | The data gets a new representation |
| Stop at a gate, then pass or bounce | Something is checked |

For a comparison, split the picture in two, show both outcomes at the same scale, and join them again if the story goes on.

Draw only three things: the example, the picture it is part of, and one label (stage name, source file if there is one, and at most eight more words). The voice carries the explanation. If a scene seems to need a list of points beside the example, turn the most important point into a change to the example and give the rest to "Left out".

The progress bar names the stages; the opening and closing scenes have no segment. Body text is at least 28px and code at least 24px. Keep the bottom 120px clear for subtitles. Give each video its own two or three colours, and use a colour change to mark a change of phase.

## 5. Look before rendering

```bash
<python> scripts/render.py <workdir> --stills
```

Fix the warnings it prints about stages, labels and overlapping text. Then open every contact sheet and look at it: the check misses lines that cross text, and it may flag shapes you move by hand while they pass each other. Compare each row left to right: the example itself must visibly change. If only text around it appears, redo that scene. Fix overlaps, clipped text, empty frames, large unused areas, scenes that are only text in boxes, and wrong punctuation or values. Check each on-screen fact against the source. Repeat until a full pass finds nothing.

## 6. Render and deliver

```bash
<python> scripts/render.py <workdir> --video
```

Copy `out.mp4` to `~/Movies/explain-video/<slug>.mp4`, adding `-2`, `-3` and so on if the name is taken. Do not upload or publish it unless the user asks.

Reply with:

- the full path and the length
- a table of time, narration and what is on screen
- what you left out, and anything you found that contradicts the docs
- that you checked frames and audio levels but cannot hear the voice, so the user should listen once
