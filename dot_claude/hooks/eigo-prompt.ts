#!/usr/bin/env bun
import { enforce, instruction, parseReply, render, verdict } from "./eigo-rewrite.ts";
import { runSidecar, sidecarCommand } from "./eigo-sidecar.ts";
import { appendLog, currentFocus, dataDir, isHost, isOff, today, type Env, type LogEntry } from "./eigo-store.ts";
import { looksSecret, skipReason, typedText } from "./eigo-text.ts";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const run = async (raw: string, hostArg: unknown, env: Env): Promise<string | undefined> => {
  if (env.EIGO_NESTED === "1" || isOff(env) || !isHost(hostArg)) return undefined;
  const input: unknown = JSON.parse(raw);
  if (!isRecord(input) || typeof input.prompt !== "string") return undefined;
  if (typeof input.agent_id === "string" && input.agent_id) return undefined;
  if (hostArg === "claude" && env.CLAUDE_CODE_ENTRYPOINT && env.CLAUDE_CODE_ENTRYPOINT !== "cli") return undefined;
  if (skipReason(input.prompt) !== undefined) return undefined;

  const typed = typedText(input.prompt);
  const dir = dataDir(env);
  const focus = currentFocus(dir, today(env));
  const result = await runSidecar(sidecarCommand(hostArg, instruction(typed, focus), dir, env), env);
  const entry: Omit<LogEntry, "rewrite" | "notes" | "outcome"> = {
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

  const reply = enforce({
    rewrite: parsed.rewrite,
    notes: parsed.notes.filter(({ remark }) => !looksSecret(remark)),
  }, focus);
  if (looksSecret(parsed.rewrite) || looksSecret(reply.rewrite)) {
    appendLog(dir, { ...entry, rewrite: "", notes: [], outcome: "dropped" });
    return undefined;
  }
  const cleanReply = { ...reply, notes: reply.notes.filter(({ remark }) => !looksSecret(remark)) };
  const outcome = verdict(typed, cleanReply.rewrite);
  appendLog(dir, { ...entry, ...cleanReply, outcome });
  return outcome === "changed" ? JSON.stringify({ systemMessage: render(cleanReply) }) : undefined;
};

if (import.meta.main) {
  const output = await Bun.stdin.text().then((raw) => run(raw, process.argv[2], process.env))
    .catch(() => undefined);
  if (output !== undefined) process.stdout.write(output);
  process.exitCode = 0;
}
