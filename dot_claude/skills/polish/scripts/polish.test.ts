import { entry, inClaude, inCodex, skillRunner } from "../../_shared/eigo-skill-testing.ts";
import { afterAll, describe, expect, test } from "bun:test";
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appendLog, readLog } from "../../../hooks/eigo-store.ts";

const script =
  [
    join(import.meta.dir, "executable_polish.ts"),
    join(import.meta.dir, "polish.ts"),
  ].find((p) => existsSync(p)) ?? "";
const skill = readFileSync(join(import.meta.dir, "..", "SKILL.md"), "utf8");
const root = mkdtempSync(join(tmpdir(), "eigo-polish-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const run = skillRunner(script);
const seed = (name: string): string => {
  const data = join(root, name);
  appendLog(
    data,
    entry({
      typed: "CLAUDE_ONLY_TEXT",
      notes: [{ tag: "article", remark: "a" }],
    }),
  );
  appendLog(
    data,
    entry({ kind: "polish", notes: [{ tag: "article", remark: "b" }] }),
  );
  appendLog(
    data,
    entry({
      host: "codex",
      typed: "CODEX_ONLY_TEXT",
      notes: [
        { tag: "tense", remark: "c" },
        { tag: "tense", remark: "d" },
        { tag: "tense", remark: "e" },
      ],
    }),
  );
  appendLog(
    data,
    entry({
      time: "2026-12-30T10:00:00.000Z",
      notes: [{ tag: "referent", remark: "old" }],
    }),
  );
  return data;
};

describe("stats", () => {
  test("a skill running as one host cannot read the other host's entries", async () => {
    const data = seed("filter");
    const claude = await run(data, ["stats", "--host", "claude"], inClaude);
    expect(JSON.parse(claude.stdout).counts).toEqual({ article: 2 });
    expect(claude.stdout).not.toContain("tense");
    expect(claude.stdout).not.toContain("ONLY_TEXT");
    const codex = await run(data, ["stats", "--host", "codex"], inCodex);
    expect(JSON.parse(codex.stdout).counts).toEqual({ tense: 3 });
    expect(codex.stdout).not.toContain("article");
  });

  test.each([
    [
      "codex declared inside Claude Code",
      ["stats", "--host", "codex"],
      inClaude,
    ],
    [
      "claude declared outside Claude Code",
      ["stats", "--host", "claude"],
      inCodex,
    ],
    ["no host", ["stats"], inClaude],
  ])("exits 2 with nothing on stdout: %s", async (_name, args, env) => {
    const result = await run(
      seed(`mismatch-${args.length}-${env.CLAUDECODE}`),
      args,
      env,
    );
    expect(result.exitCode).toBe(2);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("--host");
  });

  test("stats ignores damaged lines", async () => {
    const data = seed("damaged");
    appendFileSync(
      join(data, "log.jsonl"),
      'not json\n{"host":"gemini","notes":[{"tag":"article","remark":"x"}]}\n{"time":"2027-01-2',
    );
    const result = await run(data, ["stats", "--host", "claude"], inClaude);
    expect(JSON.parse(result.stdout)).toMatchObject({
      host: "claude",
      days: 30,
      counts: { article: 2 },
    });
  });
});

describe("log", () => {
  const write = (name: string, value: unknown): string => {
    const path = join(root, `${name}.json`);
    writeFileSync(path, JSON.stringify(value));
    return path;
  };
  const draft = {
    typed: "i will share the status with team tomorrow",
    rewrite: "I will share the status with the team tomorrow.",
    notes: [{ tag: "article", remark: 'add "the" before "team"' }],
  };

  test("appends a polish entry tagged with the host it ran in", async () => {
    const data = join(root, "log-ok");
    const result = await run(
      data,
      ["log", "--host", "codex", "--entry", write("ok", draft)],
      inCodex,
    );
    expect(JSON.parse(result.stdout)).toEqual({ logged: true, text: "stored" });
    expect(readLog(data, "codex")).toMatchObject([
      {
        kind: "polish",
        host: "codex",
        typed: draft.typed,
        rewrite: draft.rewrite,
        outcome: "changed",
        notes: draft.notes,
      },
    ]);
    expect(readLog(data, "claude")).toEqual([]);
    expect(statSync(join(data, "log.jsonl")).mode & 0o777).toBe(0o600);
  });

  test("withholds the text when the draft looks like it holds a secret", async () => {
    const data = join(root, "log-secret");
    const secret = ["gh", "p_", "a1B2c3D4".repeat(5)].join("");
    const result = await run(
      data,
      [
        "log",
        "--host",
        "claude",
        "--entry",
        write("secret", { ...draft, typed: `${draft.typed} ${secret}` }),
      ],
      inClaude,
    );
    expect(JSON.parse(result.stdout)).toEqual({
      logged: true,
      text: "withheld",
    });
    expect(readLog(data, "claude")).toMatchObject([
      { typed: "", rewrite: "", notes: draft.notes },
    ]);
    expect(readFileSync(join(data, "log.jsonl"), "utf8")).not.toContain(secret);
  });

  test("withholds draft text and drops notes that contain a secret", async () => {
    const data = join(root, "secret-note");
    const secret = ["gh", "p_", "a1B2c3D4".repeat(4)].join("");
    const path = write("secret-note", {
      ...draft,
      notes: [...draft.notes, { tag: "referent", remark: secret }],
    });
    const output = await run(data, ["log", "--host", "claude", "--entry", path], inClaude);
    expect(JSON.parse(output.stdout)).toEqual({ logged: true, text: "withheld" });
    expect(readLog(data, "claude")).toMatchObject([{ typed: "", rewrite: "", notes: draft.notes }]);
    expect(readFileSync(join(data, "log.jsonl"), "utf8")).not.toContain(secret);
  });

  test.each([
    ["an unknown tag", { ...draft, notes: [{ tag: "spelling", remark: "x" }] }],
    ["a missing draft", { rewrite: "x", notes: [] }],
  ])("exits 1 and appends nothing: %s", async (name, value) => {
    const data = join(root, `log-bad-${name.length}`);
    const result = await run(
      data,
      [
        "log",
        "--host",
        "claude",
        "--entry",
        write(`bad-${name.length}`, value),
      ],
      inClaude,
    );
    expect(result.exitCode).toBe(1);
    expect(existsSync(join(data, "log.jsonl"))).toBe(false);
  });
});

describe("SKILL.md", () => {
  test("frontmatter and the parts the scripts rely on", () => {
    expect(skill.startsWith("---\nname: polish\ndescription: Use when ")).toBe(
      true,
    );
    expect(skill).toContain("polish.ts stats --host <host>");
    expect(skill).toContain("polish.ts log --host <host> --entry");
    expect(skill).toContain("Never pass the other value");
    expect(skill).toContain("Never post, send or comment anywhere");
    expect(skill).not.toContain("log.jsonl");
  });
});
