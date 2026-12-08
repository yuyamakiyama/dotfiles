---
name: loop-orchestrate
description: Use when asked to split a ticket into many parallel MRs/PRs, set up an orchestration loop, fan out workers across Orca worktrees, or run one worker per merge request.
---

# loop-orchestrate

For a new run, set `$LOOP_DIR` from the app where the user invoked this skill. A directory supplied by the user takes precedence.

| Calling app | Default `$LOOP_DIR`      |
| ----------- | ------------------------ |
| Codex       | `~/.codex/loops/<slug>`  |
| Claude Code | `~/.claude/loops/<slug>` |

```text
Choose orchestrator model → Setup → Orca run → Serial or parallel → Draft MRs/PRs
```

## Orchestrator model

For each new run, ask which model should coordinate it before planning slices or creating an Orca run. Offer keeping the current model or selecting one for the session's agent (`claude` or `codex`). Use exact IDs from `orca agent models --worktree current --agent <agent> --json`. Use any orchestrator model the user already selected. For an existing run, skip model selection and resume from its saved directory and ID. When resuming by slug alone, look for its `state.json` in both default roots. If both contain a run with that slug, use the run ID to disambiguate or ask the user.

- **Keep the current model.** Continue at Steps in this session.
- **Select another model.** Use a supported in-session model control when you can confirm the model changed. Otherwise launch a new coordinator in the same Orca workspace, using the current session's agent and the chosen model.

```sh
orca agent launch --worktree current --agent "$coordinator_agent" --model "$coordinator_model" --prompt "$coordinator_brief" --json
```

Pass a brief that gives the new session the original request, the calling app, any directory override, any confirmed ticket or run decisions, and the paths or links it needs. Include the selected model and tell the new coordinator to read this skill and continue directly at Steps. The new session owns setup, Orca run creation, and the driver.

When the launch receipt reports `prompt.outcome` as `journaled` or `handed-to-terminal`, report the new coordinator handle and selected model. The current session ends its part there. If the reply is lost, replay the exact launch from the same directory and host with `--retry-launch <operationId>`, keeping the same ID on retries. If the ID is absent, unknown, or expired, inspect the workspace for the original coordinator before deciding whether another launch is needed.

## Steps

1. Use the current session's question tool or chat to settle the ticket, slug, repo id, base branch, host (`gitlab` | `github`), maxRunning, branch pattern, commit type, build/verify command, LOC cap, and models. On Codex, ask on every new run whether Claude or Codex should build and review. Use one worker agent for the run, including serial mode. Use serial mode for fewer than four independent slices.
2. For a new run, create the parent of `$LOOP_DIR` if needed and use a fresh run directory. Set `$SKILL_DIR` to the directory containing this `SKILL.md`. Copy the serial files listed below from `$SKILL_DIR/template/`, or scaffold the parallel template with `cp -R "$SKILL_DIR/template" "$LOOP_DIR"` while the destination is absent.
3. Fill the placeholders in `INSTRUCTIONS.md` for parallel mode and in `state.json` for both modes. Set `config.agent` and `config.models` using Worker selection below. Use `jq` for the JSON values, including the numeric `maxRunning` and `locCap`.
4. `mv specs/_context.example.md specs/_context.md`; write it with the user. Write one `specs/<slice>.md` per slice from `_slice.example.md`, then delete the example.
5. Add each slice to `state.json` `slices[]`: `{id, branch, status:"queued", wave, after?, model?, reviewModel?, review?}`.
6. Run `orca orchestration run-current --json` before creating a run. If another run is still active in this coordinator, use a separate Orca session so its default inbox stays bound. Run `orca orchestration run-create --objective "<ticket>" --json` and store the returned `runId` in `state.json`. To resume, skip setup and continue from the saved directory and ID.
7. Start the driver for the current session and mode.

## Start the driver

| Mode | Start |
| --- | --- |
| Serial, either session | Follow `SERIAL.md` in the same session. |
| Parallel, Claude Code | Start `/loop Follow <absolute loop dir>/INSTRUCTIONS.md for one tick.` in dynamic mode. |
| Parallel, Codex | Start Goal mode when the current session exposes `create_goal`, then follow `INSTRUCTIONS.md` for the first tick and continue in the same session. |

For Codex, the user's preference is to start Goal mode automatically when available. Use `get_goal` if available before creating a goal. Reuse an active goal for this run. Preserve any unrelated goal and use the in-session driver if the goal slot is occupied. A paused goal for this run resumes through the user's Goal mode controls.

Use this objective with the actual absolute path:

```text
Coordinate the Orca run in <absolute loop dir>/INSTRUCTIONS.md until every slice meets its terminal criteria and no reclaimable workers remain. Follow the Codex wait procedure and report the final slice table.
```

If `create_goal` is unavailable, run the same Codex tick procedure in the current session. In an interactive Codex CLI, the user can also enter `/goal <objective>` in the same session.

## Placeholders

| Placeholder | File | Meaning |
| --- | --- | --- |
| `{{TICKET}}` | INSTRUCTIONS.md, state.json | ticket id |
| `{{SLUG}}` | state.json | loop dir name |
| `{{GOAL}}` | INSTRUCTIONS.md | end state for every slice |
| `{{FIXED_DECISIONS}}` | INSTRUCTIONS.md | user decisions list |
| `{{REPO_ID}}` | state.json | Orca repo id, bare (no `id:`; scripts strip it if present) |
| `{{REPO_PATH}}` | state.json | absolute path of the invoking repo checkout |
| `{{BASE_BRANCH}}` | state.json | MR/PR target |
| `{{HOST}}` | state.json | `gitlab` or `github` |
| `{{BRANCH_PATTERN}}` | state.json | contains `{slice}` token |
| `{{COMMIT_TYPE}}` | state.json | Conventional Commit type |
| `{{BUILD_CMD}}` | state.json | build/verify command |
| `{{PR_CREATE}}` | specs/_contract.md | filled by start-slice.sh per host |

## Worker selection

Store the chosen Orca agent ID (`claude` or `codex`) in `config.agent`. Claude Code defaults to Claude workers. The coordinator and workers can use different agents. Confirm availability with `orca agent installed --worktree current --json` as needed.

`config.models` holds the `builder`, `reviewer`, and `heavy` roles. Per-slice `model` and `reviewModel` resolve either to one of these roles or to a model ID for the selected agent.

For Codex workers, use supported Codex model IDs from `orca agent models --worktree current --agent codex --json`. Set a role to `null` to use Orca's default for that role. Set an explicit `heavy` model when using heavy routing. Replace any Claude model IDs in both the role defaults and slice overrides.

For Claude workers, use these defaults and keep Haiku out of the rotation.

| Work | Model |
| --- | --- |
| Build / implementation of every slice, whatever its size | sonnet |
| Re-dispatch of a slice after a sonnet builder failed twice on the same problem (debugging) | heavy (fable) |
| Review of a slice | sonnet |
| Independent verification of a core diff (`review: worker`, `reviewModel: heavy`) | heavy (fable) |
| Follow-up `-fuN` slices | same as parent |

An explicit `reviewModel` selects the review worker's model. With no override, a heavy builder gets a heavy reviewer and other builders get the reviewer default. The scripts record `resolvedModel` and `resolvedReviewModel`.

## Review

`config.review` defaults to `heavy-only`; a slice's `review` (`worker` | `orchestrator`) overrides it. Heavy builder or `worker`: `start-review.sh`. Otherwise the orchestrator checks DoD table, Ownership paths in `git diff --stat`, and LOC cap, then sets `mr_created`; failure uses `--fix`. Trade-off: orchestrator check weakens builder≠verifier for mechanical slices; accepted to halve reviewer cost.

## Serial mode

One worker, one worktree, all slices in order. Copy only `state.json`, `specs/`, `reviews/`, `SERIAL.md`, `start-serial.sh`, `start-slice.sh`, and `start-review.sh` to `$LOOP_DIR`. Reviews and fixes always use `--fresh`.

## Flow

Builder (`start-slice.sh`) makes a Draft MR/PR; after DoD validation, review returns `VERDICT: approve|changes_requested`. Max 2 fix rounds, then `blocked_on_user`. Bad DoD reports get `send` (`dodRejections`, `awaitingResend`), then `--fix` as fallback. Approval sets `mr_created`; the user un-drafts.
