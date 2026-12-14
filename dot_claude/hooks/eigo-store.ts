import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { isTag, type Note, type Tag } from "./eigo-rewrite.ts";

export type Env = Readonly<Record<string, string | undefined>>;
export type Host = "claude" | "codex";
export type Kind = "prompt" | "polish" | "gist";
export type Outcome = "changed" | "ok" | "dropped" | "error";
export type LogEntry = {
  readonly time: string;
  readonly host: Host;
  readonly session: string;
  readonly kind: Kind;
  readonly typed: string;
  readonly rewrite: string;
  readonly notes: readonly Note[];
  readonly inlineTags?: readonly Tag[];
  readonly outcome: Outcome;
  readonly ms: number;
};
export type FocusPeriod = { readonly from: string; readonly tags: readonly Tag[] };

const datePattern = /^\d{4}-\d{2}-\d{2}$/;

export const isHost = (value: unknown): value is Host => value === "claude" || value === "codex";

export const verifiedHost = (declared: unknown, env: Env): Host | undefined => {
  const inClaude = env.CLAUDECODE === "1";
  const inCodex = Boolean(env.CODEX_THREAD_ID || env.CODEX_SANDBOX || env.CODEX_SANDBOX_NETWORK_DISABLED);
  if (declared === "claude" && inClaude && !inCodex) return declared;
  if (declared === "codex" && inCodex && !inClaude) return declared;
  return undefined;
};

export const dataDir = (env: Env): string =>
  env.EIGO_DATA_DIR || join(env.HOME ?? homedir(), ".local", "share", "eigo");

export const today = (env: Env): string => {
  if (env.EIGO_TODAY && datePattern.test(env.EIGO_TODAY)) return env.EIGO_TODAY;
  const now = new Date();
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

export const addDays = (day: string, days: number): string => {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

export const isOff = (env: Env): boolean =>
  Boolean(env.EIGO_OFF && env.EIGO_OFF !== "0") || existsSync(join(dataDir(env), "off"));

export const appendLog = (dir: string, entry: LogEntry): void => {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "log.jsonl");
  appendFileSync(path, JSON.stringify(entry) + "\n", { mode: 0o600 });
  chmodSync(path, 0o600);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parse = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
};

const isNote = (value: unknown): value is Note =>
  isRecord(value) && isTag(value.tag) && typeof value.remark === "string";

const isLogEntry = (value: unknown): value is Omit<LogEntry, "inlineTags"> & { readonly inlineTags?: unknown } =>
  isRecord(value) &&
  typeof value.time === "string" &&
  isHost(value.host) &&
  typeof value.session === "string" &&
  (value.kind === "prompt" || value.kind === "polish" || value.kind === "gist") &&
  typeof value.typed === "string" &&
  typeof value.rewrite === "string" &&
  Array.isArray(value.notes) && value.notes.every(isNote) &&
  (value.outcome === "changed" || value.outcome === "ok" || value.outcome === "dropped" || value.outcome === "error") &&
  typeof value.ms === "number";

export const readLog = (dir: string, host: Host): readonly LogEntry[] => {
  const path = join(dir, "log.jsonl");
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").split("\n").map(parse).filter(isLogEntry)
    .filter((entry) => entry.host === host)
    .map(({ time, host, session, kind, typed, rewrite, notes, inlineTags, outcome, ms }) => ({
      time, host, session, kind, typed, rewrite,
      notes: notes.map(({ tag, remark }) => ({ tag, remark })),
      ...(Array.isArray(inlineTags) && inlineTags.length && inlineTags.every(isTag) && { inlineTags }),
      outcome, ms,
    }));
};

export const tagCounts = (entries: readonly LogEntry[], since: string): Readonly<Record<string, number>> =>
  entries.filter((entry) => entry.time.slice(0, 10) >= since)
    .flatMap(({ notes, inlineTags = [] }) => [
      ...notes.map(({ tag }) => tag),
      ...[...new Set(inlineTags)].filter((tag) => !notes.some((note) => note.tag === tag)),
    ])
    .reduce<Readonly<Record<string, number>>>((counts, tag) => ({
      ...counts, [tag]: (counts[tag] ?? 0) + 1,
    }), {});

export const defaultFocus = (start: string): readonly FocusPeriod[] => [
  { from: start, tags: ["referent"] },
  { from: addDays(start, 14), tags: ["article", "countability"] },
  { from: addDays(start, 28), tags: ["collocation", "preposition"] },
];

export const writeJsonAtomic = (path: string, value: unknown): void => {
  mkdirSync(dirname(path), { recursive: true });
  const staged = `${path}.${process.pid}.tmp`;
  writeFileSync(staged, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  renameSync(staged, path);
};

const isFocusPeriod = (value: unknown): value is FocusPeriod =>
  isRecord(value) && typeof value.from === "string" && datePattern.test(value.from) &&
  Array.isArray(value.tags) && value.tags.every(isTag);

const focusPeriods = (path: string, day: string): readonly FocusPeriod[] => {
  if (!existsSync(path)) writeJsonAtomic(path, { periods: defaultFocus(day) });
  const value = parse(readFileSync(path, "utf8"));
  return isRecord(value) && Array.isArray(value.periods) ? value.periods.filter(isFocusPeriod) : [];
};

export const currentFocus = (dir: string, day: string): readonly Tag[] => {
  try {
    return focusPeriods(join(dir, "focus.json"), day).findLast(({ from }) => from <= day)?.tags ?? [];
  } catch {
    return [];
  }
};

export const setFocus = (dir: string, day: string, tags: readonly Tag[]): void => {
  const path = join(dir, "focus.json");
  const periods = [...focusPeriods(path, day), { from: day, tags }].toSorted((a, b) => a.from.localeCompare(b.from));
  writeJsonAtomic(path, { periods });
};
