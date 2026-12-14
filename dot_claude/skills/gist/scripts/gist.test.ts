import { inClaude, inCodex, skillRunner } from "../../_shared/eigo-skill-testing.ts";
import { afterAll, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readLog } from "../../../hooks/eigo-store.ts";

const script =
  [
    join(import.meta.dir, "executable_gist.ts"),
    join(import.meta.dir, "gist.ts"),
  ].find((p) => existsSync(p)) ?? "";
const skill = readFileSync(join(import.meta.dir, "..", "SKILL.md"), "utf8");
const root = mkdtempSync(join(tmpdir(), "eigo-gist-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const run = skillRunner(script);

test("log appends a count with no text, tagged with the host", async () => {
  const data = join(root, "ok");
  const result = await run(data, ["log", "--host", "codex"], inCodex);
  expect(JSON.parse(result.stdout)).toEqual({ logged: true });
  expect(readLog(data, "codex")).toMatchObject([
    {
      kind: "gist",
      host: "codex",
      typed: "",
      rewrite: "",
      notes: [],
      outcome: "ok",
      ms: 0,
    },
  ]);
  expect(readLog(data, "claude")).toEqual([]);
  expect(statSync(join(data, "log.jsonl")).mode & 0o777).toBe(0o600);
});

test("log takes no text at all", async () => {
  const data = join(root, "text");
  const result = await run(
    data,
    ["log", "--host", "claude", "--text", "SENTINEL_TEXT"],
    inClaude,
  );
  expect(result.exitCode).toBe(1);
  expect(existsSync(join(data, "log.jsonl"))).toBe(false);
});

test("a host mismatch exits 2 and logs nothing", async () => {
  const data = join(root, "mismatch");
  const result = await run(data, ["log", "--host", "codex"], inClaude);
  expect(result.exitCode).toBe(2);
  expect(existsSync(join(data, "log.jsonl"))).toBe(false);
});

test.each([
  ["no host markers", { CLAUDECODE: "" }],
  ["both host markers", { ...inCodex, ...inClaude }],
])("log refuses a declared Codex host with %s", async (name, env) => {
  const data = join(root, name);
  const output = await run(data, ["log", "--host", "codex"], env);
  expect(output.exitCode).toBe(2);
  expect(output.stdout).toBe("");
  expect(existsSync(join(data, "log.jsonl"))).toBe(false);
});

test("SKILL.md", () => {
  expect(skill.startsWith("---\nname: gist\ndescription: Use when ")).toBe(
    true,
  );
  expect(skill).toContain("gist.ts log --host <host>");
  expect(skill).toContain("Never pass the other value");
  expect(skill).toContain("exactly three lines");
  expect(skill).not.toContain("log.jsonl");
});
