import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const doc = readFileSync(join(import.meta.dir, "..", "CLAUDE.md"), "utf8");
const sections = doc
  .split("\n## ")
  .filter((s) => s.startsWith("Long Documents"));
const section = sections[0] ?? "";

describe("Long Documents section", () => {
  test("exists once and the file still ends with the delegation import", () => {
    expect(sections.length).toBe(1);
    expect(doc.trimEnd().endsWith("@DELEGATION.md")).toBe(true);
    expect(doc.indexOf("## Long Documents")).toBeGreaterThan(
      doc.indexOf("## Communication"),
    );
    expect(doc.indexOf("## Long Documents")).toBeLessThan(
      doc.indexOf("## Agent & Skills Usage"),
    );
  });

  test.each([
    "explicit exception to the brevity rules",
    "more than about 400 words",
    "that you write for me to read",
    "keeps its own conventions",
    "at most 3 lines",
    "Define every new term at the top",
    "one idea in each",
    '"In one or two sentences, what will this do?"',
    "There is no skip word",
    "Check understanding only",
    "interactive session",
    "plan approval, design approval, scope confirmation at ticket kickoff",
    "nothing to approve",
    "Never ask for a read-back in an unattended run",
    "an Orca worker, a loop, a scheduled task, a headless or SDK session, or a subagent",
  ])("contains: %s", (phrase) => {
    expect(section).toContain(phrase);
  });

  test.each(["AskUserQuestion", "Claude Docs", "@DELEGATION.md"])(
    "reads the same in the Codex copy: no %s",
    (rewritten) => {
      expect(section).not.toContain(rewritten);
    },
  );
});
