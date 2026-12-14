import { afterAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const repo = join(import.meta.dir, "..", "..");
const basePath = join(import.meta.dir, "..", "settings.base.json");
const mergePath = join(
  repo,
  "run_onchange_after_claude-settings-merge.sh.tmpl",
);
const codexPath = join(repo, ".chezmoitemplates", "codex-hooks.json.tmpl");
const modifyPath = join(repo, "dot_codex", "modify_hooks.json.tmpl");
const inSource =
  existsSync(mergePath) && existsSync(codexPath) && existsSync(modifyPath);
const root = mkdtempSync(join(tmpdir(), "eigo-registration-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const commands = (
  groups: readonly { hooks: readonly { command?: string }[] }[],
): string[] =>
  groups.flatMap((group) => group.hooks.map((hook) => hook.command ?? ""));
const orca = {
  hooks: [
    { type: "command", command: "sh ~/.orca/agent-hooks/claude-hook.sh" },
  ],
};

describe("Claude Code", () => {
  const base = JSON.parse(readFileSync(basePath, "utf8"));
  const groups = base.hooks.UserPromptSubmit;

  test("one group; the four existing hooks keep their order; eigo is last", () => {
    expect(groups.length).toBe(1);
    expect(commands(groups)).toEqual([
      "bun ~/.claude/hooks/orca-worktree-name.ts",
      "bun ~/.claude/hooks/orca-branch-name.ts",
      "bun ~/.claude/hooks/jira-kickoff.ts",
      "bun ~/.claude/hooks/stale-plugin-hooks.ts",
      "bun ~/.claude/hooks/eigo-prompt.ts claude",
    ]);
    expect(groups[0].hooks[4]).toEqual({
      type: "command",
      command: "bun ~/.claude/hooks/eigo-prompt.ts claude",
      timeout: 10,
    });
  });

  test("the Claude settings never name the codex host", () => {
    expect(readFileSync(basePath, "utf8")).not.toContain(
      "eigo-prompt.ts codex",
    );
  });

  test.skipIf(!inSource || Bun.which("jq") === null)(
    "the merge keeps base hooks first and Orca's entry last",
    async () => {
      const program =
        /--slurpfile base "\$base" '([\s\S]*?)' >"\$tmp"/.exec(
          readFileSync(mergePath, "utf8"),
        )?.[1] ?? "";
      const live = join(root, "live.json");
      writeFileSync(
        live,
        JSON.stringify({
          hooks: {
            UserPromptSubmit: [
              orca,
              { hooks: [{ type: "command", command: "bun stray.ts" }] },
            ],
          },
        }),
      );
      const proc = Bun.spawn(
        [
          "jq",
          "-n",
          "--slurpfile",
          "live",
          live,
          "--slurpfile",
          "base",
          basePath,
          program,
        ],
        { stdout: "pipe" },
      );
      const merged = JSON.parse(await new Response(proc.stdout).text());
      expect(commands(merged.hooks.UserPromptSubmit)).toEqual([
        ...commands(groups),
        "sh ~/.orca/agent-hooks/claude-hook.sh",
      ]);
    },
  );
});

describe.skipIf(!inSource)("Codex", () => {
  const read = () => JSON.parse(readFileSync(codexPath, "utf8"));
  const existing = {
    hooks: [
      {
        type: "command",
        command: "bun ~/.claude/hooks/orca-worktree-name.ts",
        timeout: 10,
      },
      {
        type: "command",
        command: "bun ~/.claude/hooks/orca-branch-name.ts",
        timeout: 10,
      },
      {
        type: "command",
        command:
          "JIRA_SITE=\"$(jq -r '.env.JIRA_SITE // empty' ~/.claude/settings.json)\" bun ~/.claude/hooks/jira-kickoff.ts",
        timeout: 10,
      },
    ],
  };
  const eigo = {
    hooks: [
      {
        type: "command",
        command: "bun ~/.claude/hooks/eigo-prompt.ts codex",
        timeout: 12,
      },
    ],
  };

  test("the existing group is untouched and the frozen eigo group follows it", () => {
    const managed = read();
    expect(managed.UserPromptSubmit).toEqual([existing, eigo]);
    expect([
      managed.PreToolUse.length,
      managed.PostToolUse.length,
      managed.SessionStart.length,
    ]).toEqual([3, 1, 1]);
  });

  test("the Codex template never names the claude host", () => {
    expect(readFileSync(codexPath, "utf8")).not.toContain(
      "eigo-prompt.ts claude",
    );
  });

  test("the real modify script adds the group once and never doubles the existing hooks", async () => {
    const rendered = join(root, "modify.sh");
    writeFileSync(
      rendered,
      readFileSync(modifyPath, "utf8").replace(
        '{{ includeTemplate "codex-hooks.json.tmpl" . }}',
        readFileSync(codexPath, "utf8"),
      ),
    );
    const apply = async (live: unknown) => {
      const proc = Bun.spawn(["sh", rendered], {
        stdin: new Blob([JSON.stringify(live)]),
        stdout: "pipe",
      });
      return JSON.parse(await new Response(proc.stdout).text());
    };
    const first = await apply({
      hooks: { UserPromptSubmit: [orca, existing] },
    });
    expect(first.hooks.UserPromptSubmit).toEqual([orca, existing, eigo]);
    const second = await apply(first);
    expect(second.hooks.UserPromptSubmit).toEqual([orca, existing, eigo]);
  });
});
