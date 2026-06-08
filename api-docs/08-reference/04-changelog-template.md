# Changelog Template (Tracking Observed API Changes)

Tavily's API evolves, and some endpoints are in **beta** (`/crawl`, `/map`). Since you depend on response shapes and parameters, keep your own changelog of changes you **observe** — both from official release notes and from differences your contract tests catch. This template follows [Keep a Changelog](https://keepachangelog.com/) and uses [Semantic Versioning](https://semver.org/) for *your integration's* version (Tavily's own versioning may differ).

## How to use this file

- Keep an **`[Unreleased]`** section at the top; add entries there as you notice changes.
- When you cut a release of your integration, rename `[Unreleased]` to a version + date and start a fresh `[Unreleased]`.
- Group every entry under one of: **Added**, **Changed**, **Deprecated**, **Removed**, **Fixed**, **Security**.
- For each entry, note: what changed, where you saw it (docs link or failing contract test), and the date observed.
- Link the relevant doc page or `request_id` when an entry comes from a real response.

## When to update

| Trigger | Action |
|---------|--------|
| A contract/shape test starts failing against the live API | Record under **Changed** or **Removed**; link the failing test. |
| Tavily publishes release notes / docs change | Record the relevant change; link the docs. |
| A new field appears in a response you parse | Record under **Added** (usually non-breaking). |
| A `429`/quota or auth behavior changes | Record under **Changed**/**Security**. |
| You bump your wrapper to adapt | Record under **Fixed** with the wrapper version. |

Update it the moment you notice a change — a stale changelog is worse than none, because it implies "no changes."

---

## CHANGELOG

All notable changes to our Tavily integration and observed changes to the Tavily API are documented here. Format: [Keep a Changelog](https://keepachangelog.com/). Dates are ISO-8601 (YYYY-MM-DD).

### [Unreleased]

#### Added
- _(none yet)_

#### Changed
- _(none yet)_

#### Deprecated
- _(none yet)_

#### Removed
- _(none yet)_

#### Fixed
- _(none yet)_

#### Security
- _(none yet)_

---

### [1.2.0] — 2026-05-31  _(worked example)_

#### Added
- Observed a new `request_id` field on every `/search`, `/extract`, `/crawl`, and `/map` response. Started capturing it in logs for support. (Confirmed via live responses; see https://docs.tavily.com.)
- Added handling for the `images` array in `/search` responses.

#### Changed
- Our default `search_depth` lowered from `advanced` to `basic` after the eval harness (`07-testing/05`) showed only a +0.07 faithfulness gain for advanced at 2x the latency and credit cost. Affects `TavilyClient.search` defaults.
- `/crawl` and `/map` remain **beta**; pinned our smoke test to opt-in (`--beta`) to avoid surprise credit spend.

#### Fixed
- Wrapper now surfaces `detail[].loc`/`msg` from `422` responses instead of a generic error. (Caught by `test_422_raises_validation_error`.)

#### Security
- Removed an accidental debug log line that printed the `Authorization` header. Rotated the affected key in https://app.tavily.com.

---

### [1.1.0] — 2026-05-10  _(worked example)_

#### Added
- Added exponential-backoff retry on `429` (max 2 retries) in the client wrapper.

#### Changed
- Bumped `tavily-python` from the pinned version after confirming response shapes unchanged via contract tests.

---

### [1.0.0] — 2026-04-01  _(worked example)_

#### Added
- Initial Tavily integration: `/search` and `/extract` wrappers, mocked unit tests, key-gated integration tests, and a labeled eval gold set.

---

## Entry-writing tips

- **Be specific and dated.** "Changed search response" is useless; "`/search` now returns `request_id` (observed 2026-05-31)" is actionable.
- **Link evidence.** A docs URL, a `request_id`, or the name of the contract test that caught it.
- **Separate API changes from your changes.** Note explicitly whether a line describes a Tavily-side change or your own wrapper change.
- **Treat additive fields as non-breaking.** New response fields go under **Added** and shouldn't break a tolerant parser; removed/renamed fields go under **Removed**/**Changed** and require code action.

> Verification needed: Tavily does not necessarily follow SemVer for its own API. Use https://docs.tavily.com and any official release notes as the source of truth; this changelog tracks *your* observations and *your* integration version.
