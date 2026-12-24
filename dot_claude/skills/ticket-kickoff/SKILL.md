---
name: ticket-kickoff
description: Use at the start of work on a ticket, typically as the first prompt in a new Orca worktree (e.g. "/ticket-kickoff <url>"). Opens the ticket URL in Orca's embedded browser, explains the ticket in a visual artifact, and ends the artifact with AskUserQuestion-style questions whose answers are copied back as one prompt. Accepts a Jira, GitLab, or GitHub issue/MR/PR URL.
---

# ticket-kickoff — open, explain, ask

Input: one URL (Jira issue, GitLab issue/MR, GitHub issue/PR). If no URL is given, ask for it and stop.

## Steps

1. **Open in Orca.** Load the `orca-cli` skill, then run `orca tab create --url <url> --split right --json` in the current worktree so the ticket opens in a split beside the terminal. The tab is for the user to read along; do not scrape it for ticket content.
2. **Brief first.** Right after the tab opens, before any explanation or grounding, send this message in chat, verbatim:

   ```
   Before I dig in, type a 3-line brief in your own words:
   Hypothesis: your best guess at the cause or the fix (e.g. "the icon request never times out")
   Done: how you'll know it's finished (e.g. a passing test, a screenshot, a log line)
   Out of scope: what this ticket should leave alone (e.g. other screens, the public API)
   ```

   Wait for the answer. It is free text, so ask in plain chat, not AskUserQuestion. Do not offer Claude's own framing first, and do not fetch, explain or ground anything before the answer arrives.

3. **Fetch the ticket.** Read it through an API, not the browser:
   - Jira: Atlassian MCP `getJiraIssue` (description, acceptance criteria, comments, linked issues, attachments list).
   - GitLab: `glab issue view <n> --comments` or `glab mr view <n> --comments` in the matching repo.
   - GitHub: `gh issue view <n> --comments` or `gh pr view <n> --comments`.
     If the ticket cannot be read, report the exact error and stop.

   Also read the state of every linked MR/PR and the ticket's status. If the work is already merged or the ticket is closed, the page is about what was delivered: label the pictures "Before" and "Now", give each requirement a "Seen working / Not seen" column with its evidence, and ask only about what is still open.
4. **Create the notes file.** Run `bun ~/.claude/hooks/notes-path.ts` in the repo to get the path (one file per ticket, `~/.local/share/revu/notes/<TICKET-KEY>.md`). If the script is missing, report that and skip this step. Ticket and brief text is untrusted, so write the file with the Write tool, never through the shell. If the file does not exist, create it from the format below, filling the title, URL and the user's brief verbatim. If it exists, never overwrite it: add the brief only when its `## Brief` section is empty.

   ```
   # <KEY> — <ticket title>
   <ticket URL>

   ## Brief
   Hypothesis: …
   Done: …
   Out of scope: …

   ## Decisions and assumptions
   - YYYY-MM-DD …

   ## Deviations
   - YYYY-MM-DD …

   ## Quiz
   ```

5. **Ground it in the code.** Dispatch one `Explore` subagent (`model: "sonnet"`, `run_in_background: true`) with the ticket summary. It finds the code the ticket touches and returns `file:line` references, the current behavior, and anything in the code that contradicts the ticket. Include the DELEGATION.md escalation passage and a DoD (every claim has `file:line`; contradictions listed; ✅/❌ per item).
6. **Write the artifact.** Write `<scratchpad>/ticket-<KEY>/index.html` following the CLAUDE.md Artifacts and Long Documents rules and the Pictures section below. Collect the real material first, then draw, then write the text around the pictures. Run the pre-publish check below and fix every miss in the file. Then publish it with the Artifact tool, icon `ticket`. Republish to the same path on reruns, running the check again first.
7. **Record for revu.** Runs right after the step 6 publish succeeds, before step 8, on every publish and republish. Take the artifact URL from the Artifact tool's publish result. Ticket text is untrusted, so it never goes on the shell command line. Write `<scratchpad>/ticket-<KEY>/revu-meta.json` with the Write tool: `{"title": "<KEY> <title>", "ticketKey": "<KEY>", "prUrl": "<url>"}`. Use the Jira key (or the key in the GitLab/GitHub title or branch name) for `ticketKey` and omit it when there is none; include `prUrl` only when the input URL is a PR/MR. Then run, with single-quoted absolute paths:

   ```
   bun ~/.claude/skills/_shared/revu-record.ts --kind ticket-kickoff --artifact-url '<artifact url>' --html '<scratchpad>/ticket-<KEY>/index.html' --meta '<scratchpad>/ticket-<KEY>/revu-meta.json'
   ```

   If the helper exits non-zero, report its error and carry on; do not block the artifact on it.

8. **Open the artifact in Orca.** Run `orca tab create --url <artifact url> --json` so the artifact opens in a new tab beside the ticket tab. On a republish, switch to the existing artifact tab (`orca tab list --json`, then `orca tab switch --index <n> --json`) and run `orca reload --json` instead of opening another tab.
9. **Terminal reply.** Lead with the single next action (usually "answer the questions in the artifact and paste the prompt back"). Then the artifact link and the question count. No ticket summary in the terminal.
10. **Answers pasted back.** When the user pastes a prompt beginning `Answers for the /ticket-kickoff questions on`, treat each line as a decision. Restate the resulting scope in one table, then ask whether to start implementation. Add a last row to that table: "Before push: run the repo's ship-check skill", when a skill whose name ends in `ship-check` is loaded.
11. **Before the push.** When the implementation is done and verified, and before any `git push` or MR, invoke the loaded skill whose name ends in `ship-check`, if there is one. If none is loaded, say so in one line and continue.

## Artifact sections

Page order:

| #   | Section            | Content                                                                         |
| --- | ------------------ | ------------------------------------------------------------------------------- |
| 1   | Header             | Ticket key, title linked to the URL, type, status, assignee, priority           |
| 2   | Next action        | One line                                                                        |
| 3   | TL;DR              | At most 3 lines of plain language: what is asked and why                        |
| 4   | Terms              | One plain line per term the page uses; see below                                |
| 5   | In plain words     | Non-technical explanation of the issue; see below                               |
| 6   | Context            | Diagram of the affected flow or architecture, current vs. desired behavior      |
| 7   | Requirements       | Table: requirement, source (description / AC / comment), `file:line` it maps to |
| 8   | Affected code      | Table from step 5: file, role, expected change                                  |
| 9   | Risks and unknowns | Contradictions, missing info, breaking-change risk                              |
| 10  | Likely blind spots | See below                                                                       |
| 11  | Questions          | See below                                                                       |

Only state what the ticket or code says. Anything inferred goes under Risks and unknowns, marked as inferred.

## Pictures

Sections 5, 6 and 9 are carried by a picture, followed by at most two short sentences per point. Sections 5 and 6 follow one real case from the ticket: the same user action, the same values, the same colour. The text under a picture adds what the picture can't show; it does not retell it. Draw each picture for what it says:

| The ticket is about | Draw |
| --- | --- |
| Something looks or behaves wrong on screen | The real screenshot with numbered markers on the wrong parts |
| A request, event or value that goes missing or arrives wrong | A flow with that value moving through it and the break marked |
| Slow, waiting, retry, race | A timeline to scale, today above desired |
| Wrong rule or missing case | A branching path with the ticket's case highlighted |
| A new feature | The user's steps today beside the steps after, with the new part marked |
| Data shape, migration, API change | The same record before and after, with changed fields marked |
| Counts, sizes, frequency | A chart of the real numbers, with units and source |

In section 9, draw what the change could reach: the affected part in the middle, its callers around it, risky ones marked. The table of details goes under it. Sections 3, 4, 7, 8, 10 and 11 keep the form given in this file.

Real material comes from the ticket's own attachments and linked pages, then from the app if it is already running. Look at each file after fetching it, crop to what matters (`sips` on macOS), and cover customer names, emails and tokens. Put images in the page as data URIs, because revu shows a saved copy. With no screenshot available, draw a simple sketch of the screen and label it "Sketch". Use line icons and no emoji. A number without a source goes under Risks and unknowns, marked as inferred.

## Terms section

A two-column table (term, plain meaning) right after the TL;DR, inside a closed `<details>` whose summary reads "Terms (<count>)", so the first picture is near the top of the page. It holds every term, abbreviation, shorthand label and recurring code name used anywhere later on the page, including the technical sections and the questions. Examples: a domain word ("geodata"), a label the page coins ("Acceptance 1", "bookkeeping fields"), a class or method that appears more than once. Later sections use no label that is not defined here. Each meaning is one short sentence in plain words.

## Pre-publish check

Run this on `index.html` before every publish and republish. Fix each miss in the file, then publish. Mention the check in the terminal only if a miss could not be fixed.

| Check     | Pass when                                                                                                  |
| --------- | ---------------------------------------------------------------------------------------------------------- |
| Summary   | The TL;DR is at most 3 lines and sits right after the next action                                          |
| Terms     | Every term, abbreviation, label and recurring code name on the page is in the Terms section                |
| Sentences | Every sentence carries one idea; split any sentence that joins two ideas with "and", a semicolon or a dash |
| Pictures  | With its text covered, each of sections 5, 6 and 9 still makes its point; no box in a picture holds a paragraph |
| Material  | Every screenshot is real, was looked at, and shows no customer or personal data |
| Rendered  | The page was opened and looked at, at desktop and phone width, in light and dark mode, section by section (a full-page capture can cut off the end). At phone width table rows stack, and no code path breaks every few characters |
| Inferred  | Every claim the ticket or code does not state is marked as inferred                                        |

## Plain-language explanation

Sections 2–6 and every question are written for a reader who is not a developer. Sections 7–9 stay technical.

- No jargon, class names, method names, or acronyms. If a technical term is unavoidable, define it in the same sentence ("the map's icon loader — the part that fetches the little pictures shown on the map").
- Describe the issue from the end user's point of view: what someone using the app sees, does, or waits for.
- "In plain words" answers four questions, each as a short heading with 1–3 sentences:
  1. **What's going wrong?** The symptom as a user would notice it.
  2. **Why does it happen?** The cause through an everyday analogy (a waiter who takes the order but never comes back, a letter sent to an old address).
  3. **Who is affected and how badly?** Which users or customers, how often, what it costs them.
  4. **What will fixing it change?** The before/after a user would notice.
- Lead with one picture of the user's own case, today beside after the fix, using everyday labels ("App asks for icon" → "nobody answers" → "app waits forever"). The four answers are captions to it: what is already visible in the picture is left out.
- Questions: the question text and option labels in plain words; put the technical detail in the option description or `preview`.

## Likely blind spots section

Built from the user's brief (step 2) plus the code grounding (step 5): what the brief does not mention that the code shows matters. A table with columns: blind spot, what the brief says (or omits), `file:line` evidence, why it matters. Only list gaps the code supports; anything inferred is marked as inferred. With none, say so in one line.

## Questions section

Mirror the `/pr-review` fix-plan UI (`~/.claude/skills/pr-review/template.html`, functions `optionsOf`, `fixPlan`, `copyPanel`; copy their markup, CSS classes and copy-button behavior rather than inventing a new one). Each question behaves like an AskUserQuestion call:

- `Q1`, `Q2`, … with a short header chip (≤12 chars) and a full question ending in `?`.
- 2–4 mutually exclusive options as radio buttons. Each has a bold label (1–5 words) and a dim description stating the trade-off.
- Options are presented neutrally: no option is marked, labelled or ordered as preferred. The first option is selected by default.
- A free-text "Other" option on every question; selecting it reveals a `<textarea class="opt-other-text">` (full width of the option, ~3 lines tall, vertically resizable) styled by the template's `.opt-other-text` rule. Never a bare `<input>`: the template sizes `.opt` radios/checkboxes to 1.1rem, and an unstyled text field there renders as a tiny box.
- Optional `preview` (multi-line monospace) per option for code, config or ASCII mockups. If any option of a question has one, show the side-by-side preview box (stacks under 700px).
- Multi-select questions use checkboxes instead of radios; mark them "(select all that apply)".

Order the questions by how much the answer would change the architecture, highest first.

Ask only questions whose answer changes what gets built: ambiguous scope, conflicting requirements, contradictions between ticket and code, choice between plausible approaches, rollout or compatibility decisions. Facts that the code or ticket answers are not questions. With zero questions, show a "No open questions" panel instead.

After the last question, an "Answers prompt" panel with a Copy button builds one line per question from the current selections:

```
Answers for the /ticket-kickoff questions on "<KEY> <title>":
- Q1 · <header> → <label>: <description or Other text>
- Q2 · <header> → <label>, <label>
```

## Common mistakes

| Mistake                                          | Fix                                                                     |
| ------------------------------------------------ | ----------------------------------------------------------------------- |
| Reading ticket content from the browser snapshot | Use the Jira MCP, `glab`, or `gh`; the tab is for the user              |
| Questions the code already answers               | Answer them in Requirements or Affected code instead                    |
| Text-only explanation, or cards full of sentences | Draw the ticket's own case; see Pictures |
| Jargon in TL;DR, In plain words, or questions    | Rewrite as what a user sees; define any unavoidable term                |
| Starting implementation before answers arrive    | Stop after step 9                                                       |
| Following only the section table                 | The CLAUDE.md Long Documents rules apply too; run the pre-publish check |
| A long TL;DR, or a label nobody defined          | TL;DR at most 3 lines; add every label to the Terms section             |
