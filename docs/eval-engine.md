# The eval-standup engine

> **Repo-side specification.** The canonical implementation is an n8n workflow that runs on the house VM. It has never been committed to this repository, so nothing here is generated from the workflow file — it is written from the workflow's own operating contract, as handed over on 30 November 2026. When the workflow JSON is committed, this document should be reconciled against it, node by node. Until then, treat this as the description of record and the VM as the source of truth.

Audience: an engineer joining the program cold, who needs to know what the standup is, where its state lives, and how to read or change it without breaking it.

## What it is

A scheduled n8n workflow that produces the daily engineering standup for the ARCH7E3F eval program and keeps a small JSON state file describing that program. It is a reporting and bookkeeping engine, not an executor: it does not run tickets, dispatch agents, or touch the product codebase.

It posts to `#seedgym` as the `[eval] Engineering Standup (n8n + Kimi)` message.

## State

The state file is `standup-state.json`, in the n8n files directory on the VM. It is the thing the standup is generated *from*; the posted message is a rendering of it.

```json
{
  "project": "ARCH7E3F eval",
  "phase": "production-transition",
  "tasks": [
    { "id": "", "title": "", "status": "", "assignee": "", "qa": "" }
  ],
  "blockers": ["string"],
  "last_updated": "YYYY-MM-DD HH:MM"
}
```

| Field | Meaning |
| --- | --- |
| `project` | Program name, rendered verbatim in the post. |
| `phase` | Current phase label, e.g. `production-transition`. |
| `tasks[]` | The work items. `id` is the stable handle used in the post and in conversation; `title` is the human line; `assignee` names the seat or agent; `status` and `qa` are enums. |
| `blockers[]` | Free-text strings, rendered as list items. |
| `last_updated` | Local time, `YYYY-MM-DD HH:MM`, **Asia/Shanghai**. |

`tasks[].status` is one of:

`done` · `stable` · `live` · `in_progress` · `waiting` · `blocked`

`tasks[].qa` is one of `passed` · `pending` · `blocked`, and is **derived from `status` when it is absent** — a task written without `qa` still renders with one.

## Normalization

After every run, the node `Make Structured State` rewrites the state file. Its rule is **merge-only**:

- it never deletes keys that a person maintains by hand;
- it migrates legacy shapes forward — `workstreams[]` → `tasks[]`, and `risks[]` → `blockers[]`.

The practical consequence: adding a hand-maintained key to the file is safe, and an old file keeps working instead of being reset. It also means the file is not a pure function of the workflow — a key you add stays.

## The two update paths

**(a) Scheduled run — daily at 12:37 Asia/Shanghai.**

1. `Schedule Trigger` fires.
2. `Build Context` reads the state JSON and builds the coordinator prompt (model: Kimi K2.7).
3. The standup text is posted to `#seedgym`.
4. The state file is normalized and written back, with a marker.

The marker's purpose is not specified in the handover; it is written with the state file on each run.

**(b) On-demand webhook — external state updates.**

An `On Demand Webhook` accepts state updates from outside the workflow. It is the path used to push a state change without waiting for the daily run. The webhook's authentication and request shape are **not** documented in this handover and must be read from the VM before anyone builds against it.

## The daily post

Rendered by the node `Post to seedgym`:

```
[eval] Engineering Standup (n8n + Kimi)
Project: <project>
Phase: <phase>
State updated: <last_updated>
Tasks:
- <id>: <status> (QA: <qa>) — <assignee>
Blockers:
- <blocker>
```

- Up to **12** task lines are rendered.
- Up to **5** blockers are rendered; the heading and list style follow the node's template, so an empty blocker list is omitted rather than shown empty.
- Everything is rendered raw from the state file — the post is a view, so a wrong post almost always means a wrong state file, not a wrong workflow.

## Sister agents in the eval instance

The eval instance runs alongside four specialist agents, named here because the standup's `assignee` values refer to them:

- Code Reviewer
- SRE
- Incident Response Commander
- DevOps Automator

## What this document is not

- **Not generated from the workflow.** The workflow JSON is not in this repository, so node IDs, connection shapes, credential bindings and retry behaviour are not verified here.
- **Not a runbook for the VM.** Nothing in this repository can read, restart, or reconfigure the workflow.
- **Not the full prompt.** `Build Context` assembles a coordinator prompt; the prompt text itself lives with the workflow, not here.

## Changing it safely

1. Read the state file before editing the workflow; it is the contract between the two.
2. Keep `tasks[].id` stable — conversation refers to tasks by id, and ids that churn break the history.
3. Respect the merge-only rule: add keys, never re-shape arrays that the normalizer migrates.
4. A change to the post template belongs in `Post to seedgym`, and the limits (12 tasks, 5 blockers) are part of the contract as written above.
5. After any change, run once and re-read the state file — the normalizer's write-back is the part most likely to surprise.

## History

- 30 Nov 2026 — document created from the engine's operating contract; the workflow file remains uncommitted, and committing it is a separate decision.
