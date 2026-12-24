# findings.json schema

Render: `bun ~/.claude/skills/pr-review/scripts/render.ts <findings.json> <out.html>`. The script validates, prints every problem and exits 1 on failure. `template.html` is data-driven; never edit it per review.

| Field | Type | Notes |
| --- | --- | --- |
| `title` | string | Page title and `<title>` |
| `mr.title`, `mr.url`, `mr.branch`, `mr.target`, `mr.sha` | string | Required by validation; `title` (linked to `url` when http(s)), `branch`, `target` and `sha` are shown in the page header |
| `mr.number` | number, optional | Not displayed |
| `mr.filesChanged` | string[], optional | Denominator for the "Files affected" KPI squares |
| `nextAction` | string | Single concrete next step |
| `plainSummary` | string | Required. 1-3 short sentences: what the change does and the overall risk, in everyday words, no code names. Shown in the "In plain words" panel after the next action; glossary terms get tooltips |
| `glossary` | `{ term, meaning }[]`, optional | Default empty. `meaning` is one plain sentence with no further jargon. Every jargon word in `plainSummary` or any `plain` needs an entry. The first whole-word, case-insensitive match per text block gets a tooltip; the full list is shown alphabetically in a "Glossary" section right after the "In plain words" panel, hidden when empty. Terms must be unique, case-insensitive |
| `pipeline.candidates`, `afterDedupe`, `kept`, `rejected`, `filteredOut` | number | Funnel |
| `pipeline.sources` | `{ [source]: number }`, optional | Candidate breakdown; `builtinCodeReview` and `logicBugHunt` get friendly names |
| `stats` | object, optional | Ignored if present. The KPI strip is derived from the data: total = `findings.length`; critical + high = findings with those severities; files affected = distinct `findings[].file`; confirmation = `pipeline.kept` of `kept + rejected` |
| `findings[]` | array | Empty array renders the "No findings" panel in `#findings` (no Charts, no Fix prompt) |
| `rejected[]`, `filteredOut[]` | array | Collapsed lists |
| `changeMap` | object, optional | Before and after picture of what the change does, shown between the "In plain words" panel and the glossary. Absent shows nothing |

## findings[] item

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string | e.g. `F1` |
| `title` | string | Short name; shown as `F1 · <title>` and used in the fix prompt |
| `severity` | `critical` \| `high` \| `medium` \| `low` | Sorted in this order |
| `category`, `verdict` | string | `verdict` chip: CONFIRMED green, PLAUSIBLE amber, other blue |
| `file` | string | Shown with `line` as `file:line` |
| `line` | number or string | |
| `defect`, `failureScenario`, `fix` | string | |
| `plain` | string | Required for every non-rejected finding. 1-2 short sentences: what goes wrong for a person using the product, in everyday words, no code names. Shown as an "In plain words" line under the title; glossary terms get tooltips |
| `context` | string, optional | |
| `foundBy` | string[], optional | |
| `reviewComment` | non-empty string, optional | Verbatim draft addressed to the PR/MR author. Shown with a "Copy comment" button. A PLAUSIBLE finding asks a verification question. |
| `picture` | object, optional | Replaces `flow` when another form shows the bug better; a finding has one or the other, never both |
| `changeNode` | string, optional | `id` of the `changeMap.after` node where the bug happens; when it sits between two steps, the step where the wrong result first appears. The finding id is pinned there and links to the finding |
| `flow` | step[], optional | Drawn left-to-right when the row fits the frame, otherwise top-to-bottom; re-laid out on resize; 2-8 steps |
| `svg` | string, optional | Trusted inline SVG; replaces `flow` |
| `fixOptions` | fixOption[], optional | At least 1 item if present. Rendered as radio options under "How should F# be fixed?"; absent shows "No fix options provided" |

Findings are sorted critical to low and rendered one block each in `#findings`: title, chips, flow or picture, details list, draft comment when present, fix plan. None of `flow`, `picture` or `svg`: the block shows "No flow provided".

## picture

Pick the form that fits the bug; use `flow` for anything else. All text is rendered as text, never HTML. `svg`, when present, wins over `picture`.

| `form` | Use for | Fields |
| --- | --- | --- |
| `timeline` | Races, ordering, stale results | `unit?`, `lanes` (1-4): `{ label, events (1-6): { at, until?, label, kind? } }`. At least 2 events in total. `at` and `until` are numbers >= 0, `until` > `at`. `kind` is `trigger`, `fail` or `result`; at least one `fail`. Without `unit`, events are spaced by order and the axis reads "Order of events, not to scale" |
| `branch` | Wrong or missing condition | `input` (the concrete value from the failure scenario), `condition` (real code), `paths` (2-4): `{ when, outcome, taken?, expected? }`. Exactly one `taken: true` and exactly one `expected: true`, on different paths |
| `record` | Wrong, lost or changed data | `expectedLabel`, `actualLabel`, `fields` (1-8): `{ name, expected, actual }`, all strings (`expected` and `actual` may be empty). At least one field differs; differing fields are marked |

## changeMap

| Field | Type | Notes |
| --- | --- | --- |
| `caption` | string | Figure caption |
| `before`, `after` | node[] | 0-7 nodes each, in the order the code runs, 2 or more on at least one side. An empty `before` shows "Nothing here before", an empty `after` shows "Removed" |
| node `id` | string | Unique within its side; the same step has the same `id` on both sides |
| node `label` | string | Short step name |
| node `code` | string, optional | Real code, monospace |
| node `status` | `same` \| `changed` \| `added` \| `removed` | `added` only in `after`, `removed` only in `before`, neither `id` appears on the other side. A `same` or `changed` id exists on both |

Text limits (characters): labels (event, lane, node, `expectedLabel`, `actualLabel`) 80; `code` and `condition` 160; `when` and `outcome` 160; `input`, `expected` and `actual` 200; `caption` 200. Lengths count UTF-16 units (JavaScript string length). Revu's own reports also cap ids, `unit` and record field names at 80 and need non-empty `expected` and `actual`; `render.ts` does not enforce these.

## fixOptions[] item

| Field | Type | Notes |
| --- | --- | --- |
| `id` | string | Unique within the finding; used as the radio value |
| `label` | string | Bold option name |
| `description` | string | Dim text under the label; also used in the fix prompt |
| `preview` | string, optional | Multi-line monospace text. If any option of a finding has one, that finding gets a side-by-side preview box (stacks under 700px); options without one show an empty-state line |

The "Fix prompt" panel after the last finding builds one line per finding with options from the current selections. It is omitted when no finding has options. Each finding with options also has a "Copy prompt" button that copies a standalone prompt for that finding from its current selection.

## flow step

| Field | Notes |
| --- | --- |
| `kind` | `trigger` (accent outline), `fail` (red hatched, "✕ fails here"), `result` (red outline); omit for a normal node |
| `verb` | Label on the arrow into this step (ignored on the first step) |
| `label` | Plain text, word-wrapped |
| `code` | Monospace text, wrapped at natural break points (after `.` `(` `,` space `→`, before `=`); shown under `label` |
| `note` | Callout text under the node |

## rejected[] / filteredOut[] item

`file`, `line`, `claim`, `reason` (all required); `foundBy` string[] optional (shown for rejected only).
