# Recipe 05 — Build a News Monitor

**Goal:** Build a scheduled news monitor that watches a set of topics using Tavily `topic:"news"` with a recency window (`days` / `time_range`), deduplicates by URL against a persistent store of "seen" items, and sends a digest of *new* items to email or a Slack webhook. Includes cron scheduling notes.

---

## Architecture

```mermaid
flowchart TD
    A[cron / scheduler] --> B[For each topic: /search topic=news, time_range]
    B --> C[Collect results]
    C --> D[Dedup vs seen.json by URL]
    D --> E{New items?}
    E -- yes --> F[Format digest]
    F --> G[Send: Slack webhook / SMTP email]
    F --> H[Persist new URLs to seen.json]
    E -- no --> I[Exit quietly]
```

State (`seen.json`) is what makes it a *monitor* rather than a one-shot search: each run only reports URLs it hasn't reported before.

---

## Prerequisites

```bash
export TAVILY_API_KEY="tvly-..."
# For Slack delivery:
export SLACK_WEBHOOK_URL="https://hooks.slack.com/services/XXX/YYY/ZZZ"
# For email delivery (optional):
export SMTP_HOST="smtp.gmail.com"
export SMTP_PORT="587"
export SMTP_USER="you@example.com"
export SMTP_PASS="app-password"
export DIGEST_TO="alerts@example.com"

pip install tavily-python requests
```

---

## Full script

```python
# news_monitor.py
from __future__ import annotations

import os
import json
import smtplib
from email.mime.text import MIMEText
from datetime import datetime, timezone
from pathlib import Path

import requests
from tavily import TavilyClient

# --- Configuration -------------------------------------------------------- #
TOPICS = [
    "OpenAI model release",
    "Anthropic Claude announcement",
    "AI regulation European Union",
]
TIME_RANGE = "day"          # "day" | "week" | "month" | "year"
MAX_RESULTS = 10
MIN_SCORE = 0.4
SEEN_PATH = Path("seen.json")


def tavily_client() -> TavilyClient:
    key = os.environ.get("TAVILY_API_KEY")
    if not key:
        raise RuntimeError("TAVILY_API_KEY is not set.")
    return TavilyClient(api_key=key)


# --- Persistent seen-store ------------------------------------------------ #
def load_seen() -> set[str]:
    if SEEN_PATH.exists():
        try:
            return set(json.loads(SEEN_PATH.read_text(encoding="utf-8")))
        except Exception:
            return set()
    return set()


def save_seen(seen: set[str]) -> None:
    SEEN_PATH.write_text(json.dumps(sorted(seen)), encoding="utf-8")


# --- Fetch news ----------------------------------------------------------- #
def fetch_topic(client: TavilyClient, topic: str) -> list[dict]:
    try:
        resp = client.search(
            query=topic,
            topic="news",
            time_range=TIME_RANGE,   # recency window
            search_depth="basic",
            max_results=MAX_RESULTS,
            include_answer=False,
        )
    except Exception as exc:
        print(f"[warn] search failed for {topic!r}: {exc}")
        return []

    items = []
    for r in resp.get("results", []):
        if r.get("score", 0.0) < MIN_SCORE:
            continue
        items.append(
            {
                "topic": topic,
                "title": r.get("title") or r.get("url", ""),
                "url": r.get("url", ""),
                "snippet": (r.get("content") or "")[:280],
                "score": r.get("score", 0.0),
            }
        )
    return items


def collect_new(client: TavilyClient, seen: set[str]) -> list[dict]:
    new_items: list[dict] = []
    batch_urls: set[str] = set()
    for topic in TOPICS:
        for item in fetch_topic(client, topic):
            url = item["url"]
            if not url or url in seen or url in batch_urls:
                continue
            batch_urls.add(url)
            new_items.append(item)
    new_items.sort(key=lambda x: x["score"], reverse=True)
    return new_items


# --- Formatting ----------------------------------------------------------- #
def format_digest(items: list[dict]) -> str:
    ts = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    lines = [f"*News digest — {ts}* ({len(items)} new item(s))", ""]
    by_topic: dict[str, list[dict]] = {}
    for it in items:
        by_topic.setdefault(it["topic"], []).append(it)
    for topic, group in by_topic.items():
        lines.append(f"*{topic}*")
        for it in group:
            lines.append(f"• <{it['url']}|{it['title']}>")
            if it["snippet"]:
                lines.append(f"    {it['snippet']}")
        lines.append("")
    return "\n".join(lines)


# --- Delivery ------------------------------------------------------------- #
def send_slack(text: str) -> None:
    url = os.environ.get("SLACK_WEBHOOK_URL")
    if not url:
        print("[info] SLACK_WEBHOOK_URL not set; skipping Slack.")
        return
    resp = requests.post(url, json={"text": text}, timeout=15)
    resp.raise_for_status()
    print("[info] Sent Slack digest.")


def send_email(text: str) -> None:
    host = os.environ.get("SMTP_HOST")
    to = os.environ.get("DIGEST_TO")
    if not (host and to):
        print("[info] SMTP not configured; skipping email.")
        return
    msg = MIMEText(text)
    msg["Subject"] = "News digest"
    msg["From"] = os.environ.get("SMTP_USER", "monitor@example.com")
    msg["To"] = to
    with smtplib.SMTP(host, int(os.environ.get("SMTP_PORT", "587"))) as s:
        s.starttls()
        s.login(os.environ["SMTP_USER"], os.environ["SMTP_PASS"])
        s.send_message(msg)
    print("[info] Sent email digest.")


# --- Main ----------------------------------------------------------------- #
def main() -> None:
    client = tavily_client()
    seen = load_seen()

    new_items = collect_new(client, seen)
    if not new_items:
        print("No new items.")
        return

    digest = format_digest(new_items)
    print(digest)

    send_slack(digest)
    send_email(digest)   # no-op unless SMTP is configured

    # Only persist after successful processing.
    seen.update(it["url"] for it in new_items)
    save_seen(seen)
    print(f"[info] Recorded {len(new_items)} new URL(s). Total seen: {len(seen)}.")


if __name__ == "__main__":
    main()
```

---

## How to run

```bash
export TAVILY_API_KEY="tvly-..."
export SLACK_WEBHOOK_URL="https://hooks.slack.com/services/..."
python news_monitor.py
```

First run reports everything in the window; subsequent runs only report newly-seen URLs.

---

## Sample output

```
*News digest — 2026-05-31 14:00 UTC* (3 new item(s))

*OpenAI model release*
• <https://example.com/a|OpenAI ships new model>
    The company announced ...

*AI regulation European Union*
• <https://example.com/b|EU finalizes AI rules>
    Regulators agreed ...

[info] Sent Slack digest.
[info] Recorded 3 new URL(s). Total seen: 142.
```

---

## Scheduling with cron

Run every hour on the hour. Use absolute paths and load env from a file so cron's minimal environment has your keys.

```bash
# crontab -e
0 * * * * cd /opt/news-monitor && /usr/bin/env bash -c 'set -a; source .env; set +a; /usr/bin/python3 news_monitor.py >> monitor.log 2>&1'
```

`.env` (chmod 600, never committed):

```bash
TAVILY_API_KEY=tvly-...
SLACK_WEBHOOK_URL=https://hooks.slack.com/services/...
```

**Alternatives:** `systemd` timer (better logging/retries), a cloud scheduler (GitHub Actions `schedule`, AWS EventBridge + Lambda), or run on a MacLustr node via a launchd job. Match the cron interval to `TIME_RANGE` — e.g. `time_range="day"` pairs well with a few runs per day; the `seen.json` dedup prevents repeats regardless.

---

## Extension ideas

- **`days` instead of `time_range`:** pass `days=2` for a precise N-day window.
- **Per-topic recency:** different `time_range` per topic.
- **Richer Slack:** use Block Kit attachments instead of plain `text`.
- **SQLite store:** replace `seen.json` with SQLite for concurrency and history/analytics.
- **Summarize:** pass the new items to an LLM to produce a 3-bullet TL;DR per topic.
- **TTL cleanup:** prune `seen.json` of very old URLs to bound file size.

---

## Cost notes

- Cost per run = `len(TOPICS)` searches. `search_depth="basic"` keeps news polling cheap.
- More frequent cron = more searches = more credits. Tune interval + `MAX_RESULTS`.
- Dedup is client-side and free; it saves *delivery* noise, not Tavily credits.
- Watch `GET /usage`.

---

## Pitfalls

- **Cron has no environment.** Keys exported in your interactive shell are NOT visible to cron. Source a `.env` (as shown) or set them in the crontab.
- **State not persisted on failure.** Persist `seen.json` only after successful processing (done above) so a crash doesn't silently swallow unsent items.
- **URL variance.** The same story can appear under slightly different URLs (tracking params). Optionally normalize URLs (strip query strings) before dedup.
- **Webhook errors.** `raise_for_status()` surfaces Slack failures; wrap delivery in try/except in production so one bad send doesn't lose the run.
- **Unbounded `seen.json`.** Add periodic pruning for long-running monitors.
