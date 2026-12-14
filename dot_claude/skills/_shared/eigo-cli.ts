import { readFileSync } from "node:fs";
import { verifiedHost, type Env, type Host } from "../../hooks/eigo-store.ts";

export const flagValue = (argv: readonly string[], name: string): string | undefined => {
  const index = argv.indexOf(`--${name}`);
  return index < 0 ? undefined : argv[index + 1];
};

export const hostOrExit = (argv: readonly string[], env: Env): Host => {
  const host = verifiedHost(flagValue(argv, "host"), env);
  if (host) return host;
  process.stderr.write("eigo: --host is missing or does not match this agent\n");
  process.exit(2);
};

export const readJsonFile = (path: string): unknown => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
};

export const printJson = (value: unknown): void => {
  process.stdout.write(JSON.stringify(value) + "\n");
};

export const fail = (message: string): never => {
  process.stderr.write(`eigo: ${message}\n`);
  process.exit(1);
};
