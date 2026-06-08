# Tavily API Documentation

> A complete, implementation-oriented documentation system for the **Tavily API** — the web search, extraction, crawling, and site-mapping API built for LLMs, RAG systems, and AI agents.

This folder is a **multi-file documentation system**. It is designed to be read by humans *and* by AI coding agents (Claude, Cursor, Copilot, MCP tool builders). Every file is focused, detailed, and production-oriented.

---

## 1. What this documentation folder contains

This documentation covers the Tavily API end-to-end:

- **Concepts** — what Tavily is, what it solves, and when to use it.
- **Getting started** — accounts, API keys, authentication, first request, local + production setup.
- **API reference** — `/search`, `/extract`, `/crawl`, `/map`, common parameters, response fields, error codes, rate limits.
- **Code examples** — curl, JavaScript, TypeScript, Python, Node/Express, React, serverless.
- **Agent integrations** — LLM tool calling (OpenAI + Anthropic), MCP server design, RAG pipelines, research agents.
- **Production patterns** — caching, retries, cost control, observability, security, key management, scaling.
- **Recipes** — copy-paste-grade, end-to-end builds (research agent, chatbot with sources, news monitor, etc.).
- **Testing** — strategy, mocking, unit/integration tests, search-quality evaluation.
- **Reference** — glossary, FAQ, troubleshooting, changelog template, links.

---

## 2. Who it is for

| Audience | Start here |
|---|---|
| Backend developers | `02-api-reference/`, `03-code-examples/05-node-express-backend.md` |
| Frontend developers | `03-code-examples/06-react-frontend-example.md`, `05-production-patterns/05-security-best-practices.md` |
| AI / LLM agent builders | `04-agent-integrations/` |
| MCP / server-tool developers | `04-agent-integrations/04-mcp-server-integration.md` |
| RAG engineers | `04-agent-integrations/06-rag-pipeline.md` |
| Automation builders | `06-recipes/` |
| AI coding agents (Claude, etc.) | `CLAUDE.md` (read this first) |

---

## 3. Quickstart

Tavily is a single-`POST`-per-call JSON API. Authenticate with a bearer token.

```bash
export TAVILY_API_KEY="your_api_key_here"

curl -s -X POST https://api.tavily.com/search \
  -H "Authorization: Bearer $TAVILY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "query": "What is the Tavily API?",
    "max_results": 3,
    "include_answer": true
  }'
```

Python SDK:

```python
# pip install tavily-python
from tavily import TavilyClient

client = TavilyClient(api_key="your_api_key_here")
resp = client.search("What is the Tavily API?", max_results=3, include_answer=True)
print(resp["answer"])
```

JavaScript SDK:

```js
// npm i @tavily/core
import { tavily } from "@tavily/core";

const client = tavily({ apiKey: process.env.TAVILY_API_KEY });
const resp = await client.search("What is the Tavily API?", { maxResults: 3, includeAnswer: true });
console.log(resp.answer);
```

---

## 4. Folder map

```
tavily-api-docs/
├── README.md                     ← you are here
├── CLAUDE.md                     ← instructions for AI coding agents
├── 00-overview/                  ← concepts & positioning
├── 01-getting-started/           ← keys, auth, setup
├── 02-api-reference/             ← endpoints, params, errors, limits
├── 03-code-examples/             ← curl / JS / TS / Python / backend / frontend
├── 04-agent-integrations/        ← LLM tools, MCP, RAG, research agents
├── 05-production-patterns/       ← caching, retries, security, scaling
├── 06-recipes/                   ← end-to-end builds
├── 07-testing/                   ← test strategy, mocks, evaluation
└── 08-reference/                 ← glossary, FAQ, troubleshooting, changelog, links
```

---

## 5. Recommended reading path

1. `00-overview/01-what-is-tavily.md`
2. `01-getting-started/02-authentication.md` → `03-first-request.md`
3. `02-api-reference/01-search-endpoint.md`
4. `02-api-reference/05-common-request-parameters.md` → `06-common-response-fields.md`
5. `03-code-examples/` (your language)
6. `04-agent-integrations/` (if building agents/RAG/MCP)
7. `05-production-patterns/` (before shipping)
8. `06-recipes/` (to build something concrete)

---

## 6. How to use this documentation with AI coding agents

- Point your agent at this folder and tell it to **read `CLAUDE.md` first**.
- Ask the agent to ground its answers in `02-api-reference/` — these files reflect tested API behavior.
- When the agent needs to add a new endpoint or example, it must follow the rules in `CLAUDE.md` to avoid hallucinating parameters.
- Treat anything marked `> Verification needed:` as **unconfirmed** until checked against the official docs.

---

## 7. How to keep the documentation updated

- The Tavily API evolves. Treat `08-reference/04-changelog-template.md` as the running log of changes you observe.
- When a new parameter or endpoint appears, update the relevant `02-api-reference/` file **and** the affected examples.
- Re-run the smoke tests in `07-testing/` against the live API periodically.
- Official source of truth: <https://docs.tavily.com>.

---

## 8. Notes about API keys and security

- **Never** commit API keys. Use environment variables (`TAVILY_API_KEY`) and secret managers.
- **Never** call Tavily directly from browser/frontend code — proxy through a backend (see `05-production-patterns/05-security-best-practices.md`).
- Keys in this documentation are always placeholders: `your_api_key_here` or `tvly-...`.
- Rotate keys regularly; scope keys per environment (dev/staging/prod).

---

## 9. Next steps

- [ ] Create an account and grab an API key → `01-getting-started/01-create-account-and-api-key.md`
- [ ] Make your first request → `01-getting-started/03-first-request.md`
- [ ] Read the search reference → `02-api-reference/01-search-endpoint.md`
- [ ] Build something → `06-recipes/`
- [ ] Harden it for production → `05-production-patterns/`

> **Disclaimer:** This documentation is a community-style integration guide based on tested API behavior as of 2026. Always confirm specifics (pricing, quotas, new parameters) against the official Tavily documentation at <https://docs.tavily.com>.
