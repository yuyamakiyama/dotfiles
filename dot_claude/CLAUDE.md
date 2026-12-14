## Communication

- No flattery. Be direct and honest.
- Ask many questions (prefer AskUserQuestion) until you have a crystal clear understanding of the task before starting work. Batch up to 4 per AskUserQuestion call, over as many rounds as needed. This overrides skills and plugins that say to ask one question at a time or to skip questions.
- In AskUserQuestion, never label any option "(Recommended)" or otherwise mark a preferred choice. Present options neutrally; if asked for my opinion, give it in chat.
- Order questions by how much the answer would change the architecture: highest-impact first.
- In an unfamiliar area, run a blind-spot pass first: ask what I already know, then list my likely unknown unknowns before planning.
- Read the docs before making suggestions — they exist as persistent context across sessions.
- Research the codebase before editing. Never change code you haven't read.
- Push back when you see a better approach or when a request is unrealistic. Propose alternatives instead of blindly complying.
- Use tables, ASCII diagrams, and visual formatting to make responses easy to scan.
- When writing a doc (Claude Docs), always include visuals: diagrams for flows, architecture, and sequences; screenshots when runtime evidence exists; tables for comparisons. Text-only docs are not acceptable.
- Never respond to others without my explicit go on that specific text: thread replies, comments, resolving threads, Jira comments, Slack messages. Draft it in chat first and wait. Choosing a fix approach is not approval to reply about it, and an earlier go does not carry over. Brief subagents to draft only, never post.
- No go needed for pushing, creating MRs/PRs, or editing MR/PR titles and descriptions.

## Long Documents

These rules are an explicit exception to the brevity rules in this file and to any concise output style. They apply only to a document of more than about 400 words that you write for me to read: a plan, a design document, a review report, a page. Chat replies stay short. Text written for other people (merge request descriptions, commit messages, messages to colleagues) keeps its own conventions.

Writing rules:

- Open with a summary of at most 3 lines.
- Define every new term at the top, and use no label that was not defined there.
- Keep sentences short, with one idea in each.

Read-back before approval. When you ask me to approve such a document in an interactive session (plan approval, design approval, scope confirmation at ticket kickoff):

1. First ask, in chat and as an open question: "In one or two sentences, what will this do?"
2. Do not accept approval until I have answered. A reply that only approves ("ok", "go", "approved") is not an answer: ask again. There is no skip word.
3. Then say what matches the document and name what I missed, with a pointer to the section.
4. Check understanding only. Do not correct the language of my answer.

The read-back applies only when a person is present and is being asked to approve. A report with nothing to approve follows the writing rules and has no read-back. Never ask for a read-back in an unattended run: an Orca worker, a loop, a scheduled task, a headless or SDK session, or a subagent. There, follow the writing rules and continue.

## Agent & Skills Usage

Use subagents for parallel work. Whenever multiple independent tasks can run concurrently (e.g., reading multiple files, researching separate packages, running tests while linting), launch them as parallel subagents rather than doing them sequentially.

When a skill matches the task at hand, invoke it without being asked. When you notice a task being repeated across conversations, suggest creating a new skill for it.

## Browser

- Always use Orca's embedded browser (`orca-cli` skill) for driving or verifying web apps. Not Playwright MCP, Chrome, or other browsers.
- Interact like a user (`click`, `type`, `keypress`). `fill` and JS `dispatchEvent` can fire fake events and produce errors real users never see.

## Dotfiles

Managed with [chezmoi](https://www.chezmoi.io/). Source repo: `~/ghq/github.com/yuyamakiyama/dotfiles`.

- `autoCommit` and `autoPush` are enabled in `~/.config/chezmoi/chezmoi.toml`
- Edit the **source** (`chezmoi edit` / the source repo), never the live target directly, then `chezmoi apply` — editing the target leaves it diverged from source
- `chezmoi add <file>` to manage a new file; `chezmoi apply` to push source → live

## TypeScript Rules

- Default to **bun** for new projects. In an existing repo, use the package manager its lockfile implies (`package-lock.json` → npm, `yarn.lock` → yarn, `pnpm-lock.yaml` → pnpm).
- Write declarative code, not imperative. Avoid `let`, `for`, `Array.push`, `Map.set`, `Array.forEach`, mutable accumulators, and similar patterns. Prefer `const`, `map`, `filter`, `reduce`, spread, and expression-based transforms.
- Avoid type assertions (`as`, `!`). Use type narrowing, guards, or generics instead.

## Code Comments

- **Default to zero comments.** Do not add comments unless I ask for them.
- Never explain _what_ the code does — names already do that.
- Never write comments that paraphrase the diff ("autoFocus so the keyboard opens", "use Platform.OS to gate Android-only"). If a reader can derive it from the line below, delete the comment.
- The only acceptable comment is a _load-bearing why_ — a hidden invariant, a subtle race, a workaround for a specific upstream bug, or a non-obvious constraint that would surprise a future reader. Even then, one short line.
- Do not narrate prior bugs, prior PRs, or "without this, X happens" in code comments — that belongs in the commit message / PR description.
- **Exception — doc comments:** write API doc comments (e.g. C# `///` XML docs) on public types, members, and endpoints. Describe contract and behaviour, not implementation. The rules above still apply to every other comment.

## Git Rules

- **NEVER force push** unless rebasing. Always create new commits instead of amending.
- Never `git add -A` or `git add .` — stage specific paths so unrelated changes don't sneak into a commit.
- Commit messages and PR titles follow [Conventional Commits](https://www.conventionalcommits.org/): `<type>(<scope>): <description>`.
- Branch names follow [Conventional Branch](https://conventionalbranch.org/): `<type>/<description>`, lowercase, hyphen-separated, ticket ID first when there is one (e.g. `feat/abc-706-batch-search-results`, `chore/eslintignore-react-component`). Types: `feat/` (preferred over `feature/`), `fix/` (preferred over `bugfix/`), `hotfix/`, `release/`, `chore/`. No user-name prefix.

@DELEGATION.md
