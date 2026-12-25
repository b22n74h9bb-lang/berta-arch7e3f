#!/usr/bin/env python3
"""Проверяет пять workflow-файлов сестёр. rc=0 — все годны к импорту по форме.

Форма, не поведение: поведение даёт только прогон в house.
 1) валидный JSON; 2) ровно 15 нод, id уникальны; 3) scheduleTrigger с нужным cron;
 4) errorTrigger + Slack «Error Alert» с текстом FAILED; 5) стоп-нода на пустой
 ответ модели; 6) пост в канал seedgym; 7) нет плейнтекст-секретов;
 8) стоит `_authored: true`, если шаблон не экспортирован.

Usage: python3 n8n/validate-agents.py [--dir n8n/agents]
Коды: 0 ок, 1 находки, 3 папки нет.
"""
import argparse
import json
import os
import re
import sys

EXPECTED = {
    "sre.json": "5 8 * * *",
    "incident-commander.json": "10 8 * * *",
    "code-reviewer.json": "20 8 * * *",
    "devops-automator.json": "25 8 * * *",
    "research-analyst.json": "15 8 * * *",
}
SECRETS = re.compile(r"(xoxb-|xapp-|xoxc-|ghp_|github_pat_|sk-[A-Za-z0-9]{16,})")


def check(path, cron):
    p = []
    try:
        wf = json.load(open(path, encoding="utf-8"))
    except Exception as e:  # noqa: BLE001
        return [f"не JSON: {e!r}"], None
    nodes = wf.get("nodes") or []
    if len(nodes) != 15:
        p.append(f"нод {len(nodes)}, нужно 15")
    ids = [n.get("id") for n in nodes]
    if len(set(ids)) != len(ids):
        p.append("id нод не уникальны")
    types = [n.get("type") for n in nodes]
    if "n8n-nodes-base.scheduleTrigger" not in types:
        p.append("нет scheduleTrigger")
    else:
        sch = next(n for n in nodes if n["type"] == "n8n-nodes-base.scheduleTrigger")
        expr = (sch.get("parameters", {}).get("rule", {})
                .get("interval", [{}])[0].get("expression"))
        if expr != cron:
            p.append(f"cron {expr!r}, ожидался {cron!r}")
    if "n8n-nodes-base.errorTrigger" not in types:
        p.append("нет errorTrigger")
    alert = [n for n in nodes if n.get("name") == "Error Alert"]
    if not alert or "FAILED" not in json.dumps(alert[0], ensure_ascii=False):
        p.append("нет Error Alert с текстом FAILED")
    if "n8n-nodes-base.stopAndError" not in types:
        p.append("нет стоп-ноды на пустой ответ модели")
    chans = [n.get("parameters", {}).get("channel") or "" for n in nodes]
    if not any(c == "C0CGMPEB1TJ" or "SLACK_SEEDGYM_CHANNEL" in c for c in chans):
        p.append("нет поста в канал seedgym (ни литералом, ни через $env.SLACK_SEEDGYM_CHANNEL)")
    blob = json.dumps(wf, ensure_ascii=False)
    if SECRETS.search(blob):
        p.append("в файле похоже на плейнтекст-секрет")
    if not wf.get("_authored"):
        p.append("нет пометки _authored: true (шаблон не экспортирован)")
    return p, wf


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "agents"))
    a = ap.parse_args()
    if not os.path.isdir(a.dir):
        print(json.dumps({"rc": 3, "error": "нет папки", "dir": a.dir}, ensure_ascii=False))
        return 3
    bad = {}
    ok = 0
    for fname, cron in EXPECTED.items():
        path = os.path.join(a.dir, fname)
        if not os.path.exists(path):
            bad[fname] = ["файла нет"]
            continue
        problems, _ = check(path, cron)
        if problems:
            bad[fname] = problems
        else:
            ok += 1
    out = {"rc": 0 if not bad else 1, "ok": ok, "total": len(EXPECTED), "problems": bad}
    print(json.dumps(out, ensure_ascii=False))
    return out["rc"]


if __name__ == "__main__":
    sys.exit(main())
