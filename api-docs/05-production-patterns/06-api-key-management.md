# API Key Management for the Tavily API

> Production pattern for storing, separating, rotating, and protecting the Tavily API key.

## Summary

The Tavily API key (`Authorization: Bearer <TAVILY_API_KEY>`) is a long-lived secret. Store it in a **secret manager** (AWS Secrets Manager, GCP Secret Manager, HashiCorp Vault, Doppler) — never in code or a committed file. Use **separate keys per environment** (dev / staging / prod), **rotate** them on a schedule and on suspected compromise, apply **least privilege**, and add **pre-commit secret scanning** plus `.gitignore` to keep keys out of version control.

## Why It Matters

A leaked key lets anyone spend your credits and access your usage. Keys committed to Git are scraped within minutes by automated bots. Shared keys across environments make rotation and incident response impossible to scope. Secret managers give you central storage, access control, audit logs, and rotation hooks.

## Storage: Secret Managers

Never put the key in source, Dockerfiles, CI YAML literals, or client config. Load it at runtime from a secret manager or injected environment variable.

### AWS Secrets Manager (Python)

```python
import boto3, json

def get_tavily_key(secret_name="prod/tavily/api_key", region="us-east-1") -> str:
    client = boto3.client("secretsmanager", region_name=region)
    resp = client.get_secret_value(SecretId=secret_name)
    return json.loads(resp["SecretString"])["TAVILY_API_KEY"]

TAVILY_API_KEY = get_tavily_key()
```

### GCP Secret Manager (Python)

```python
from google.cloud import secretmanager

def get_tavily_key(project="my-proj", name="tavily-api-key", version="latest") -> str:
    client = secretmanager.SecretManagerServiceClient()
    path = f"projects/{project}/secrets/{name}/versions/{version}"
    return client.access_secret_version(name=path).payload.data.decode()
```

### HashiCorp Vault (CLI / pseudocode)

```bash
# write
vault kv put secret/tavily/prod TAVILY_API_KEY="<key>"
# read at deploy / runtime
vault kv get -field=TAVILY_API_KEY secret/tavily/prod
```

### Doppler

```bash
doppler secrets set TAVILY_API_KEY="<key>"   # per project/config (dev/stg/prod)
doppler run -- python app.py                 # injects as env var at runtime
```

In all cases the application reads `os.environ["TAVILY_API_KEY"]` (or the manager SDK) and never sees a hardcoded literal.

## Environment Separation (dev / staging / prod)

Use a **different Tavily key per environment** so you can:

- Track and budget usage independently.
- Rotate or revoke one without affecting others.
- Limit blast radius of a leak.

| Environment | Secret path (example) | Notes |
|-------------|-----------------------|-------|
| dev | `dev/tavily/api_key` | Low quota; developers' machines via Doppler/Vault |
| staging | `staging/tavily/api_key` | Pre-prod testing |
| prod | `prod/tavily/api_key` | Tight access; audited |

Never reuse the prod key in dev or CI.

## Rotation Procedure

Rotation replaces the active key with a new one with zero downtime. Tavily keys are managed in the dashboard.

```mermaid
flowchart LR
    A[Generate NEW key in Tavily dashboard] --> B[Store NEW key in secret manager - new version]
    B --> C[Deploy / refresh apps to read NEW key]
    C --> D[Verify traffic succeeds on NEW key]
    D --> E[Revoke OLD key in dashboard]
    E --> F[Confirm no 401s; remove OLD version]
```

If your client supports it, run a brief **dual-key** window: accept either key during deploy, then drop the old one once all instances are on the new key.

### Rotation Checklist

- [ ] Generate a new key in the Tavily dashboard.
- [ ] Store it as a new version in the secret manager (do not overwrite blindly).
- [ ] Roll out / restart apps so they read the new key.
- [ ] Verify successful calls (no `401`) on the new key via logs/metrics.
- [ ] Revoke the old key in the dashboard.
- [ ] Confirm no `401` spike after revocation.
- [ ] Remove/disable the old secret version.
- [ ] Record rotation date; schedule the next one.

> Verification needed: confirm Tavily key rotation/revocation UI and whether multiple active keys are supported at https://docs.tavily.com.

## Least Privilege

- Restrict who/what can read each secret (IAM policy, Vault policy, Doppler access).
- Grant CI/CD only the environment secrets it deploys.
- Use short-lived credentials to *access* the secret manager (instance roles / workload identity) rather than static cloud creds.
- Humans should not need the raw prod key for day-to-day work.

## Detecting Leaked Keys

- Enable secret scanning on your Git host (e.g. GitHub secret scanning / push protection).
- Run a scanner in CI (`gitleaks`, `trufflehog`) on every push and on history.
- Watch `GET /usage` for unexplained credit spikes (see cost-control) — a possible leak signal.
- Alert on `401` spikes (could indicate a revoked/rotated key not yet deployed, or tampering).

```bash
# scan repo history for secrets
gitleaks detect --source . --redact
trufflehog filesystem . --only-verified
```

## Keep Keys Out of Version Control

### `.gitignore`

```gitignore
# secrets / local env
.env
.env.*
!.env.example
*.pem
secrets.json
.doppler/
vault-token
```

Commit a `.env.example` with **placeholder** values only:

```dotenv
# .env.example  (no real values)
TAVILY_API_KEY=replace-me
REDIS_URL=redis://localhost:6379/0
```

### Pre-Commit Secret Scanning

Block secrets before they are committed.

```yaml
# .pre-commit-config.yaml
repos:
  - repo: https://github.com/gitleaks/gitleaks
    rev: v8.18.0
    hooks:
      - id: gitleaks
  - repo: https://github.com/Yelp/detect-secrets
    rev: v1.5.0
    hooks:
      - id: detect-secrets
        args: ["--baseline", ".secrets.baseline"]
```

```bash
pip install pre-commit
pre-commit install   # runs on every git commit
```

## Common Mistakes

- Hardcoding the key in code, notebooks, Dockerfiles, or CI YAML.
- Committing a real `.env` (only commit `.env.example`).
- One key shared across dev/staging/prod.
- Never rotating; no procedure when a leak is suspected.
- Printing the key in logs or error messages (see observability redaction).
- Giving CI broad access to all environment secrets.
- Storing the key in client-side / mobile config (see security doc).

## Best-Practice Checklist

- [ ] Key stored in a secret manager (AWS/GCP/Vault/Doppler), not in code.
- [ ] Separate key per environment (dev/staging/prod).
- [ ] App loads key at runtime from env/secret manager; no literals.
- [ ] Least-privilege access to secrets; short-lived access creds.
- [ ] Documented, tested rotation procedure with dual-key window.
- [ ] `.gitignore` excludes `.env` and secret files; only `.env.example` committed.
- [ ] Pre-commit + CI secret scanning enabled.
- [ ] Host-level secret scanning / push protection on.
- [ ] Usage and `401` anomaly alerts wired up.
- [ ] Key never logged (redaction in place).

## AI-Agent Notes

- Agent platforms often run user-provided code/tools; ensure the Tavily key is injected only into the trusted server boundary, never exposed to agent-authored code or returned in tool outputs.
- If multiple agents/tenants share infrastructure, prefer per-tenant keys (or per-tenant quotas on a shared key) to scope spend and rotation.

> Verification needed: confirm Tavily dashboard key management features (multiple keys, scoping, revocation) at https://docs.tavily.com.
