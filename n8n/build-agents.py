#!/usr/bin/env python3
"""Собирает пять n8n-workflow сестёр из одной схемы.

ЧЕГО ЭТОТ ФАЙЛ НЕ ДЕЛАЕТ: он не копирует шаблон Coordinator
(«Eval - Engineering Standup», id nN9L8XD1u7uAosvk, 15 нод) побайтно — шаблона
нет в репозитории (docs/n8n 404, code-search по id даёт 0). Поэтому ноды
построены по документированному контракту docs/eval-engine.md и помечены
`_authored: true`. Сверка с шаблоном — задача house, после экспорта.

Usage: python3 n8n/build-agents.py [--dir n8n/agents] [--repo-safe]
"""
import json
import os

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "agents")
MODEL = "kimi-k2.7"
CHANNEL = "C0CGMPEB1TJ"
# Для публичного репозитория канал подставляется из окружения: id канала —
# внутренняя деталь, а репозиторий berta-arch7e3f публичный.
CHANNEL_ENV = "={{$env.SLACK_SEEDGYM_CHANNEL}}"

AGENTS = [
    {
        "file": "sre.json",
        "card": "N8N-SISTER-SRE-001",
        "name": "Eval - SRE (Health and Guardrails on Kimi)",
        "cron": "5 8 * * *",
        "persona": "SRE: measures before he speaks, reports numbers with rc, never says 'probably running'",
        "task": (
            "Read STRUCTURED STATE + STATE JSON. Report disk (used/total, %), memory (used/available), "
            "swap, journal size, sessions.json size, OOM count. Every number must be a field from state "
            "or marked UNKNOWN with the reason. Name any guardrail whose negative test has not been run."
        ),
        "sections": "1) 'SRE: <date> | phase: <phase>' 2) 'Numbers:' one line per metric with unit "
                    "3) 'Guardrails:' each with run/not-run 4) 'Action:' one item or 'none'",
    },
    {
        "file": "incident-commander.json",
        "card": "N8N-SISTER-IC-001",
        "name": "Eval - Incident Commander (Open Incidents on Kimi)",
        "cron": "10 8 * * *",
        "persona": "Incident Commander: owns the timeline, separates symptom from cause, never closes an incident without a receipt",
        "task": (
            "Read STRUCTURED STATE. List open incidents with: first seen ts, last evidence ts, owner, "
            "current state (open/mitigated/closed), and the one thing that would close it. "
            "If an incident has no evidence ts, mark it 'evidence missing' — do not infer progress."
        ),
        "sections": "1) 'IC: <date> | open: <n>' 2) per incident one line: id, age, owner, state "
                    "3) 'Close condition:' one line per incident 4) 'Blocked on:' or 'none'",
    },
    {
        "file": "code-reviewer.json",
        "card": "N8N-SISTER-CR-001",
        "name": "Eval - Code Reviewer (PR Verdicts on Kimi)",
        "cron": "20 8 * * *",
        "persona": "Code Reviewer: judges the diff, not the description; a verdict without a file and a line is not a verdict",
        "task": (
            "Read STRUCTURED STATE for open PRs. For each: state, checks, changed files, and the riskiest "
            "hunk with file+line. Verdict per PR: approve / request-changes / needs-run, and the evidence "
            "line it rests on. If a PR has no diff available, say 'diff unavailable' — never guess."
        ),
        "sections": "1) 'CR: <date> | PRs: <n>' 2) per PR: number, verdict, file:line, why "
                    "3) 'Blocking:' list or 'none'",
    },
    {
        "file": "devops-automator.json",
        "card": "N8N-SISTER-DA-001",
        "name": "Eval - DevOps Automator (Repeat Work on Kimi)",
        "cron": "25 8 * * *",
        "persona": "DevOps Automator: hunts repeated manual steps, proposes the script, never automates an unproven step",
        "task": (
            "Read STRUCTURED STATE. Find steps performed manually more than once in the window. "
            "For each: how many times, where recorded, the exact command that would replace it, and the "
            "negative test that must pass first. If nothing repeats, say 'no repeats' — do not pad."
        ),
        "sections": "1) 'DA: <date> | repeats: <n>' 2) per step: count, source, proposed command "
                    "3) 'Negative test:' one line each 4) 'Recommendation:' one item or 'none'",
    },
    {
        "file": "research-analyst.json",
        "card": "N8N-SISTER-RA-001",
        "name": "Eval - Research Analyst (Daily Brief on Kimi)",
        "cron": "15 8 * * *",
        "persona": "Research Analyst: skeptical, source-first, separates FACT / INFERENCE / UNKNOWN, never pads a brief to look busy",
        "task": (
            "Read STRUCTURED STATE + STATE JSON (same file as Coordinator). Produce a morning brief of at "
            "most 220 words in EN: 1) 'Brief: <date> | program state: <phase/state>'; 2) 'Changed since "
            "yesterday:' up to 5 bullets, only deltas present in state; 3) 'Open questions:' gaps/blockers "
            "from state, one line each marked FACT or UNKNOWN; 4) exactly ONE recommendation for the owner "
            "or a named agent, grounded in a state entry. Never invent events; if state is stale say "
            "'state stale: <last_updated>'."
        ),
        "sections": "1) header 2) changed 3) open questions 4) one recommendation; cap 220 words, max 3 items in open questions",
    },
]


def node(nid, name, ntype, params, pos):
    return {"id": nid, "name": name, "type": ntype, "typeVersion": 1,
            "position": [pos[0], pos[1]], "parameters": params}


def build(a, channel=None):
    ch = channel or CHANNEL
    n = a["file"].split(".")[0]
    nodes = [
        node(f"{n}-1", "Schedule", "n8n-nodes-base.scheduleTrigger",
             {"rule": {"interval": [{"field": "cronExpression", "expression": a["cron"]}]}}, [0, 0]),
        node(f"{n}-2", "Read State", "n8n-nodes-base.readBinaryFile",
             {"filePath": "standup-state.json", "options": {}}, [200, 0]),
        node(f"{n}-3", "Parse State", "n8n-nodes-base.code",
             {"jsCode": "return JSON.parse(items[0].json.data || '{}');"}, [400, 0]),
        node(f"{n}-4", "Build Context", "n8n-nodes-base.set",
             {"values": {"string": [
                 {"name": "persona", "value": a["persona"]},
                 {"name": "task", "value": a["task"]},
                 {"name": "sections", "value": a["sections"]}]}}, [600, 0]),
        node(f"{n}-5", "Kimi Request", "n8n-nodes-base.httpRequest",
             {"method": "POST", "url": "https://api.moonshot.cn/v1/chat/completions",
              "authentication": "genericCredentialType", "genericAuthType": "httpHeaderAuth",
              "sendBody": True, "specifyBody": "json",
              "jsonBody": ('={"model":"' + MODEL + '","temperature":1,"max_tokens":1600,'
                           '"messages":[{"role":"system","content":"{{$json.persona}}. '
                           'Never invent. Mark unknown as UNKNOWN."},{'
                           '"role":"user","content":"{{$json.task}}\\n\\nSECTIONS: {{$json.sections}}"}]}')},
             [800, 0]),
        node(f"{n}-6", "Parse Answer", "n8n-nodes-base.code",
             {"jsCode": "const r=items[0].json; const t=r.choices?.[0]?.message?.content||''; "
                        "return [{json:{text:t,usage:r.usage||null,empty:t.trim().length===0}}];"}, [1000, 0]),
        node(f"{n}-7", "Guard Empty", "n8n-nodes-base.if",
             {"conditions": {"boolean": [{"value1": "={{$json.empty}}", "value2": False}]}}, [1200, 0]),
        node(f"{n}-8", "Fail Empty", "n8n-nodes-base.stopAndError",
             {"errorMessage": "model returned empty content — reasoning ate max_tokens or upstream refused"}, [1400, 200]),
        node(f"{n}-9", "Make Structured State", "n8n-nodes-base.code",
             {"jsCode": "// merge-only: never drop a key that exists in the state file\n"
                        "const st=items[0].json.state||{}; const add=items[0].json.delta||{};\n"
                        "return [{json:Object.assign({},st,add,{last_updated:new Date().toISOString()})}];"}, [1400, 0]),
        node(f"{n}-10", "Write State", "n8n-nodes-base.writeBinaryFile",
             {"fileName": "standup-state.json", "options": {}}, [1600, 0]),
        node(f"{n}-11", "Post to seedgym", "n8n-nodes-base.slack",
             {"channel": ch, "text": "={{$json.text}}", "otherOptions": {}}, [1800, 0]),
        node(f"{n}-12", "On Demand Webhook", "n8n-nodes-base.webhook",
             {"path": f"eval-{n}", "httpMethod": "POST", "responseMode": "onReceived"}, [0, 300]),
        node(f"{n}-13", "Error Trigger", "n8n-nodes-base.errorTrigger", {}, [0, 600]),
        node(f"{n}-14", "Error Alert", "n8n-nodes-base.slack",
             {"channel": ch,
              "text": ("=[eval] N8N FAILED — " + a["card"] + " | node: {{$json.execution?.lastNodeExecuted}} "
                       "| error: {{$json.execution?.error?.message}} | execution: {{$json.execution?.id}}"),
              "otherOptions": {}}, [200, 600]),
        node(f"{n}-15", "Sticky Contract", "n8n-nodes-base.stickyNote",
             {"content": ("Authored by Luban from docs/eval-engine.md, NOT an export of template "
                          "nN9L8XD1u7uAosvk. Reconcile after the template export. Card: " + a["card"]),
              "width": 420, "height": 160}, [400, 600]),
    ]
    conn = {
        "Schedule": {"main": [[{"node": "Read State", "type": "main", "index": 0}]]},
        "Read State": {"main": [[{"node": "Parse State", "type": "main", "index": 0}]]},
        "Parse State": {"main": [[{"node": "Build Context", "type": "main", "index": 0}]]},
        "Build Context": {"main": [[{"node": "Kimi Request", "type": "main", "index": 0}]]},
        "Kimi Request": {"main": [[{"node": "Parse Answer", "type": "main", "index": 0}]]},
        "Parse Answer": {"main": [[{"node": "Guard Empty", "type": "main", "index": 0}]]},
        "Guard Empty": {"main": [[{"node": "Make Structured State", "type": "main", "index": 0}],
                                 [{"node": "Fail Empty", "type": "main", "index": 0}]]},
        "Make Structured State": {"main": [[{"node": "Write State", "type": "main", "index": 0}]]},
        "Write State": {"main": [[{"node": "Post to seedgym", "type": "main", "index": 0}]]},
        "On Demand Webhook": {"main": [[{"node": "Make Structured State", "type": "main", "index": 0}]]},
        "Error Trigger": {"main": [[{"node": "Error Alert", "type": "main", "index": 0}]]},
    }
    return {
        "name": a["name"], "_card": a["card"], "_authored": True,
        "_template": "nN9L8XD1u7uAosvk (not exported; reconcile node-by-node)",
        "nodes": nodes, "connections": conn,
        "settings": {"executionOrder": "v1", "errorWorkflow": "ON_ERROR_SEE_ERROR_TRIGGER"},
        "active": False, "pinData": {}, "tags": [{"name": "eval"}, {"name": "sister"}],
    }


def main():
    import argparse
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", default=OUT)
    ap.add_argument("--repo-safe", action="store_true", help="канал из окружения, без внутреннего id")
    args = ap.parse_args()
    out = args.dir
    os.makedirs(out, exist_ok=True)
    for a in AGENTS:
        wf = build(a, CHANNEL_ENV if args.repo_safe else None)
        p = os.path.join(out, a["file"])
        with open(p, "w", encoding="utf-8") as f:
            json.dump(wf, f, ensure_ascii=False, indent=1)
        print(f"{a['file']}: nodes={len(wf['nodes'])} cron={a['cron']} card={a['card']}")


if __name__ == "__main__":
    main()
