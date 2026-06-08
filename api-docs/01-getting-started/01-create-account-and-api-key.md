# Create an Account and Get Your API Key

This guide walks you through creating a Tavily account, locating your API key in the dashboard, understanding the different key types and plan tiers, and checking your usage both from the dashboard and programmatically via the `GET /usage` endpoint.

## What the API key is for

Every request to the Tavily API must be authenticated with an API key. The key identifies your account, tracks your credit consumption, and enforces your plan limits. Without a valid key you will receive a `401 Unauthorized` response.

## Why this matters

Before you can make a single `/search`, `/extract`, `/crawl`, or `/map` call, you need a key. Understanding key types and credit limits up front prevents two of the most common early problems: accidentally shipping a development key to production, and running out of credits mid-project without realizing it.

## Step 1 — Sign up

1. Open your browser and go to **https://app.tavily.com**.
2. Sign up using your email address, or with a supported single sign-on provider (Google/GitHub).
3. Verify your email if prompted.
4. You will be dropped into the Tavily dashboard after sign-in.

## Step 2 — Locate your API key

1. In the dashboard, find the **API Keys** (or **Overview**) section. The default key is created for you automatically on first sign-in.
2. Copy the key. It is shown as a string beginning with a recognizable prefix (see key types below).
3. Store it somewhere safe immediately — treat it like a password.

> Verification needed: confirm the exact dashboard menu labels with https://docs.tavily.com

## Step 3 — Understand key types

Tavily distinguishes development keys from production keys. Development keys carry the `tvly-dev-` prefix.

| Key type    | Prefix         | Typical use                                  |
|-------------|----------------|----------------------------------------------|
| Development | `tvly-dev-`    | Local development, prototyping, testing      |
| Production  | (no `-dev-`)   | Deployed/production workloads                |

> Verification needed: confirm the exact production key prefix and whether multiple keys per account are supported with https://docs.tavily.com

**Rule of thumb:** use a `tvly-dev-` key while building locally, and provision a separate production key for your deployed app so that you can rotate or revoke one without affecting the other.

## Step 4 — Free credits and plan tiers

Tavily uses a credit-based model. Each API operation consumes a number of credits, and your plan defines a monthly credit allowance.

| Plan        | Monthly credits | Notes                                     |
|-------------|-----------------|-------------------------------------------|
| Free / Dev  | _Verification needed_ | Included on sign-up                  |
| Researcher  | 1000 credits    | Confirmed plan name and credit allowance  |
| Higher tiers| _Verification needed_ | Pay-as-you-go (PAYGO) may apply      |

> Verification needed: confirm exact free-tier credit count, all plan names, and per-operation credit costs with https://docs.tavily.com

The `Researcher` plan is confirmed to include **1000 credits**. Other plans, exact free-tier amounts, and pay-as-you-go overage pricing should be verified on the pricing page.

## Step 5 — Check usage from the dashboard

The dashboard shows your current plan, credits consumed this period, and remaining allowance. Check it whenever you want a quick visual snapshot of consumption.

## Step 6 — Check usage programmatically with `GET /usage`

The `GET /usage` endpoint returns a structured breakdown of your usage and limits. Unlike the other endpoints, it uses `GET` (no request body).

```bash
curl -s -X GET https://api.tavily.com/usage \
  -H "Authorization: Bearer $TAVILY_API_KEY"
```

### Response shape

```json
{
  "key": {
    "usage": 42,
    "limit": 1000,
    "search_usage": 30,
    "crawl_usage": 5,
    "extract_usage": 7,
    "map_usage": 0,
    "research_usage": 0
  },
  "account": {
    "current_plan": "Researcher",
    "plan_usage": 42,
    "plan_limit": 1000,
    "paygo_usage": 0,
    "paygo_limit": 0
  }
}
```

### Field reference

| Field                    | Meaning                                            |
|--------------------------|----------------------------------------------------|
| `key.usage`              | Total credits used by this key                      |
| `key.limit`              | Credit limit associated with this key               |
| `key.search_usage`       | Credits consumed by `/search`                        |
| `key.crawl_usage`        | Credits consumed by `/crawl`                          |
| `key.extract_usage`      | Credits consumed by `/extract`                       |
| `key.map_usage`          | Credits consumed by `/map`                           |
| `key.research_usage`     | Credits consumed by research operations             |
| `account.current_plan`   | Your plan name (e.g. `Researcher`)                  |
| `account.plan_usage`     | Credits used against the plan this period           |
| `account.plan_limit`     | Plan credit allowance                                |
| `account.paygo_usage`    | Pay-as-you-go credits consumed                       |
| `account.paygo_limit`    | Pay-as-you-go ceiling                                |

## Common mistakes

- **Committing the key to git.** Never paste your key into source code or commit it. Use environment variables (see `04-environment-variables.md`).
- **Confusing dev and production keys.** A `tvly-dev-` key in production can cause unexpected limits or rotation problems.
- **Ignoring credit limits.** Hitting your limit causes failed requests. Poll `GET /usage` and alert before you run dry.
- **Sharing one key everywhere.** Use separate keys per environment so a leak is contained.

## Best practices

- Provision a separate key per environment (dev / staging / prod).
- Store keys in a secret manager for production, not in plain files.
- Monitor `GET /usage` on a schedule and alert at e.g. 80% of `plan_limit`.
- Rotate keys periodically and immediately if one is ever exposed.

## Production notes

In production, never embed the key in client-side code or a public repository. Read it from a secret manager and inject it as an environment variable into your backend only. See `06-production-setup.md` for the full production checklist.
