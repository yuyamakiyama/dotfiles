import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Env, Host } from "./eigo-store.ts";

export type SidecarCommand = {
  readonly argv: readonly string[];
  readonly stdin: string | undefined;
  readonly cwd: string;
  readonly outFile: string | undefined;
  readonly timeoutMs: number;
};
export type SidecarResult =
  | { readonly ok: true; readonly text: string; readonly ms: number }
  | { readonly ok: false; readonly ms: number };

export const TIMEOUT_MS: Readonly<Record<Host, number>> = { claude: 6000, codex: 8000 };

export const sidecarCommand = (
  host: Host,
  instruction: string,
  dir: string,
  env: Env,
): SidecarCommand => {
  const cwd = join(dir, "sidecar-cwd");
  const executable = env.EIGO_MODEL_STUB || host;
  const timeoutMs = TIMEOUT_MS[host];
  if (host === "claude") {
    return {
      argv: [executable, "-p", "--safe-mode", "--tools", "", "--model", "haiku", "--no-session-persistence", instruction],
      stdin: undefined,
      cwd,
      outFile: undefined,
      timeoutMs,
    };
  }
  const outFile = resolve(dir, "sidecar-out", `${process.pid}-${Date.now()}.txt`);
  return {
    argv: [
      executable, "exec", "--ephemeral", "--skip-git-repo-check", "--ignore-user-config",
      "--ignore-rules", "--disable", "hooks", "-s", "read-only", "-m", "gpt-6-luna",
      "-c", "model_reasoning_effort=low", "-c", "skills.include_instructions=false", "-o", outFile, "-",
    ],
    stdin: instruction,
    cwd,
    outFile,
    timeoutMs,
  };
};

export const runSidecar = async (command: SidecarCommand, env: Env): Promise<SidecarResult> => {
  const started = Date.now();
  const elapsed = () => Date.now() - started;
  const { outFile } = command;
  try {
    mkdirSync(command.cwd, { recursive: true });
    if (outFile) mkdirSync(dirname(outFile), { recursive: true });
    const proc = Bun.spawn([...command.argv], {
      cwd: command.cwd,
      env: { ...env, EIGO_NESTED: "1" },
      stdin: command.stdin === undefined ? "ignore" : new Blob([command.stdin]),
      stdout: "pipe",
      stderr: "ignore",
    });
    const stdout = new Response(proc.stdout).text().catch(() => "");
    const read = async (): Promise<string> => {
      if ((await proc.exited) !== 0) return "";
      return outFile && existsSync(outFile) ? readFileSync(outFile, "utf8") : stdout;
    };
    const deadline = Promise.withResolvers<string>();
    const timeout = setTimeout(() => {
      proc.kill("SIGKILL");
      deadline.resolve("");
    }, command.timeoutMs);
    const text = await Promise.race([read(), deadline.promise]).finally(() => clearTimeout(timeout));
    return text.trim() ? { ok: true, text: text.trim(), ms: elapsed() } : { ok: false, ms: elapsed() };
  } catch {
    return { ok: false, ms: elapsed() };
  } finally {
    if (outFile) rmSync(outFile, { force: true });
  }
};
