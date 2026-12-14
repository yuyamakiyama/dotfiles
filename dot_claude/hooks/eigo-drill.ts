import { readFileSync } from "node:fs";
import { join } from "node:path";
import { TAGS, type Note, type Tag } from "./eigo-rewrite.ts";
import { addDays, tagCounts, writeJsonAtomic, type Host, type LogEntry } from "./eigo-store.ts";
import { MIN_WORDS, wordCount } from "./eigo-text.ts";

export type DrillItem = {
  readonly box: number;
  readonly due: string;
  readonly seen: number;
  readonly wrong: number;
};
export type DrillState = {
  readonly items: Readonly<Record<string, DrillItem>>;
  readonly lastProposal: string;
};
export type FixItem = {
  readonly id: string;
  readonly typed: string;
  readonly rewrite: string;
  readonly notes: readonly Note[];
};
export type ExpandItem = { readonly id: string; readonly typed: string };
export type Round = { readonly fix: readonly FixItem[]; readonly expand: readonly ExpandItem[] };

export const INTERVAL_DAYS: readonly number[] = [1, 3, 7, 14, 30];
export const FIX_COUNT = 4;
export const EXPAND_COUNT = 2;
const MAX_EXPAND_WORDS = 20;

export const itemId = ({ host, time, typed }: LogEntry): string =>
  new Bun.CryptoHasher("sha256").update(`${host}\n${time}\n${typed}`).digest("hex").slice(0, 12);

const isFix = ({ kind, outcome, typed, rewrite }: LogEntry): boolean =>
  (kind === "prompt" || kind === "polish") && outcome === "changed" && Boolean(typed && rewrite);

const isExpand = ({ kind, outcome, typed }: LogEntry): boolean => {
  if (kind !== "prompt" || outcome === "error") return false;
  const words = wordCount(typed);
  return words >= MIN_WORDS && words <= MAX_EXPAND_WORDS;
};

export const pickItems = (
  entries: readonly LogEntry[],
  state: DrillState,
  focus: readonly Tag[],
  day: string,
): Round => {
  const candidates = entries.map((entry) => {
    const id = itemId(entry);
    return {
      entry, id,
      due: state.items[id]?.due,
      focused: entry.notes.some(({ tag }) => focus.includes(tag)),
    };
  });
  const due = candidates
    .filter(({ due }) => due !== undefined && due <= day)
    .toSorted((a, b) => (a.due ?? "").localeCompare(b.due ?? "") || a.entry.time.localeCompare(b.entry.time));
  const fresh = candidates.filter(({ due }) => due === undefined)
    .toSorted((a, b) => Number(b.focused) - Number(a.focused) || b.entry.time.localeCompare(a.entry.time));
  const ordered = [...due, ...fresh];
  const fix = ordered.filter(({ entry }) => isFix(entry)).slice(0, FIX_COUNT)
    .map(({ entry: { typed, rewrite, notes }, id }) => ({ id, typed, rewrite, notes }));
  const used = new Set(fix.map(({ id }) => id));
  const expand = ordered.filter(({ id, entry }) => !used.has(id) && isExpand(entry)).slice(0, EXPAND_COUNT)
    .map(({ entry: { typed }, id }) => ({ id, typed }));
  return { fix, expand };
};

export const applyResult = (state: DrillState, id: string, correct: boolean, day: string): DrillState => {
  const before = state.items[id];
  const box = correct ? Math.min((before?.box ?? 0) + 1, INTERVAL_DAYS.length - 1) : 0;
  const item = {
    box,
    due: addDays(day, INTERVAL_DAYS[box] ?? 1),
    seen: (before?.seen ?? 0) + 1,
    wrong: (before?.wrong ?? 0) + Number(!correct),
  };
  return { ...state, items: { ...state.items, [id]: item } };
};

export const proposeFocus = (
  entries: readonly LogEntry[],
  focus: readonly Tag[],
  state: DrillState,
  day: string,
): readonly Tag[] | undefined => {
  const lastWeek = addDays(day, -7);
  if (state.lastProposal > lastWeek || !entries.some(({ time }) => time.slice(0, 10) <= lastWeek)) return undefined;
  const counts = tagCounts(entries, addDays(day, -14));
  const proposal = TAGS.map((tag) => ({ tag, count: counts[tag] ?? 0 }))
    .filter(({ count }) => count >= 3)
    .toSorted((a, b) => b.count - a.count)
    .slice(0, 2)
    .map(({ tag }) => tag);
  return proposal.length && (proposal.length !== focus.length || !proposal.every((tag) => focus.includes(tag)))
    ? proposal
    : undefined;
};

const statePath = (dir: string, host: Host): string => join(dir, `drill-${host}.json`);
const emptyState: DrillState = { items: {}, lastProposal: "" };
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isDrillItem = (value: unknown): value is DrillItem =>
  isRecord(value) && typeof value.box === "number" && typeof value.seen === "number" &&
  typeof value.wrong === "number" && typeof value.due === "string" && datePattern.test(value.due);

export const readState = (dir: string, host: Host): DrillState => {
  try {
    const content: unknown = JSON.parse(readFileSync(statePath(dir, host), "utf8"));
    if (!isRecord(content)) return emptyState;
    const items = Object.entries(isRecord(content.items) ? content.items : {})
      .flatMap(([id, item]): [string, DrillItem][] => isDrillItem(item) ? [[id, item]] : []);
    return {
      items: Object.fromEntries(items),
      lastProposal: typeof content.lastProposal === "string" && datePattern.test(content.lastProposal)
        ? content.lastProposal
        : "",
    };
  } catch {
    return emptyState;
  }
};

export const writeState = (dir: string, host: Host, state: DrillState): void =>
  writeJsonAtomic(statePath(dir, host), state);
