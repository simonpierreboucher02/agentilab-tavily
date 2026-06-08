# Tavily API — Python Examples

Complete Python examples: a `requests`-based client with automatic retries,
timeouts, and typed result shapes; plus the official `tavily-python` SDK in both
synchronous and asynchronous forms.

The API key is **always** read from `os.environ["TAVILY_API_KEY"]` and never
hardcoded.

## Prerequisites

```bash
python --version            # 3.9+ recommended (TypedDict, typing)
pip install requests
export TAVILY_API_KEY="tvly-your-real-key-here"
```

---

## 1. A `requests`-based client with retries (urllib3 Retry)

`urllib3`'s `Retry` (mounted on a `requests.Session` via `HTTPAdapter`) handles
exponential backoff on `429`/`5xx` for us, including honoring `Retry-After`.

```python
# tavily_client.py
from __future__ import annotations

import os
from typing import Any, List, Optional, TypedDict

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry

BASE_URL = "https://api.tavily.com"


# ---- Typed response shapes (TypedDict) ----

class SearchResultItem(TypedDict):
    title: str
    url: str
    content: str
    score: float
    raw_content: Optional[str]


class SearchResponse(TypedDict):
    query: str
    answer: Optional[str]
    images: List[str]
    results: List[SearchResultItem]
    response_time: float
    request_id: str


class ExtractResultItem(TypedDict):
    url: str
    title: str
    raw_content: str


class ExtractResponse(TypedDict):
    results: List[ExtractResultItem]
    failed_results: List[dict]
    response_time: float
    request_id: str


# ---- Errors ----

class TavilyError(Exception):
    def __init__(self, message: str, status: int = 0, body: Any = None) -> None:
        super().__init__(message)
        self.status = status
        self.body = body


def _build_session(total_retries: int = 4) -> requests.Session:
    """Session with retry/backoff on 429 and 5xx."""
    retry = Retry(
        total=total_retries,
        connect=total_retries,
        read=total_retries,
        status=total_retries,
        backoff_factor=0.5,            # sleeps: 0.5, 1, 2, 4 ...
        status_forcelist=(429, 500, 502, 503, 504),
        allowed_methods=frozenset({"POST", "GET"}),
        respect_retry_after_header=True,
        raise_on_status=False,         # we inspect status ourselves
    )
    session = requests.Session()
    adapter = HTTPAdapter(max_retries=retry)
    session.mount("https://", adapter)
    session.mount("http://", adapter)
    return session


class TavilyClient:
    def __init__(
        self,
        api_key: Optional[str] = None,
        timeout: float = 30.0,
        total_retries: int = 4,
    ) -> None:
        self.api_key = api_key or os.environ.get("TAVILY_API_KEY")
        if not self.api_key:
            raise TavilyError("Missing TAVILY_API_KEY environment variable")
        self.timeout = timeout
        self._session = _build_session(total_retries)

    def _headers(self) -> dict:
        return {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }

    def _post(self, path: str, payload: dict) -> Any:
        try:
            resp = self._session.post(
                f"{BASE_URL}{path}",
                json=payload,
                headers=self._headers(),
                timeout=self.timeout,
            )
        except requests.exceptions.Timeout as exc:
            raise TavilyError(f"Request timed out after {self.timeout}s") from exc
        except requests.exceptions.RequestException as exc:
            raise TavilyError(f"Network error: {exc}") from exc

        # Parse JSON if possible (both success and error bodies are JSON).
        try:
            body = resp.json()
        except ValueError:
            body = {"raw": resp.text}

        if resp.ok:
            return body

        raise TavilyError(self._describe(resp.status_code, body),
                          status=resp.status_code, body=body)

    @staticmethod
    def _describe(status: int, body: Any) -> str:
        if status == 401:
            detail = body.get("detail", {}) if isinstance(body, dict) else {}
            return f"401 Unauthorized: {detail.get('error', 'invalid API key')}"
        if status == 422:
            detail = body.get("detail", []) if isinstance(body, dict) else []
            issues = "; ".join(
                f"{'.'.join(map(str, d.get('loc', [])))}: {d.get('msg')}"
                for d in detail
            ) if isinstance(detail, list) else "validation error"
            return f"422 Unprocessable Entity: {issues}"
        if status == 429:
            return "429 Too Many Requests: rate limited or out of credits"
        return f"Tavily request failed with HTTP {status}"

    # ---- Public methods ----

    def search(self, query: str, **options: Any) -> SearchResponse:
        if not query:
            raise TavilyError("query must be a non-empty string")
        payload = {
            "query": query,
            "search_depth": "basic",
            "max_results": 5,
            "include_answer": True,
            **options,
        }
        return self._post("/search", payload)

    def extract(self, urls: List[str], extract_depth: str = "basic") -> ExtractResponse:
        if not urls:
            raise TavilyError("urls must be a non-empty list")
        return self._post("/extract", {"urls": urls, "extract_depth": extract_depth})

    def usage(self) -> Any:
        resp = self._session.get(
            f"{BASE_URL}/usage", headers=self._headers(), timeout=self.timeout
        )
        if not resp.ok:
            raise TavilyError(self._describe(resp.status_code, resp.json()),
                              status=resp.status_code)
        return resp.json()


# ---- demo ----
if __name__ == "__main__":
    client = TavilyClient()
    try:
        res = client.search(
            "What is retrieval augmented generation?",
            search_depth="advanced",
            max_results=6,
        )
        print("Answer:\n", res["answer"], "\n")
        print("Sources:")
        for r in res["results"]:
            print(f"  - [{r['score']:.2f}] {r['title']}\n    {r['url']}")
    except TavilyError as exc:
        print(f"Error (HTTP {exc.status}): {exc}")
        if exc.status == 401:
            print("Check your TAVILY_API_KEY.")
        raise SystemExit(1)
```

Run it:

```bash
python tavily_client.py
```

---

## 2. Manual backoff variant (no urllib3 Retry)

If you prefer explicit control, here is the retry loop written by hand.

```python
# manual_retry.py
import os
import random
import time

import requests

BASE_URL = "https://api.tavily.com"


def search_with_backoff(query: str, max_attempts: int = 5) -> dict:
    api_key = os.environ["TAVILY_API_KEY"]  # raises KeyError if unset
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }
    payload = {"query": query, "max_results": 5, "include_answer": True}

    for attempt in range(max_attempts):
        try:
            resp = requests.post(
                f"{BASE_URL}/search",
                json=payload,
                headers=headers,
                timeout=30,
            )
        except requests.exceptions.RequestException as exc:
            if attempt == max_attempts - 1:
                raise
            time.sleep(_delay(attempt))
            continue

        if resp.status_code == 200:
            return resp.json()

        # Retryable?
        if resp.status_code == 429 or resp.status_code >= 500:
            retry_after = resp.headers.get("Retry-After")
            delay = float(retry_after) if retry_after else _delay(attempt)
            if attempt == max_attempts - 1:
                resp.raise_for_status()
            time.sleep(delay)
            continue

        # Non-retryable (401, 422, ...)
        resp.raise_for_status()

    raise RuntimeError("Exhausted retries")


def _delay(attempt: int) -> float:
    """Exponential backoff with full jitter, capped at 8s."""
    return random.uniform(0, min(8.0, 0.5 * 2 ** attempt))


if __name__ == "__main__":
    data = search_with_backoff("vector databases explained")
    print(data["answer"])
```

---

## 3. Official `tavily-python` SDK — synchronous

```bash
pip install tavily-python
```

```python
# sdk_sync.py
import os

from tavily import TavilyClient

client = TavilyClient(api_key=os.environ["TAVILY_API_KEY"])


def main() -> None:
    # Search
    res = client.search(
        "What is the Tavily API?",
        max_results=5,
        include_answer=True,
        search_depth="advanced",
    )
    print("Answer:", res.get("answer"))
    for r in res["results"]:
        print("-", r["title"], r["url"])

    # Extract
    ex = client.extract(["https://en.wikipedia.org/wiki/Web_search_engine"])
    for r in ex["results"]:
        print("Extracted:", r["title"])


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:  # SDK raises its own exception types
        print("SDK error:", exc)
        raise SystemExit(1)
```

> The SDK also offers `client.crawl(...)` and `client.map(...)`.
> Verification needed: confirm method signatures with https://docs.tavily.com

---

## 4. Official SDK — asynchronous (`AsyncTavilyClient`)

Ideal for concurrent searches. `asyncio.gather` runs many queries in parallel.

```python
# sdk_async.py
import asyncio
import os

from tavily import AsyncTavilyClient

client = AsyncTavilyClient(api_key=os.environ["TAVILY_API_KEY"])


async def run_one(query: str) -> tuple[str, str | None]:
    res = await client.search(query, max_results=3, include_answer=True)
    return query, res.get("answer")


async def main() -> None:
    queries = [
        "What is retrieval augmented generation?",
        "What is a vector database?",
        "What is semantic search?",
    ]
    # Run all searches concurrently.
    results = await asyncio.gather(
        *(run_one(q) for q in queries),
        return_exceptions=True,
    )
    for item in results:
        if isinstance(item, Exception):
            print("One query failed:", item)
        else:
            query, answer = item
            print(f"\nQ: {query}\nA: {answer}")


if __name__ == "__main__":
    asyncio.run(main())
```

```bash
python sdk_async.py
```

> Verification needed: confirm `AsyncTavilyClient` is exported from `tavily` and
> its method names with https://docs.tavily.com

---

Next: [Express backend proxy](05-node-express-backend.md).
