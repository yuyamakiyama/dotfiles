---
name: drill
description: Use when the user asks for their daily English drill, e.g. "/drill", "drill me", "English practice". Takes 5–10 minutes, with 4 Fix items and 2 Expand items built from the user's own past prompts in this agent, asked one at a time and graded on what the user types. Wrong items come back sooner.
---

# drill — daily practice on the user's own sentences

The answers must come from the user. Never show a stored rewrite, a note or a model answer before the user has typed their own, and never answer for them.

## Steps

1. **Host.** `<host>` is `claude` when you are Claude Code and `codex` when you are Codex. Never pass the other value: what one agent logged must not be read by the other.
2. **Get the round.** Run `bun ~/.claude/skills/drill/scripts/drill.ts next --host <host>`. If `fix` and `expand` are both empty, say that the log is still too thin (about a week of prompts is needed) and stop. With fewer than 6 items, run what there is.
3. **Fix items, one at a time.** Print `Fix <i>/<n>` and the item's `typed` text only. Ask the user to type a more natural version, then stop and wait. Grade the reply as correct when it fixes what the item's `notes` name and keeps the meaning; it does not have to match the stored `rewrite` word for word. Then show the stored `rewrite`, each note as `· [tag] remark`, and one line of feedback.
4. **Expand items, one at a time.** Print `Expand <i>/<n>` and the item's `typed` text. Ask the user to rewrite it as a brief with three parts: goal, constraint and done when. Stop and wait. Grade the reply as correct when all three parts are present and specific. Give one line of feedback that names the missing part without writing it for them.
5. **Skips.** If the user types `skip`, grade the item as wrong and move on.
6. **Focus proposal.** If `proposal` is not null, print `Focus proposal: <proposal tags> (now: <focus tags>)` after the last item and ask the user to confirm. Only on a yes, run `bun ~/.claude/skills/drill/scripts/drill.ts focus --host <host> --tags <tag>[,<tag>]`.
7. **Record.** Write `{"results": [{"id": "<id>", "correct": true}], "proposalShown": <true when step 6 printed a proposal>}` to a new file in your scratch folder with your file-writing tool, never through the shell. Then run `bun ~/.claude/skills/drill/scripts/drill.ts record --host <host> --results <that file>`. If a sandbox blocks the write, ask for approval in the usual way. If it is refused, say the result was not saved.
8. **Close** with one line: `Fix <right>/<n> · Expand <right>/<n> · next due: <nextDue>`.
