# Recipe 07 — Build a Competitive Intelligence Agent

**Goal:** Track N competitors on a schedule: run searches and extract their pricing/feature pages, detect what changed since the last run (new news, pricing/feature deltas), summarize the deltas, and alert. Includes full design and code.

---

## Architecture

```mermaid
flowchart TD
    A[scheduler] --> B[For each competitor]
    B --> C[/search news + general/]
    B --> D[/extract pricing & feature pages/]
    C --> E[Snapshot: news URLs]
    D --> F[Snapshot: hash of page content]
    E --> G[Diff vs previous snapshot store]
    F --> G
    G --> H{Changes?}
    H -- yes --> I[Summarize deltas LLM optional]
    I --> J[Alert: Slack / email]
    H --> K[Save new snapshot]
```

The core idea is **snapshot + diff**: each run captures a snapshot per competitor (fresh news URLs + content hashes of watched pages). We compare against the stored snapshot from the previous run and report only the deltas.

---

## Prerequisites

```bash
export TAVILY_API_KEY="tvly-..."
export SLACK_WEBHOOK_URL="https://hooks.slack.com/services/..."   # optional
# Optional LLM summary of deltas:
export ANTHROPIC_API_KEY="sk-ant-..."

pip install tavily-python requests
# optional: pip install anthropic
```

---

## Configuration

```python
# config.py
COMPETITORS = [
    {
        "name": "Acme AI",
        "domain": "acme.example",
        "watch_pages": [
            "https://acme.example/pricing",
            "https://acme.example/features",
        ],
    },
    {
        "name": "Globex",
        "domain": "globex.example",
        "watch_pages": [
            "https://globex.example/pricing",
        ],
    },
]
```

---

## Full agent

```python
# ci_agent.py
from __future__ import annotations

import os
import json
import hashlib
from datetime import datetime, timezone
from pathlib import Path

import requests
from tavily import TavilyClient

from config import COMPETITORS

STATE_PATH = Path("ci_state.json")
MIN_SCORE = 0.4


def tavily_client() -> TavilyClient:
    key = os.environ.get("TAVILY_API_KEY")
    if not key:
        raise RuntimeError("TAVILY_API_KEY is not set.")
    return TavilyClient(api_key=key)


# --- State ---------------------------------------------------------------- #
def load_state() -> dict:
    if STATE_PATH.exists():
        try:
            return json.loads(STATE_PATH.read_text(encoding="utf-8"))
        except Exception:
            return {}
    return {}


def save_state(state: dict) -> None:
    STATE_PATH.write_text(json.dumps(state, indent=2), encoding="utf-8")


# --- Snapshot building ---------------------------------------------------- #
def fetch_news(client: TavilyClient, name: str) -> list[dict]:
    try:
        resp = client.search(
            query=f"{name} announcement OR launch OR pricing OR update",
            topic="news",
            time_range="week",
            search_depth="basic",
            max_results=10,
            include_answer=False,
        )
    except Exception as exc:
        print(f"[warn] news search failed for {name}: {exc}")
        return []
    return [
        {"title": r.get("title"), "url": r.get("url")}
        for r in resp.get("results", [])
        if r.get("score", 0.0) >= MIN_SCORE and r.get("url")
    ]


def fetch_page_hashes(client: TavilyClient, pages: list[str]) -> dict[str, dict]:
    """Extract watched pages; return {url: {hash, content}}."""
    if not pages:
        return {}
    try:
        resp = client.extract(urls=pages, extract_depth="advanced")
    except Exception as exc:
        print(f"[warn] extract failed: {exc}")
        return {}
    out: dict[str, dict] = {}
    for r in resp.get("results", []):
        content = (r.get("raw_content") or "").strip()
        # Normalize whitespace so trivial reflows don't trigger false positives.
        norm = " ".join(content.split())
        digest = hashlib.sha256(norm.encode("utf-8")).hexdigest()
        out[r.get("url")] = {"hash": digest, "content": content}
    for f in resp.get("failed_results", []):
        print(f"[warn] could not extract watched page: {f}")
    return out


def build_snapshot(client: TavilyClient, comp: dict) -> dict:
    news = fetch_news(client, comp["name"])
    pages = fetch_page_hashes(client, comp.get("watch_pages", []))
    return {
        "ts": datetime.now(timezone.utc).isoformat(),
        "news_urls": {n["url"]: n["title"] for n in news},
        "pages": {url: data["hash"] for url, data in pages.items()},
        # keep content only transiently for diffing this run
        "_page_content": {url: data["content"] for url, data in pages.items()},
    }


# --- Diff ----------------------------------------------------------------- #
def diff_competitor(name: str, prev: dict | None, curr: dict) -> dict:
    prev = prev or {"news_urls": {}, "pages": {}}

    new_news = [
        {"title": title, "url": url}
        for url, title in curr["news_urls"].items()
        if url not in prev.get("news_urls", {})
    ]

    changed_pages = []
    for url, h in curr["pages"].items():
        old = prev.get("pages", {}).get(url)
        if old is None:
            changed_pages.append({"url": url, "type": "new"})
        elif old != h:
            changed_pages.append({"url": url, "type": "changed"})

    return {"competitor": name, "new_news": new_news, "changed_pages": changed_pages}


def has_changes(d: dict) -> bool:
    return bool(d["new_news"] or d["changed_pages"])


# --- Optional LLM delta summary ------------------------------------------- #
def summarize_delta(name: str, curr_content: dict[str, str], changed_pages: list[dict]) -> str:
    if not os.environ.get("ANTHROPIC_API_KEY") or not changed_pages:
        return ""
    try:
        import anthropic
    except ImportError:
        return ""
    pages = "\n\n".join(
        f"PAGE {p['url']} ({p['type']}):\n{(curr_content.get(p['url']) or '')[:3000]}"
        for p in changed_pages
    )
    prompt = (
        f"These pages for competitor '{name}' just changed or appeared. In 3-5 bullets, "
        f"summarize what is notable (pricing, plans, features). Be concise.\n\n{pages}"
    )
    try:
        client = anthropic.Anthropic()
        msg = client.messages.create(
            model="claude-sonnet-4-5",
            max_tokens=512,
            messages=[{"role": "user", "content": prompt}],
        )
        return "".join(b.text for b in msg.content if b.type == "text")
    except Exception as exc:
        print(f"[warn] delta summary failed: {exc}")
        return ""


# --- Alerting ------------------------------------------------------------- #
def format_alert(diffs: list[dict], summaries: dict[str, str]) -> str:
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    lines = [f"*Competitive Intelligence — {ts}*", ""]
    for d in diffs:
        if not has_changes(d):
            continue
        lines.append(f"*{d['competitor']}*")
        for p in d["changed_pages"]:
            lines.append(f"  • Page {p['type']}: {p['url']}")
        for n in d["new_news"]:
            lines.append(f"  • News: <{n['url']}|{n['title']}>")
        if summaries.get(d["competitor"]):
            lines.append(f"  _Summary:_ {summaries[d['competitor']]}")
        lines.append("")
    return "\n".join(lines)


def send_slack(text: str) -> None:
    url = os.environ.get("SLACK_WEBHOOK_URL")
    if not url:
        print("[info] SLACK_WEBHOOK_URL not set; printing only.")
        return
    requests.post(url, json={"text": text}, timeout=15).raise_for_status()
    print("[info] Alert sent to Slack.")


# --- Main ----------------------------------------------------------------- #
def main() -> None:
    client = tavily_client()
    state = load_state()
    new_state: dict = {}
    diffs: list[dict] = []
    summaries: dict[str, str] = {}

    for comp in COMPETITORS:
        name = comp["name"]
        print(f"Snapshotting {name}...")
        snap = build_snapshot(client, comp)
        d = diff_competitor(name, state.get(name), snap)
        diffs.append(d)

        if d["changed_pages"]:
            summaries[name] = summarize_delta(
                name, snap.get("_page_content", {}), d["changed_pages"]
            )

        # Persist snapshot WITHOUT transient content.
        snap.pop("_page_content", None)
        new_state[name] = snap

    changed = [d for d in diffs if has_changes(d)]
    if changed:
        alert = format_alert(diffs, summaries)
        print(alert)
        send_slack(alert)
    else:
        print("No competitor changes detected.")

    save_state(new_state)
    print("[info] State saved.")


if __name__ == "__main__":
    main()
```

---

## How to run

```bash
export TAVILY_API_KEY="tvly-..."
python ci_agent.py          # first run = baseline (no alert, just snapshot)
python ci_agent.py          # later runs = report deltas
```

The first run establishes the baseline (everything is "new" only relative to an empty store, so the code treats an empty previous snapshot as the baseline and saves it; subsequent runs report true deltas).

> Tip: to suppress the very first noisy run, run once, discard the alert, and let `ci_state.json` seed the baseline.

---

## Sample alert

```
*Competitive Intelligence — 2026-05-31 09:00 UTC*

*Acme AI*
  • Page changed: https://acme.example/pricing
  • News: <https://example.com/x|Acme launches enterprise tier>
  _Summary:_ • Added a new "Enterprise" plan at $499/mo
            • Removed the free tier's 1,000-call limit
            • Introduced annual billing discount

*Globex*
  • Page changed: https://globex.example/pricing
```

---

## Scheduling

Daily at 08:00 (source env from a file so cron sees the keys):

```bash
0 8 * * * cd /opt/ci-agent && /usr/bin/env bash -c 'set -a; source .env; set +a; /usr/bin/python3 ci_agent.py >> ci.log 2>&1'
```

Use `systemd` timers or a cloud scheduler for retries/observability. Run a competitor's watch list at a cadence that matches how often those pages actually change (pricing weekly is usually enough).

---

## Extension ideas

- **Diff granularity:** store and `difflib`-compare normalized page text to show *exactly* which lines changed, not just "changed".
- **Crawl discovery:** use `/map` (Recipe 06) to auto-discover pricing/feature URLs instead of hardcoding `watch_pages`.
- **Severity scoring:** flag pricing-page changes as high priority.
- **Per-competitor channels:** route alerts to different Slack channels.
- **History dashboard:** append snapshots to a time-series store and chart change frequency.

---

## Cost notes

- Cost per run = `N` news searches + `sum(watch_pages)` extracts (+ optional 1 LLM call per changed competitor).
- Watched pages use `extract_depth="advanced"` for fidelity (changes matter); switch to `basic` to save credits if pages are simple.
- The LLM summary runs only when a page actually changed — cheap most days.
- Track `GET /usage`.

---

## Pitfalls

- **False positives from dynamic content.** Timestamps, ads, CSRF tokens, or A/B variants change every fetch. We normalize whitespace; for noisy pages, strip volatile sections before hashing or diff on a CSS-selected region.
- **First-run noise.** The baseline run can be loud. Seed `ci_state.json` first (see tip above).
- **Persisting transient content.** `_page_content` is dropped before saving so `ci_state.json` stays small — keep that.
- **Cron environment.** Source keys from `.env`; cron won't inherit your shell.
- **Page extraction failures.** A failed extract yields no hash, which could look like a removed page. We log failures; treat missing extracts as "unknown", not "changed".
- **Hashing un-normalized content** makes everything look changed. Always normalize (whitespace, optionally lowercase) before hashing.
