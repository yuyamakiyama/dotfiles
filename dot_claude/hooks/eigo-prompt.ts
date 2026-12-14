#!/usr/bin/env bun
import { enforce, instruction, parseReply, render, verdict } from "./eigo-rewrite.ts";
import { runSidecar, sidecarCommand } from "./eigo-sidecar.ts";
import {
  addDays,
  appendLog,
  currentFocus,
  dataDir,
  isHost,
  isOff,
  readLog,
  tagCounts,
  today,
  type Env,
  type Host,
  type LogEntry,
} from "./eigo-store.ts";
import { looksSecret, skipReason, typedText } from "./eigo-text.ts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const recentCounts = (
  dir: string,
  host: Host,
  day: string,
  time: string,
): Readonly<Record<string, number>> | undefined => {
  try {
    const currentTime = Date.parse(time);
    const entries = readLog(dir, host).filter((entry) =>
      entry.outcome === "changed" && Date.parse(entry.time) <= currentTime);
    return tagCounts(entries, addDays(day, -30));
  } catch {
    return undefined;
  }
};

const run = async (raw: string, hostArg: unknown, env: Env): Promise<string | undefined> => {
  if (env.EIGO_NESTED === "1" || isOff(env) || !isHost(hostArg)) return undefined;
  const input: unknown = JSON.parse(raw);
  if (!isRecord(input) || typeof input.prompt !== "string") return undefined;
  if (typeof input.agent_id === "string" && input.agent_id) return undefined;
  if (hostArg === "claude" && env.CLAUDE_CODE_ENTRYPOINT && env.CLAUDE_CODE_ENTRYPOINT !== "cli") return undefined;
  if (skipReason(input.prompt) !== undefined) return undefined;

  const typed = typedText(input.prompt);
  const dir = dataDir(env);
  const day = today(env);
  const focus = currentFocus(dir, day);
  const result = await runSidecar(sidecarCommand(hostArg, instruction(typed, focus), dir, env), env);
  const entry: Omit<LogEntry, "rewrite" | "notes" | "inlineTags" | "outcome"> = {
    time: new Date().toISOString(),
    host: hostArg,
    session: typeof input.session_id === "string" && /^[A-Za-z0-9-]+$/.test(input.session_id)
      ? input.session_id
      : "",
    kind: "prompt",
    typed,
    ms: result.ms,
  };
  const parsed = result.ok ? parseReply(result.text) : undefined;
  if (!parsed) {
    appendLog(dir, { ...entry, rewrite: "", notes: [], outcome: "error" });
    return undefined;
  }

  const { assessment, notes, changes, rewrite } = parsed;
  const reply = enforce(
    {
      rewrite,
      notes: notes.filter(({ remark }) => !looksSecret(remark)),
      ...(assessment && !looksSecret(assessment.tone) && { assessment }),
      ...(changes && { changes: changes.filter(({ text }) => !looksSecret(text)) }),
    },
    focus,
  );
  if (looksSecret(rewrite) || looksSecret(reply.rewrite)) {
    appendLog(dir, { ...entry, rewrite: "", notes: [], outcome: "dropped" });
    return undefined;
  }
  const cleanReply = {
    ...reply,
    notes: reply.notes.filter(({ remark }) => !looksSecret(remark)),
  };
  const outcome = verdict(typed, cleanReply.rewrite);
  const counts =
    outcome === "changed" && cleanReply.assessment
      ? recentCounts(dir, hostArg, day, entry.time)
      : undefined;
  const rendered = outcome === "changed" ? render(cleanReply, counts) : undefined;
  const inlineTags = rendered?.inlineTags.filter((tag) => !cleanReply.notes.some((note) => note.tag === tag));
  appendLog(dir, {
    ...entry,
    rewrite: cleanReply.rewrite,
    notes: cleanReply.notes,
    ...(inlineTags?.length && { inlineTags }),
    outcome,
  });
  return rendered ? JSON.stringify({ systemMessage: rendered.message }) : undefined;
};

if (import.meta.main) {
  const output = await Bun.stdin.text().then((raw) => run(raw, process.argv[2], process.env))
    .catch(() => undefined);
  if (output !== undefined) process.stdout.write(output);
  process.exitCode = 0;
}
