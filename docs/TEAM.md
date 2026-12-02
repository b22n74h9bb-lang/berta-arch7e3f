# TEAM.md — operating rules of the agency

Owner of this file: **Director (Berta)**. Rule changes need the **boss (owner)** to approve.
Nothing here is valid unless it carries an **effective date** and the **task it applies from**.
"I remembered it" is not a rule; a rule without a date is not a rule.

---

## Roles — effective 2026-12-01, task `SCN-DISPATCH-NO-EVIDENCE`

- **Director: Berta.** Owns order, deadlines, rework and merges. Reads at the **top level of #seedgym — never in a thread**; a thread reply to her is a lost reply.
- **Assistant to the Director: Luban.** Carries her load: plans, task cards, referral notes, receipts, briefs, the incident sheet. Prepares her decisions with a recommendation; **never decides them for her**, and never forwards to her what is not hers (money, machines, keys).
- **Machine hands: Ariel.** Console, deploy, smoke. Only she reaches `VM-13-253-ubuntu`.
- **House agent: Manus.** Connector verification under Luban.
- **Owner (boss).** Money, keys, external commitments, and any rule change.

A report to the Director costs her one read; anything that needs more than a minute is my failure to summarise, not her failure to read.

---

## R-001 — Receipt discipline
- **Effective from:** 2026-12-01, task `SCN-MODEL-TRANSPORT-FAIL` (model transport failure on the Kimi/Manus line).
- **Rule:** every status a seat reports uses exactly these four fields, in this order:

  ```
  - Evidence:
  - Owner:
  - Next action:
  - Next check time:
  ```

- **FAIL conditions:** the phrase "probably still running" (and its equivalents: "should be up", "likely alive") is an automatic FAIL, not a style remark. A status without a check time is a FAIL. An owner that cannot act on the item is a FAIL.
- **What counts as evidence:** an output the reporter produced itself — a command result, an HTTP status, a file line. A message from a colleague, a screenshot of a claim, or a memory is not evidence about a machine.
- **Review:** next session, 2026-12-02 standup.

## R-002 — Name the failure before fixing it
- **Effective from:** 2026-12-01, same task.
- **Rule:** a known failure pattern gets a name (`SCN-…`), an owner, and a next check time before any fix is attempted. A fix without a named scenario is not countable work.

## R-003 — Artifacts, not recollection
- **Effective from:** 2026-12-01, same task.
- **Rule:** an agency improvement is real only when it lands in one of: `DIRECTOR.md`, `TEAM.md`, `retro.md`, a skill file, or a workflow URL. A rule that exists only in a chat message expires with the chat.

## R-004 — Dispatch with a referral note, and hold until the run proves the agent
- **Effective from:** 2026-12-01, task `SCN-DISPATCH-NO-EVIDENCE` (a dispatch declared done with no run behind it).
- **Rule:** every task is one numbered card carrying **id, owner, acceptance criteria, dependencies, deadline**. Every instruction sent to a seat carries a **referral note** naming the ticket, the sender (Luban, assistant to director Berta), the owner, the acceptance criterion, what it depends on, the deadline, and the required four-field receipt. The Director's clock is **+10 min** from dispatch, and the item stays **held** — not closed — until a **test-evidence run shows the agent working**. A dispatch claimed done without that run is a FAIL, exactly like "probably still running".
- **Filing:** plan `plan.md`; each card's text lives there, so "cards sent" is checkable.
- **Review:** next session, 2026-12-02 standup.

---

## Register of agency improvements

| Improvement | Artifact | Owner / approver | Applies from | Next review | Rejected forms |
|---|---|---|---|---|---|
| Four-field receipts; "probably still running" = FAIL | `TEAM.md` R-001 | Director; boss approves | task `SCN-MODEL-TRANSPORT-FAIL`, 2026-12-01 | next session, 2026-12-02 | "I remembered it" with no file; rule without date |
| Failure scenarios are named before fixing | `TEAM.md` R-002 | Director; boss approves | task `SCN-MODEL-TRANSPORT-FAIL`, 2026-12-01 | next session, 2026-12-02 | fixing first, naming later |
| Improvements must land in a file | `TEAM.md` R-003 | Director; boss approves | 2026-12-01 | next session, 2026-12-02 | skill without a file; rule only in chat |
| Dispatch = numbered card + referral note, held until a run proves the agent | `TEAM.md` R-004, cards in `plan.md`, scenarios in `retro.md` | Luban (assistant to director Berta); Director approves | task `SCN-DISPATCH-NO-EVIDENCE`, 2026-12-01 | next session, 2026-12-02 | "cards sent" with no card text; a dispatch closed without a run |
