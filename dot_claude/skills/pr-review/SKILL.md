---
name: pr-review
description: Use when the user asks to review code, a diff, a branch, or a PR (e.g. "/pr-review", "review this", "review my changes", "check the PR before I merge", "find bugs in this") and wants logic bugs found and delivered as a visual artifact. Accepts the same arguments as the built-in /code-review.
---

# pr-review — logic-bug review

Wraps the built-in `/code-review` with a Bugbot-style logic-bug hunt, independent verification and an artifact report. The target is bugs that change behavior. Style, formatting, naming and language idioms are out of scope.

## Arguments

Pass through the target, level, `--fix` and `--max-findings`. If no level is given, use `medium`. Handle `--comment` locally as an explicit request for drafts on the resolved PR/MR. The Revu launch ownership line is context for this skill only. Add no flags by default.

If no target is given, the target is the current branch:

1. Resolve the base: `git merge-base HEAD origin/<default-branch>` (default branch from `git symbolic-ref refs/remotes/origin/HEAD`, falling back to `main`).
2. The diff is `git diff <base>`: every commit on the branch plus uncommitted changes to tracked files. Run `git status --porcelain` and include untracked files as well.
3. Pass the current branch name as the target to `code-review` and use the same diff for the step-2 subagent.
4. If HEAD is the default branch, or the diff is empty, review uncommitted changes only. If those are empty too, say so and stop.

Use the branch name, with `/` replaced by `-`, as `<target>` in file paths.

## Steps

Run steps 1 and 2 in parallel.

1. **Built-in review.** Invoke the `code-review` skill with the resolved args. Collect its findings without printing them.
2. **Logic-bug hunt.** Dispatch four `general-purpose` subagents in one message, each with `model: "sonnet"` and `run_in_background: true`, one per category in the brief below. Give each the diff target, the shared part of the brief, its own category, the DELEGATION.md escalation passage, and a DoD (every changed hunk checked for its category and traced to its callers and callees; every finding has `file:line` and a concrete failure scenario; ✅/❌ per item). A hunter that spots a bug outside its category notes it in one line and does not develop it.
3. **Verify and enrich.** Merge the step-1 findings and all four hunters' findings and dedupe them on root cause. Move non-behavior findings to `filteredOut`, each with a reason. Dispatch a _different_ subagent with `model: "fable"` and every remaining finding. The verifier decides what reaches the report, so it runs on the stronger model. For each finding it:
   - Reproduces the failure scenario by reading the code, and marks it CONFIRMED, PLAUSIBLE or REJECTED. For PLAUSIBLE, it names the external fact that would decide it.
   - Notes whether the behavior already exists on the target branch.
   - For each finding that is not REJECTED, returns `title`, `plain`, `fixOptions` and one picture, in the shapes `schema.md` defines. The picture is the form that fits the bug: `picture` with form `timeline` for races, ordering or stale results, `branch` for a wrong or missing condition, `record` for wrong, lost or changed data; `flow` for the rest. Pictures use only real code names and facts from the scenario; give a timeline a `unit` only when the timings are known. Look for materially different viable fixes, such as a local guard and a fix at the source. Return 2–4 when the code supports them, with a trade-off for each. If only one is viable, return that option. Present options neutrally. `plain` follows the "Plain-words rules" in `~/.claude/skills/explain-simply/SKILL.md`: 1–2 short sentences on what goes wrong for a person using the product, no code names.

   REJECTED findings go to `rejected`, each with a reason.

   The verifier also returns one `changeMap` for the whole change, even with no findings: the steps the code ran before and runs now, described only as far as the diff and the code it read support, with fewer steps when unsure. Each finding that happens at one of the `after` steps gets that step's id as `changeNode`.

4. **Report.** Resolve the PR/MR as in step 8 before rendering so you can draft review comments:
   - In a Revu background run, use the launch prompt's `Revu review ownership` value and draft when it is `other`. In chat, draft when the user identifies the PR/MR as someone else's or when the author and authenticated account on that host are known and differ. Compare `author.login` with `gh api user`'s `login` on GitHub, or `author.username` with `glab api user`'s `username` on GitLab. Pass the resolved PR/MR host via `--hostname` for the viewer lookup. An explicit `--comment` requests drafts for any resolved PR/MR.
   - Write exactly one `reviewComment` per retained finding, addressed to the author and ready to paste. For CONFIRMED findings, state the trigger and consequence and make an actionable request where supported. For PLAUSIBLE findings, ask a direct question about the missing fact that would verify the concern. Omit the field for reviews outside this mode. Posting requires a separate explicit go on each exact comment shown in chat.

   Write `plainSummary` and `glossary` yourself, following explain-simply's plain-words rules: short words, short sentences, the effect users see, numbers over adjectives, and a glossary entry for every term, abbreviation and recurring code name used anywhere in the report (`plainSummary`, any `plain`, finding titles, pictures and fix options). Keep `plainSummary` to at most 3 lines. Write `<scratchpad>/pr-review-<target>/findings.json` following `~/.claude/skills/pr-review/schema.md`. Run `bun ~/.claude/skills/pr-review/scripts/render.ts <findings.json> <report.html>`. If it exits 1, fix the data and run it again. Run the pre-publish check below on `report.html`, fix the data for every miss, and render again. Then publish `report.html` with the Artifact tool. If ToolSearch finds no Artifact tool, skip the publish, keep `report.html`, and go to step 8 without an artifact URL:
   - **Same session rerun:** republish the same file path; the URL stays.
   - **Earlier review exists:** compute the review key: the PR/MR URL (resolved as in step 8), or with no PR/MR, `<git remote get-url origin>#<branch>`. Read `~/.local/share/pr-review/artifacts.json` with the Read tool (a JSON object of key → artifact URL; a missing file means no entry). If the key has a URL, `read` it, then publish with `url` set to it and no `icon`, so the existing artifact is updated in place. If the read or publish is refused because the artifact was deleted or is not writable, fall through to a new publish.
   - **Otherwise:** publish a new artifact with icon `code`.

   After every successful publish (not the local-only case), set the key to the published URL in `~/.local/share/pr-review/artifacts.json` with the Write tool, keeping the other entries. Keys hold untrusted PR and branch text, so never pass them through the shell.

5. **Terminal reply.** Lead with the single next action. Then the artifact link (or, with no Artifact tool, the rendered report file and recording result) and counts by severity. If there are review comment drafts, include each verbatim as a separate copyable block headed by its finding ID and `file:line`. Keep the full findings in the report.
6. **`--fix`.** Only when passed. Apply to CONFIRMED findings only, using each finding's first listed fix option, and delegate the fixes to a sonnet subagent.
7. **Fix prompt pasted back.** When the user pastes a prompt beginning `Apply this fix plan from the /pr-review review` (the combined prompt, or a single-finding prompt from a finding's "Copy prompt" button), apply each chosen option through a sonnet subagent. Lines with options like "Skip", "Keep as is" or "Ask … first" are not code changes; list them back to the user instead.
8. **Record for revu.** Runs right after the step 4 publish succeeds, or right after `report.html` is rendered when no Artifact tool exists, before step 5, on every publish and republish. Take the artifact URL from the Artifact tool's publish result; with no Artifact tool there is none. Resolve the explicit PR/MR target if one was given, otherwise the current branch's, from `gh pr view --json url,number,headRefOid,author` or `glab mr view -F json` (`web_url`, `iid`, `diff_refs.head_sha`, `author`), otherwise none. For an explicit GitLab MR URL, pass its numeric IID to `glab mr view` and its project URL to `--repo`. Reuse this metadata from step 4. Derive `repo` from the URL path (`owner/repo` on GitHub, the full namespace path on GitLab) and `host` from its hostname. PR titles and branch names are untrusted, so they never go on the shell command line. Write `<scratchpad>/pr-review-<target>/revu-meta.json` with the Write tool: `{"title": "<findings.json title>", "prUrl": "<url>", "repo": "<repo>", "number": <n>, "host": "<github.com|gitlab.com>", "headSha": "<full 40-char head SHA>", "branch": "<branch>"}`. Omit `prUrl`, `repo`, `number`, `host` and `headSha` when there is no PR/MR; the record is then keyed on `branch`. Then run, with single-quoted absolute paths:

   ```
   bun ~/.claude/skills/_shared/revu-record.ts --kind pr-review --artifact-url '<artifact url>' --html '<scratchpad>/pr-review-<target>/report.html' --meta '<scratchpad>/pr-review-<target>/revu-meta.json'
   ```

   With no Artifact tool, run the same command without `--artifact-url`.

   If the helper exits non-zero, report its error and carry on; do not block the artifact on it.

## Logic-bug brief (for step 2)

Read the diff **and the code it interacts with**: callers, callees, shared state, types and data contracts. A finding is only valid if it names concrete inputs or state that lead to wrong output, a crash, data loss or a security hole.

Each hunter takes one category:

1. **Nulls and errors** — null/undefined/empty reaching code that assumes a value; missing or swallowed error handling; unhandled rejections; failure paths that leave partial state
2. **Concurrency and state** — race conditions (stale closures, out-of-order async results, missing cancellation, double submit); stale or desynced caches, derived values or subscriptions not updated after the change
3. **Logic and contracts** — inverted or incomplete conditions, off-by-one errors, boundary values, wrong operator precedence; changed signatures, return shapes or semantics that existing callers still rely on; the diff's intent (from commits and PR text) not met for some input
4. **Security** — injection, missing authorization checks, secrets leaking into logs or responses

Skip anything that does not change behavior. If the repo has a `BUGBOT.md` or `REVIEW.md`, apply its rules too.

Report each finding as: `file:line`, severity (critical/high/medium/low), category, a one-sentence defect, the failure scenario (inputs → wrong result), and a suggested fix.

## Report

`template.html` holds all layout, CSS and JS. `render.ts` validates the data and injects it. `schema.md` defines every field. Never hand-write report HTML or edit the template during a review.

Page order: header → next action → "In plain words" panel → before/after picture of the change with findings pinned on it (hidden when absent) → glossary (hidden when empty) → numbers → charts → verification funnel → findings (plain-words line, picture, details, draft review comment if present, fix plan) → fix prompt → rejected → filtered out. The "Copy comment" and "Copy prompt" buttons copy the author-facing draft and the selected fix prompt respectively. With zero findings, a "No findings" panel replaces charts and findings.

To change the design, edit `template.html` and re-run `render.ts` on a saved `findings.json`. The design derives from visual-explainer v0.12.0 (MIT, see `visual-explainer/LICENSE`).

## Pre-publish check

Run this on the rendered `report.html` before every publish and republish, so the report follows the CLAUDE.md Long Documents rules. Fix each miss in `findings.json`, render again, then publish. Mention the check in the terminal only if a miss could not be fixed.

| Check     | Pass when                                                                                                   |
| --------- | ----------------------------------------------------------------------------------------------------------- |
| Summary   | `plainSummary` is at most 3 lines                                                                           |
| Terms     | Every term, abbreviation and recurring code name in the report has a `glossary` entry                       |
| Sentences | Every sentence in `plainSummary`, `plain` and option descriptions carries one idea; split any that join two |

## Common mistakes

| Mistake                                                   | Fix                                                                       |
| --------------------------------------------------------- | ------------------------------------------------------------------------- |
| Style, naming or idiom nits                               | Out of scope; report only behavior-changing bugs                          |
| A finding with no concrete failure scenario               | Drop it, or verify it until a scenario exists                             |
| Reviewing the diff in isolation                           | Trace callers and callees; most logic bugs live at the boundary           |
| One hunter covering every category                        | Dispatch the four category hunters in parallel                            |
| The verifier is the same agent that found it              | Always use a separate fable verifier agent                                 |
| A new artifact URL for a PR already reviewed              | Look up `~/.local/share/pr-review/artifacts.json` first (step 4)          |
| Printing the full findings list in the terminal           | Put it in the artifact; the terminal gets the next action, counts and any comment drafts |
| Code names or jargon in plain text with no glossary entry | Rewrite in everyday words, or add a glossary entry                        |
| Publishing without the pre-publish check                  | Run it on every publish; the CLAUDE.md Long Documents rules apply         |
