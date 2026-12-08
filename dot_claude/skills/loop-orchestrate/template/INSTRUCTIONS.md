# Loop: {{TICKET}} orchestration

Re-read this file and `state.json` at the start of every tick. They are the only memory. `$LOOP_DIR` is the directory holding this file. Every `config.*` value below lives in `$LOOP_DIR/state.json`.

## Goal

{{GOAL}}

## Fixed decisions

{{FIXED_DECISIONS}}

## Slice fields (state.json)

`id`, `branch`, `status`, `wave` (default 1), `after` (optional slice ids), `review` (optional `worker` | `orchestrator`, overrides `config.review`), `model` / `reviewModel` (optional; a model id or the alias `heavy` / `builder` / `reviewer`, resolved through `config.models`), `prUrl`, `taskId`, `dispatchId`, `reviewTaskId`, `reviewDispatchId`, `reviewRound` (fix rounds used), `dodRejections`, `awaitingResend` (ISO time a DoD resend was sent; cleared on the next valid `worker_done` or the re-dispatch fallback), `resolvedModel`, `resolvedReviewModel`, `startedAt`, `note`.

## Statuses

`queued` -> `running` -> `in_review` -> `mr_created` | `needs_followup` | `blocked_on_user` | `failed`.

- `running`: builder working. `in_review`: reviewer working.
- `mr_created`: reviewer approved; the MR/PR stays Draft, the user un-drafts it.
- `needs_followup`: approved and shipped, follow-up slice queued; counts as `mr_created`.
- Terminal for wave gating: `mr_created`, `needs_followup`, `failed`. `blocked_on_user` holds later waves until the user decides.

## Tick procedure

1. Use the `runId` in `state.json`. On resume, check `orca orchestration run-current --json` and bind with `orca orchestration run-use --id <runId> --json` if the coordinator has no bound run. Keep an existing binding for another run intact. The launch scripts and mailbox checks take an explicit run ID.
2. Process any message Orca delivered directly to this chat for this run, then drain `orca orchestration check --run <runId> --json`. A wake containing a check command is a signal to drain the inbox. Process each delivery once.
   - `question` / `escalation`: decide, then `reply --id <message_id> --body "<answer>"`. If it needs the user, ask with the current session's question tool or chat.
   - `worker_done` from a builder (its `dispatchId` matches a `running` slice): apply the DoD rejection rule. If accepted: record `prUrl` (`jq --arg s <slice> --arg u <url> '.slices |= map(if .id==$s then . + {prUrl:$u} else . end)' "$LOOP_DIR/state.json" > "$LOOP_DIR/state.json.tmp" && mv "$LOOP_DIR/state.json.tmp" "$LOOP_DIR/state.json"`), `worker-release --dispatch <id>`, then pick the review path (see Review routing). If `--outcome failed`: set `failed` and release.
   - `worker_done` from a reviewer (its `dispatchId` matches the `reviewDispatchId` of an `in_review` slice): read `VERDICT:` in the summary, `worker-release --dispatch <id>`.
     - `approve`: set `mr_created` (or `needs_followup` if a follow-up was queued).
     - `changes_requested`: if `reviewRound` < 2, increment it, save the findings to `reviews/<slice>-r<reviewRound>.md`, then run `start-slice.sh <slice> --fix reviews/<slice>-r<reviewRound>.md`. Otherwise set `blocked_on_user` and tell the user.
   - Process the whole batch before checking again. Repeat until the inbox is empty. To recover a batch already handled by Orca but interrupted before updating state, use `orca orchestration inbox --terminal run:<runId> --limit 50 --full --json` and reconcile it against the saved slice states. Use `check --run <runId> --ack <delivery_id> --json` only with an older Orca version that requires acknowledgment.
3. Follow-up slice: if a builder stopped at a boundary or reported untouched rows, write `specs/<slice>-fu1.md` (same header as the parent: Branch, Ownership, Change, plus the untouched rows), append a `queued` slice `<slice>-fu1` with the same `wave` and the parent's `model`. Its branch is `config.branchPattern` with `{slice}` replaced by the follow-up id: parent `ctl-a` and pattern `feat/abc-123-{slice}` give `feat/abc-123-ctl-a-fu1`. Next follow-up is `-fu2`.
4. Slots: count slices that are `running` or `in_review`. While that count < `config.maxRunning` and an eligible slice is `queued`: `$LOOP_DIR/start-slice.sh <slice>` (it appends `_context.md` and `_contract.md`, and updates state.json). Start each launcher after the prior one has saved its state update.
   - Eligible: every lower-numbered wave is terminal, AND every id in `after` is `mr_created` or `needs_followup`.
5. `emptyTicks`: increment when step 2 found 0 messages, reset to 0 otherwise. At 3: `worker-list --run <runId> --include-remote --json`, act on `projection.nextAction`, reset to 0.
6. Stop when every slice is terminal (`failed` only with a user decision) and `worker-list --run <runId> --terminal-state reclaimable --json` is empty. Report a table with slice, status, model, and MR/PR URL. In Codex, complete the goal for this run when one is active.
7. If a user decision is the only way forward, surface it and wait for input. Otherwise follow the current session's wait procedure below.

## Wait for the next tick

```sh
orca orchestration check --run <runId> --peek --wait --types "worker_done,escalation,question" --timeout-ms 1500000 --json
```

- **Claude Code.** Use the command as the background wake signal, with `ScheduleWakeup` at 1800 seconds as the fallback.
- **Codex.** Wait for this command in the current session. If the shell tool yields a session ID, collect its result from that session. Run the next tick on a worker wake or when the wait times out. A timeout triggers another inbox check and the ordinary liveness checks. For an explicitly requested single tick, return after step 6 with the current status.

The wait only peeks at messages. The next tick drains the run's inbox and applies state changes.

## Review routing

`config.review` defaults to `heavy-only`. Decide the path per slice:

```
jq -r --arg s <slice> '.config as $c | .slices[] | select(.id==$s) | (.review // $c.review // "heavy-only") as $r | ((.model // "builder") as $m | ($c.models[$m] // $m)) as $b | if $r=="worker" or ($r!="orchestrator" and $b==$c.models.heavy) then "worker" else "orchestrator" end' "$LOOP_DIR/state.json"
```

- Serial mode: always add `--fresh` to `start-review.sh` and to `start-slice.sh --fix`.
- `worker`: run `$LOOP_DIR/start-review.sh <slice>`; handle the verdict as in step 2.
- `orchestrator`: check the slice yourself. All must hold: (1) the DoD table is complete with no unexplained ❌ or unverified row; (2) after `git -C "$repoPath" fetch origin <branch>`, `git -C "$repoPath" diff --stat origin/<base>...origin/<branch>` (`repoPath` = `config.repoPath`) lists only Ownership paths; (3) additions plus deletions are within `config.locCap` (about 10% tolerance, as in the builder contract). If all hold, set `mr_created`. If any fails, treat it as `changes_requested`: same `reviewRound` limit, same `--fix` re-dispatch with the failures as findings.

## DoD rejection rule

Reject a builder `worker_done` if its DoD table is missing, any row is ❌/unverified without a reason, or the PR URL is absent. Do NOT release the dispatch. Use the shared counter `dodRejections` (builder and reviewer rejections both count); at 2 set `blocked_on_user`, clear `awaitingResend`, and tell the user. Otherwise:

1. Send the missing items to the still-live worker: `orca orchestration send --to dispatch:<dispatchId> --subject "Follow-up" --body "<missing items>" --json`.
2. Increment `dodRejections` and set `awaitingResend` to the current ISO time, atomically (`jq --arg s <slice> --arg t <iso> '.slices |= map(if .id==$s then .dodRejections=((.dodRejections // 0)+1) | .awaitingResend=$t else . end)' "$LOOP_DIR/state.json" > "$LOOP_DIR/state.json.tmp" && mv "$LOOP_DIR/state.json.tmp" "$LOOP_DIR/state.json"`).
3. On each tick, for each running slice with `awaitingResend`, validate a new `worker_done` from the pending dispatch and clear `awaitingResend` once the report is accepted. A wake for another dispatch leaves the resend pending. If 25 minutes have passed without a replacement report, check `orca orchestration worker-show --dispatch <dispatchId> --json`. Once the dispatch is confirmed settled, release it, write the missing items to `reviews/<slice>-dod<N>.md` (N = `dodRejections`), run `$LOOP_DIR/start-slice.sh <slice> --fix reviews/<slice>-dod<N>.md`, and clear `awaitingResend`.

Reject a reviewer `worker_done` that lacks a `VERDICT:` line, or lacks findings for `changes_requested`, by incrementing `dodRejections` the same way and re-running `$LOOP_DIR/start-review.sh <slice>`; at 2 set `blocked_on_user`.

## Escalation handling

Workers escalate Blocking matters and log reversible local choices under Deviations from plan. Decide, then `reply`. If a decision needs the user, ask with the current session's question tool or chat and reply after the decision.
