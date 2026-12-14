import type { LogEntry } from "../../hooks/eigo-store.ts";

export const inClaude = { CLAUDECODE: "1" };
export const inCodex = { CLAUDECODE: "", CODEX_THREAD_ID: "codex-fixture" };

export const skillRunner = (script: string) => async (
  data: string,
  args: readonly string[],
  env: Record<string, string>,
) => {
  const proc = Bun.spawn(["bun", script, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      EIGO_DATA_DIR: data,
      EIGO_TODAY: "2027-01-31",
      CODEX_THREAD_ID: "",
      CODEX_SANDBOX: "",
      CODEX_SANDBOX_NETWORK_DISABLED: "",
      ...env,
    },
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  return { stdout, stderr, exitCode };
};

export const entry = (overrides: Partial<LogEntry>): LogEntry => ({
  time: "2027-01-20T10:00:00.000Z",
  host: "claude",
  session: "s",
  kind: "prompt",
  typed: "t",
  rewrite: "r",
  notes: [],
  outcome: "changed",
  ms: 1,
  ...overrides,
});
