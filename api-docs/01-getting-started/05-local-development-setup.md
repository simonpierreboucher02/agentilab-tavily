# Local Development Setup

This page shows how to set up a local Tavily project in both Python (virtualenv + `tavily-python`) and Node.js (npm + `@tavily/core`), with a minimal runnable script for each, plus how to test connectivity and handle errors locally.

## Concept

A clean local setup isolates your project's dependencies, keeps your API key in an environment variable, and gives you a fast feedback loop for testing Tavily calls before deploying.

## Why this matters

Getting a reproducible local environment right early prevents "works on my machine" problems, accidental global package pollution, and committed secrets. It also gives you a place to verify connectivity and error handling against the real API.

## Python setup

### 1. Create and activate a virtual environment

```bash
python3 -m venv .venv
source .venv/bin/activate    # macOS/Linux
# .venv\Scripts\activate     # Windows PowerShell
```

### 2. Install dependencies

```bash
pip install tavily-python python-dotenv
```

### 3. Create a `.env` file

```dotenv
TAVILY_API_KEY=your_api_key_here
```

Make sure `.env` is in `.gitignore` (see `04-environment-variables.md`).

### 4. Minimal runnable script — `main.py`

```python
import os
import sys
from dotenv import load_dotenv
from tavily import TavilyClient

load_dotenv()

api_key = os.environ.get("TAVILY_API_KEY")
if not api_key:
    sys.exit("ERROR: TAVILY_API_KEY is not set. Add it to your .env file.")

client = TavilyClient(api_key=api_key)

def main():
    try:
        response = client.search(
            query="What is the Tavily API?",
            max_results=3,
            include_answer=True,
        )
    except Exception as exc:
        # The SDK raises on auth (401) and validation (422) errors.
        sys.exit(f"Tavily request failed: {exc}")

    print("Answer:", response.get("answer"))
    for r in response["results"]:
        print(f"- {r['title']} ({r['url']})")

if __name__ == "__main__":
    main()
```

### 5. Run it

```bash
python main.py
```

## Node.js setup

### 1. Initialize the project

```bash
mkdir tavily-demo && cd tavily-demo
npm init -y
npm pkg set type=module
```

### 2. Install dependencies

```bash
npm install @tavily/core dotenv
```

### 3. Create a `.env` file

```dotenv
TAVILY_API_KEY=your_api_key_here
```

### 4. Minimal runnable script — `index.js`

```js
import "dotenv/config";
import { tavily } from "@tavily/core";

const apiKey = process.env.TAVILY_API_KEY;
if (!apiKey) {
  console.error("ERROR: TAVILY_API_KEY is not set. Add it to your .env file.");
  process.exit(1);
}

const client = tavily({ apiKey });

async function main() {
  try {
    const response = await client.search("What is the Tavily API?", {
      maxResults: 3,
      includeAnswer: true,
    });
    console.log("Answer:", response.answer);
    for (const r of response.results) {
      console.log(`- ${r.title} (${r.url})`);
    }
  } catch (err) {
    console.error("Tavily request failed:", err.message ?? err);
    process.exit(1);
  }
}

main();
```

### 5. Run it

```bash
node index.js
```

## Testing connectivity

A quick way to confirm your key and network path work — independent of any SDK — is the `GET /usage` endpoint:

```bash
curl -s -X GET https://api.tavily.com/usage \
  -H "Authorization: Bearer $TAVILY_API_KEY"
```

If you get a JSON body with `key` and `account` objects, your key and connectivity are good. If you get the `401` body below, fix authentication first:

```json
{ "detail": { "error": "Unauthorized: missing or invalid API key." } }
```

## Handling errors locally

| HTTP | Meaning                | Body shape                                                                 | What to do                          |
|------|------------------------|---------------------------------------------------------------------------|-------------------------------------|
| 401  | Bad/missing key        | `{"detail":{"error":"Unauthorized: missing or invalid API key."}}`        | Check header and key value          |
| 422  | Validation error       | `{"detail":[{"type":"missing","loc":["body","query"],"msg":"Field required","input":{...}}]}` | Fix the request body (e.g. add `query`) |
| 5xx  | Server-side error      | Varies                                                                     | Retry with backoff                   |

Raw HTTP error handling in Python (without the SDK):

```python
import os, requests

resp = requests.post(
    "https://api.tavily.com/search",
    headers={
        "Authorization": f"Bearer {os.environ['TAVILY_API_KEY']}",
        "Content-Type": "application/json",
    },
    json={"query": "test", "max_results": 1},
    timeout=30,
)

if resp.status_code == 401:
    print("Auth failed:", resp.json()["detail"]["error"])
elif resp.status_code == 422:
    print("Validation error:", resp.json()["detail"])
else:
    resp.raise_for_status()
    print(resp.json()["results"])
```

## Common mistakes

- **Installing globally instead of in a venv.** Always activate `.venv` (Python) or work inside the project (Node).
- **Forgetting to load `.env`.** Call `load_dotenv()` / import `dotenv/config` before reading the variable.
- **No timeout.** Add a timeout to every request so a hung call fails fast.
- **Swallowing errors.** Print the error body (`detail`) so you know whether it is auth (401) or validation (422).

## Best practices

- Pin dependency versions (`requirements.txt` / `package-lock.json`) for reproducibility.
- Keep a single config/client module so the key is read and validated in one place.
- Start with small `max_results` while iterating to keep runs fast and cheap.
- Use `GET /usage` as a lightweight smoke test in your setup script.

## Production notes

Local error handling should mirror what you do in production: timeouts, explicit handling of `401`/`422`, and retries with backoff for `5xx`. See `06-production-setup.md` for hardening the deployed version, and `../05-production-patterns/` for reusable patterns.
