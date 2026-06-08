# Links & Resources

Curated links for working with the Tavily API. URLs marked **Verification needed** should be confirmed before you rely on them — they are best guesses based on common conventions and may have moved.

## Official

| Resource | URL | Notes |
|----------|-----|-------|
| Documentation | https://docs.tavily.com | Primary source of truth for endpoints, parameters, and response shapes. |
| App / Dashboard | https://app.tavily.com | Get/rotate API keys, view usage and plan. |
| API reference | https://docs.tavily.com/documentation/api-reference | Endpoint specs for `/search`, `/extract`, `/crawl`, `/map`, `/usage`. > Verification needed: confirm exact path. |
| Status page | https://status.tavily.com | Check here first for incidents/outages. |
| Website | https://tavily.com | Product overview and pricing. > Verification needed: confirm pricing page URL. |
| Blog | https://blog.tavily.com | Announcements, guides. > Verification needed: confirm blog URL (may be https://tavily.com/blog). |

## SDKs

| SDK | Install | Repo | Notes |
|-----|---------|------|-------|
| Python (`tavily-python`) | `pip install tavily-python` | https://github.com/tavily-ai/tavily-python | Exposes `TavilyClient`. > Verification needed: confirm repo org/name. |
| JavaScript / TypeScript (`@tavily/core`) | `npm i @tavily/core` | https://github.com/tavily-ai/tavily-js | Official JS/TS client. > Verification needed: confirm repo org/name. |

Package registry pages:

- PyPI: https://pypi.org/project/tavily-python/
- npm: https://www.npmjs.com/package/@tavily/core

## MCP (Model Context Protocol)

| Resource | URL | Notes |
|----------|-----|-------|
| Official MCP server (`tavily-mcp`) | https://github.com/tavily-ai/tavily-mcp | Lets MCP-compatible agents/assistants use Tavily as a tool. > Verification needed: confirm repo org/name. |
| MCP specification | https://modelcontextprotocol.io | Background on the protocol itself. |

## Community & support

| Resource | URL | Notes |
|----------|-----|-------|
| Community / Discord | https://discord.gg/tavily | > Verification needed: confirm current invite link via https://docs.tavily.com. |
| GitHub org | https://github.com/tavily-ai | Source for SDKs, MCP server, examples. > Verification needed: confirm org slug. |
| Support | via https://docs.tavily.com / dashboard | Include the `request_id` from the failing response when reporting issues. |

## Within this documentation set

| Topic | File |
|-------|------|
| Test strategy (the pyramid) | `07-testing/01-test-strategy.md` |
| Mock fixtures & HTTP interception | `07-testing/02-mock-api-responses.md` |
| Unit tests (pytest / vitest) | `07-testing/03-unit-tests.md` |
| Live integration tests + smoke script | `07-testing/04-integration-tests.md` |
| Evaluating search quality | `07-testing/05-evaluation-of-search-quality.md` |
| Glossary | `08-reference/01-glossary.md` |
| FAQ | `08-reference/02-faq.md` |
| Troubleshooting | `08-reference/03-troubleshooting.md` |
| Changelog template | `08-reference/04-changelog-template.md` |

## Related ecosystem reading (non-Tavily)

| Resource | URL | Why |
|----------|-----|-----|
| Keep a Changelog | https://keepachangelog.com | Format used by the changelog template. |
| Semantic Versioning | https://semver.org | Versioning your integration. |
| Python `respx` | https://lundberg.github.io/respx/ | Mocking `httpx` in unit tests. |
| Python `responses` | https://github.com/getsentry/responses | Mocking `requests` in unit tests. |
| `nock` | https://github.com/nock/nock | HTTP mocking for Node. |
| `msw` | https://mswjs.io | HTTP mocking for Node and browser. |

> General reminder: when any link above is marked Verification needed, the authoritative source is always https://docs.tavily.com — start there and follow the official navigation rather than trusting a memorized URL.
