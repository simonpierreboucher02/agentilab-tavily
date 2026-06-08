# Managing Your API Key with Environment Variables

This page explains how to keep your `TAVILY_API_KEY` out of source code by managing it through environment variables: `.env` files, shell exports, `python-dotenv`, Node `dotenv`, correct `.gitignore` rules, and per-environment keys for dev/staging/prod.

## Concept

An environment variable is a named value stored in the process environment, separate from your code. Reading the key from `TAVILY_API_KEY` at runtime means the secret never lives in your repository and can be swapped per environment without code changes.

## Why this matters

Hardcoding an API key is the most common way secrets leak. Once a key is committed to git, it remains in the history even after deletion and must be rotated. Environment variables avoid the problem entirely and make it trivial to use different keys in development, staging, and production.

## Option 1 — Shell export (quick, ephemeral)

```bash
export TAVILY_API_KEY="your_api_key_here"
```

This sets the variable for the current shell session only. Add it to your `~/.zshrc` or `~/.bashrc` to persist across sessions (for local development only — never on shared machines).

## Option 2 — A `.env` file

Create a file named `.env` in your project root:

```dotenv
TAVILY_API_KEY=your_api_key_here
```

A `.env` file keeps secrets local to the project. It must **never** be committed (see `.gitignore` below).

### Sample `.env.example`

Commit a template that documents the required variables **without** real values. Other developers copy it to `.env` and fill in their own key.

```dotenv
# .env.example — copy to .env and fill in real values. Do NOT commit .env.
# Your Tavily API key from https://app.tavily.com
TAVILY_API_KEY=your_api_key_here

# Optional: override the base URL (defaults to https://api.tavily.com)
# TAVILY_BASE_URL=https://api.tavily.com
```

## Option 3 — `python-dotenv` (Python)

Install:

```bash
pip install python-dotenv
```

Load the `.env` at startup, then read the variable:

```python
import os
from dotenv import load_dotenv

load_dotenv()  # reads .env into the process environment

api_key = os.environ["TAVILY_API_KEY"]
```

Using `os.environ["TAVILY_API_KEY"]` (rather than `.get`) raises a clear `KeyError` if the variable is missing — fail fast.

## Option 4 — `dotenv` (Node.js)

Install:

```bash
npm install dotenv
```

Load it as early as possible (top of your entry file):

```js
import "dotenv/config"; // ESM
// or: require("dotenv").config(); // CommonJS

const apiKey = process.env.TAVILY_API_KEY;
if (!apiKey) {
  throw new Error("TAVILY_API_KEY is not set");
}
```

## `.gitignore` rules

Ensure your real env files are ignored while the example stays tracked:

```gitignore
# Ignore all local env files
.env
.env.*
# but keep the committed template
!.env.example
```

This pattern ignores `.env`, `.env.local`, `.env.production`, etc., while still allowing `.env.example` to be committed.

## Per-environment keys (dev / staging / prod)

Use a **separate Tavily key per environment**. A leak or rotation in one environment then never affects another.

| Environment | Key source                         | File / mechanism                |
|-------------|------------------------------------|---------------------------------|
| Development | `tvly-dev-...` key                 | local `.env`                    |
| Staging     | Staging-specific key               | CI/CD secret or secret manager  |
| Production  | Production-specific key            | Secret manager (not `.env`)     |

A common convention is one file per environment:

```
.env                 # local development (gitignored)
.env.staging         # staging (gitignored; often injected by CI instead)
.env.production      # production (prefer a secret manager over a file)
```

Load the right file based on a `NODE_ENV` / `APP_ENV` variable, or inject the variable directly in the deployment platform.

## Common mistakes

- **Committing `.env`.** Add it to `.gitignore` before the first commit.
- **Putting real keys in `.env.example`.** The example must only contain placeholders.
- **Reading the key with a silent default.** A missing key should fail loudly, not fall back to an empty string.
- **Reusing one key across all environments.** Use separate keys so rotation is isolated.
- **Relying on a `.env` file in production.** Prefer a secret manager (see `06-production-setup.md`).

## Best practices

- Keep `.env.example` up to date as the single source of truth for required variables.
- Read every secret through one small config module so validation lives in one place.
- Never log the value of `TAVILY_API_KEY`.
- Rotate keys on a schedule and immediately on suspected exposure.

## Production notes

In production, do not ship a `.env` file. Inject `TAVILY_API_KEY` from a secret manager into the process environment of your backend only. See `06-production-setup.md`.
