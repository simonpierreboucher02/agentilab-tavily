# Evaluating Search & Answer Quality

Unit and integration tests prove your code *works*. Evaluation proves Tavily's results are *good enough* for your use case — and catches quality regressions over time (e.g., when you switch `search_depth`, change `max_results`, or Tavily updates its ranking). Eval is a tracked metric, run on a labeled query set on a schedule, not a per-commit gate.

## 1. Build a labeled query set (the "gold set")

Curate 30–100 queries that represent how your users actually search. For each query, record what a good answer looks like. Keep it in version control.

`eval/gold_set.jsonl` (one JSON object per line):

```json
{"id": "q001", "query": "what is retrieval augmented generation", "topic": "general", "relevant_domains": ["arxiv.org", "wikipedia.org", "huggingface.co"], "must_contain": ["retriev", "context", "generat"], "ground_truth_answer": "RAG combines a retriever that fetches external documents with a generative model that conditions its output on those documents.", "freshness_required": false}
{"id": "q002", "query": "latest openai model release", "topic": "news", "relevant_domains": ["openai.com", "techcrunch.com", "theverge.com"], "must_contain": [], "ground_truth_answer": null, "freshness_required": true}
{"id": "q003", "query": "python list comprehension syntax", "topic": "general", "relevant_domains": ["docs.python.org", "stackoverflow.com", "realpython.com"], "must_contain": ["[", "for", "in"], "ground_truth_answer": "A list comprehension has the form [expression for item in iterable if condition].", "freshness_required": false}
```

Field meaning:

| Field | Purpose |
|-------|---------|
| `query` | The search input. |
| `topic` | `general` or `news` — match your real usage. |
| `relevant_domains` | Domains a good result set should include (for relevance scoring). |
| `must_contain` | Substrings a relevant snippet/answer should contain (cheap proxy). |
| `ground_truth_answer` | Reference answer for faithfulness judging (nullable for time-sensitive queries). |
| `freshness_required` | Whether results must be recent (drives the freshness metric). |

## 2. Metrics

| Metric | What it measures | How to compute |
|--------|------------------|----------------|
| **Relevance@k** | Fraction of top-k results that are relevant | For each query, judge top-k results relevant/not (by domain match, `must_contain`, or LLM judge); average. |
| **Citation accuracy** | When an `answer` is returned, do its claims trace to the returned `results`? | LLM-as-judge: does each answer sentence have support in `results[].content`? |
| **Answer faithfulness** | Is the `answer` consistent with the returned sources (no hallucination)? | LLM judge scores answer vs. concatenated source content (0–1). |
| **Freshness** | For `freshness_required` queries, are results recent? | Check result dates/published metadata or judge recency; fraction recent. |
| **Coverage / hit rate** | Fraction of queries that return ≥1 relevant result at all | `1` if any relevant result in top-k, averaged. |

Relevance@k formula:

```
relevance@k = (1/N) * Σ_q ( relevant_in_top_k(q) / k )
```

## 3. A runnable harness (relevance + LLM-as-judge)

`eval/run_eval.py`:

```python
#!/usr/bin/env python3
"""Evaluate Tavily search/answer quality against a labeled gold set."""
import os, json, time, statistics
from urllib.parse import urlparse
import httpx

BASE = "https://api.tavily.com"
KEY = os.environ["TAVILY_API_KEY"]
H = {"Authorization": f"Bearer {KEY}", "Content-Type": "application/json"}
K = 5


def tavily_search(query, topic, depth):
    r = httpx.post(f"{BASE}/search", headers=H, timeout=60.0, json={
        "query": query, "topic": topic, "search_depth": depth,
        "max_results": K, "include_answer": True,
    })
    r.raise_for_status()
    return r.json()


def domain(u):
    return urlparse(u).netloc.lower().removeprefix("www.")


def is_relevant(result, item):
    """Cheap, deterministic relevance proxy: domain or substring match."""
    d = domain(result["url"])
    if any(rd in d for rd in item["relevant_domains"]):
        return True
    text = (result.get("content") or "").lower()
    return bool(item["must_contain"]) and all(s.lower() in text for s in item["must_contain"])


def relevance_at_k(resp, item):
    top = resp["results"][:K]
    if not top:
        return 0.0
    return sum(is_relevant(r, item) for r in top) / len(top)


def load_gold(path):
    with open(path) as f:
        return [json.loads(line) for line in f if line.strip()]


def evaluate(depth):
    gold = load_gold("eval/gold_set.jsonl")
    rels, hits, faiths, latencies = [], [], [], []
    rows = []
    for item in gold:
        resp = tavily_search(item["query"], item["topic"], depth)
        rel = relevance_at_k(resp, item)
        hit = 1.0 if rel > 0 else 0.0
        faith = judge_faithfulness(resp, item) if resp.get("answer") else None
        rels.append(rel); hits.append(hit); latencies.append(resp["response_time"])
        if faith is not None:
            faiths.append(faith)
        rows.append({"id": item["id"], "relevance@k": rel, "hit": hit,
                     "faithfulness": faith, "latency": resp["response_time"]})
        time.sleep(0.2)  # be polite / avoid 429
    return {
        "depth": depth,
        "relevance@k": statistics.mean(rels),
        "coverage": statistics.mean(hits),
        "faithfulness": statistics.mean(faiths) if faiths else None,
        "latency_p50": statistics.median(latencies),
        "rows": rows,
    }
```

## 4. LLM-as-judge for faithfulness / citation accuracy

The cheap proxies above (domain + substring) catch obvious relevance. For answer *faithfulness* you need a judge model. Keep the rubric explicit and the output structured so scores are comparable across runs.

`eval/judge.py`:

```python
import os, json
import anthropic   # or any LLM client you already use

client = anthropic.Anthropic(api_key=os.environ["ANTHROPIC_API_KEY"])

RUBRIC = """You are grading whether an ANSWER is faithful to its SOURCES.
Faithful means every factual claim in the answer is supported by the sources.
Score 1.0 = fully supported, 0.5 = partially supported, 0.0 = contains
claims absent from or contradicted by the sources.
Return ONLY JSON: {"score": <0.0-1.0>, "unsupported_claims": [<strings>]}"""

def judge_faithfulness(resp, item):
    sources = "\n\n".join(
        f"[{i+1}] {r['url']}\n{r.get('content','')}" for i, r in enumerate(resp["results"]))
    msg = client.messages.create(
        model="claude-haiku-4-5",            # cheap judge model
        max_tokens=300,
        system=RUBRIC,
        messages=[{"role": "user", "content":
            f"QUESTION: {item['query']}\n\nANSWER:\n{resp['answer']}\n\nSOURCES:\n{sources}"}],
    )
    text = msg.content[0].text
    try:
        return float(json.loads(text)["score"])
    except Exception:
        return None
```

> Verification needed: pick a judge model available on your Anthropic account and confirm the exact model ID. Use a *different, cheaper* model for judging than the one (if any) you use in production to reduce self-preference bias.

Judge hygiene:

- Use a fixed rubric and `temperature=0` (or low) for reproducibility.
- Judge **citation accuracy** the same way: ask whether each answer sentence maps to a specific source index.
- Spot-check the judge against a few human-labeled examples to confirm it agrees with you before trusting it at scale.

## 5. Compare basic vs advanced

`search_depth="advanced"` costs more credits but usually returns higher-relevance results and better snippets. Run the same gold set through both and compare — don't pay for `advanced` unless it actually moves your metrics.

`eval/compare.py`:

```python
from run_eval import evaluate

basic = evaluate("basic")
advanced = evaluate("advanced")

print(f"{'metric':<16}{'basic':>10}{'advanced':>12}{'Δ':>10}")
for m in ("relevance@k", "coverage", "faithfulness", "latency_p50"):
    b, a = basic[m], advanced[m]
    if b is None or a is None:
        print(f"{m:<16}{'n/a':>10}{'n/a':>12}"); continue
    print(f"{m:<16}{b:>10.3f}{a:>12.3f}{a-b:>+10.3f}")
```

Example output (illustrative — your numbers will differ):

```
metric             basic    advanced         Δ
relevance@k        0.640       0.780    +0.140
coverage           0.900       0.967    +0.067
faithfulness       0.810       0.880    +0.070
latency_p50        1.200       2.350    +1.150
```

Decision rule: adopt `advanced` only where the relevance/faithfulness gain justifies the extra credits and latency for that workload.

## 6. Regression tracking over time

Append every eval run to a history file and plot/alert on drift.

`eval/history.csv`:

```csv
date,depth,relevance_at_k,coverage,faithfulness,latency_p50,gold_set_version
2026-05-24,basic,0.62,0.90,0.80,1.18,v1
2026-05-31,basic,0.64,0.90,0.81,1.20,v1
2026-05-31,advanced,0.78,0.97,0.88,2.35,v1
```

Append after each run:

```python
import csv, datetime
def append_history(result, gold_version):
    with open("eval/history.csv", "a", newline="") as f:
        csv.writer(f).writerow([
            datetime.date.today().isoformat(), result["depth"],
            round(result["relevance@k"], 3), round(result["coverage"], 3),
            round(result["faithfulness"], 3) if result["faithfulness"] else "",
            round(result["latency_p50"], 3), gold_version,
        ])
```

Guidance:

- **Pin the gold set version.** Comparing across different gold sets is meaningless; bump `gold_set_version` when you change queries.
- **Alert on drops.** Flag when `relevance@k` falls more than ~5 points vs. the trailing average.
- **Run on a schedule** (e.g., weekly or before each release) — eval is the most credit-heavy layer, so it should not run on every push.
- **Keep raw per-query rows.** When the aggregate drops, the per-query breakdown tells you which queries regressed.

## Checklist

- [ ] Gold set of representative queries with labels, versioned in git.
- [ ] Deterministic relevance proxy (domain / substring) computed per run.
- [ ] LLM-as-judge for faithfulness + citation accuracy, fixed rubric, low temperature.
- [ ] basic vs advanced compared on the same gold set.
- [ ] History appended every run; regressions alerted; gold set version pinned.
- [ ] Eval runs on a schedule, not per-commit.
