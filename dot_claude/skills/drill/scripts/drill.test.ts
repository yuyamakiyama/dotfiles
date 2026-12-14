import { entry, inClaude, inCodex, skillRunner } from "../../_shared/eigo-skill-testing.ts";
import { afterAll, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const script =
  [
    join(import.meta.dir, "executable_drill.ts"),
    join(import.meta.dir, "drill.ts"),
  ].find((p) => existsSync(p)) ?? "";
const skill = readFileSync(join(import.meta.dir, "..", "SKILL.md"), "utf8");
const root = mkdtempSync(join(tmpdir(), "eigo-drill-skill-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const run = skillRunner(script);
const write = (name: string, value: unknown): string => {
  const path = join(root, `${name}.json`);
  writeFileSync(path, JSON.stringify(value));
  return path;
};

const claudeEntries = Array.from({ length: 6 }, (_, i) =>
  entry({
    time: `2027-01-${10 + i}T10:00:00.000Z`,
    typed: `CLAUDE_ITEM ${i} please add the test for empty list case`,
    rewrite: `Please add test ${i} for the empty-list case.`,
    notes: [{ tag: "article", remark: "x" }],
  }),
);
const codexEntries = Array.from({ length: 6 }, (_, i) =>
  entry({
    host: "codex",
    time: `2027-01-${10 + i}T10:00:00.000Z`,
    typed: `CODEX_ITEM ${i} please add the test for empty list case`,
    rewrite: `Please add test ${i} for the empty-list case.`,
    notes: [{ tag: "tense", remark: "x" }],
  }),
);
const seeded = (name: string): string => {
  const data = join(root, name);
  mkdirSync(data, { recursive: true });
  const lines = [...claudeEntries, ...codexEntries].map((entry) => JSON.stringify(entry)).join("\n");
  writeFileSync(join(data, "log.jsonl"), lines + "\n");
  return data;
};
const data = seeded("a");
const data2 = seeded("b");
const data3 = seeded("c");
const data4 = seeded("d");
const data5 = join(root, "unused");

test("next: each host gets items only from its own pool", async () => {
  const claude = await run(data, ["next", "--host", "claude"], {
    ...inClaude,
    EIGO_TODAY: "2027-02-01",
  });
  const round = JSON.parse(claude.stdout);
  expect(round.fix.length).toBe(4);
  expect(round.expand.length).toBe(2);
  expect(claude.stdout).toContain("CLAUDE_ITEM");
  expect(claude.stdout).not.toContain("CODEX_ITEM");
  const codex = await run(data, ["next", "--host", "codex"], {
    ...inCodex,
    EIGO_TODAY: "2027-02-01",
  });
  expect(codex.stdout).toContain("CODEX_ITEM");
  expect(codex.stdout).not.toContain("CLAUDE_ITEM");
});

test("record: a wrong item returns the next day, a right one after 3 days, in this host's pool only", async () => {
  const first = JSON.parse(
    (
      await run(data, ["next", "--host", "claude"], {
        ...inClaude,
        EIGO_TODAY: "2027-02-01",
      })
    ).stdout,
  );
  const [wrong, right] = first.fix;
  const results = write("results", {
    results: [
      { id: wrong.id, correct: false },
      { id: right.id, correct: true },
    ],
    proposalShown: false,
  });
  const recorded = await run(
    data,
    ["record", "--host", "claude", "--results", results],
    { ...inClaude, EIGO_TODAY: "2027-02-01" },
  );
  expect(JSON.parse(recorded.stdout)).toEqual({
    recorded: 2,
    nextDue: "2027-02-02",
  });
  expect(existsSync(join(data, "drill-claude.json"))).toBe(true);
  expect(existsSync(join(data, "drill-codex.json"))).toBe(false);
  const dayTwo = JSON.parse(
    (
      await run(data, ["next", "--host", "claude"], {
        ...inClaude,
        EIGO_TODAY: "2027-02-02",
      })
    ).stdout,
  );
  expect(dayTwo.fix[0].id).toBe(wrong.id);
  expect(dayTwo.fix.map((f: { id: string }) => f.id)).not.toContain(right.id);
  const dayFour = JSON.parse(
    (
      await run(data, ["next", "--host", "claude"], {
        ...inClaude,
        EIGO_TODAY: "2027-02-04",
      })
    ).stdout,
  );
  expect(dayFour.fix.map((f: { id: string }) => f.id)).toContain(right.id);
});

test("record refuses an id from the other host's pool and writes nothing", async () => {
  const codexRound = JSON.parse(
    (
      await run(data2, ["next", "--host", "codex"], {
        ...inCodex,
        EIGO_TODAY: "2027-02-01",
      })
    ).stdout,
  );
  const results = write("foreign", {
    results: [{ id: codexRound.fix[0].id, correct: true }],
    proposalShown: false,
  });
  const result = await run(
    data2,
    ["record", "--host", "claude", "--results", results],
    { ...inClaude, EIGO_TODAY: "2027-02-01" },
  );
  expect(result.exitCode).toBe(1);
  expect(existsSync(join(data2, "drill-claude.json"))).toBe(false);
});

test("proposalShown stops the proposal for 7 days", async () => {
  const before = JSON.parse(
    (
      await run(data3, ["next", "--host", "codex"], {
        ...inCodex,
        EIGO_TODAY: "2027-01-17",
      })
    ).stdout,
  );
  expect(before.proposal).toEqual(["tense"]);
  await run(
    data3,
    [
      "record",
      "--host",
      "codex",
      "--results",
      write("shown", { results: [], proposalShown: true }),
    ],
    { ...inCodex, EIGO_TODAY: "2027-01-17" },
  );
  const after = JSON.parse(
    (
      await run(data3, ["next", "--host", "codex"], {
        ...inCodex,
        EIGO_TODAY: "2027-01-18",
      })
    ).stdout,
  );
  expect(after.proposal).toBeNull();
});

test("focus: stores tags and a date only", async () => {
  const result = await run(
    data4,
    ["focus", "--host", "claude", "--tags", "tense,article"],
    { ...inClaude, EIGO_TODAY: "2027-02-01" },
  );
  expect(JSON.parse(result.stdout)).toEqual({
    focus: ["tense", "article"],
    from: "2027-02-01",
  });
  const saved = readFileSync(join(data4, "focus.json"), "utf8");
  expect(saved).not.toContain("ITEM");
  expect(
    JSON.parse(saved).periods.some(
      (p: { from: string; tags: string[] }) =>
        p.from === "2027-02-01" && p.tags.join() === "tense,article",
    ),
  ).toBe(true);
});

test.each([
  ["an unknown tag", "spelling"],
  ["three tags", "tense,article,referent"],
  ["no tags", ""],
])("focus exits 1 on %s", async (_name, tags) => {
  const result = await run(
    data5,
    ["focus", "--host", "claude", "--tags", tags],
    inClaude,
  );
  expect(result.exitCode).toBe(1);
  expect(existsSync(join(data5, "focus.json"))).toBe(false);
});

test("a host mismatch exits 2 before anything is read", async () => {
  const result = await run(data, ["next", "--host", "codex"], inClaude);
  expect(result.exitCode).toBe(2);
  expect(result.stdout).toBe("");
});

test("an empty pool gives an empty round and exit 0", async () => {
  const result = await run(
    join(root, "empty"),
    ["next", "--host", "claude"],
    inClaude,
  );
  expect(result.exitCode).toBe(0);
  expect(JSON.parse(result.stdout)).toMatchObject({
    fix: [],
    expand: [],
    proposal: null,
  });
});

test("SKILL.md", () => {
  expect(skill.startsWith("---\nname: drill\ndescription: Use when ")).toBe(
    true,
  );
  expect(skill).toContain("drill.ts next --host <host>");
  expect(skill).toContain("drill.ts record --host <host> --results");
  expect(skill).toContain("drill.ts focus --host <host> --tags");
  expect(skill).toContain("Never pass the other value");
  expect(skill).toContain("goal, constraint and done when");
  expect(skill).not.toContain("log.jsonl");
});
