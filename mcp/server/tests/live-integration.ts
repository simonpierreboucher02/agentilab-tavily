/**
 * Gated LIVE integration test for the Tavily MCP server.
 *
 * Unlike the vitest suites (which mock `fetch` and never touch the network),
 * this script exercises the real Tavily API end to end through the actual
 * client and tool handlers.
 *
 * It is intentionally NOT part of `npm test` so the default suite stays
 * offline, deterministic, and free. Run it explicitly:
 *
 *     TAVILY_API_KEY=your_api_key_here npm run test:live
 *
 * Behavior:
 *   - If `TAVILY_API_KEY` is not set, it prints a skip notice and exits 0
 *     (so it is safe to wire into CI without a key).
 *   - With a key set, it runs a series of assertions against /search,
 *     /extract, /map (beta), /crawl (beta), and /usage, plus error-handling
 *     and API-key redaction checks. Exits 1 on any failure.
 *
 * Run with tsx (no build needed): `npm run test:live`.
 */

import { loadConfig } from "../src/config.js";
import { TavilyClient } from "../src/tavily-client.js";
import {
  handleSearch,
  handleExtract,
  handleCrawl,
  handleMap,
} from "../src/tools.js";

const KEY = process.env.TAVILY_API_KEY;

if (!KEY) {
  console.log(
    "⏭  test:live SKIPPED — TAVILY_API_KEY is not set. " +
      "Set it to run live API checks: TAVILY_API_KEY=your_api_key_here npm run test:live",
  );
  process.exit(0);
}

let pass = 0;
let fail = 0;

function ok(label: string, cond: boolean, detail = ""): void {
  if (cond) {
    console.log(`  ✅ ${label} ${detail}`.trimEnd());
    pass++;
  } else {
    console.log(`  ❌ ${label} ${detail}`.trimEnd());
    fail++;
  }
}

function noLeak(label: string, payload: unknown): void {
  if (KEY && JSON.stringify(payload).includes(KEY)) {
    console.log(`  ❌ ${label}: API KEY LEAKED INTO OUTPUT`);
    fail++;
  }
}

function textOf(result: { content?: Array<{ text?: string }> }): string {
  return result?.content?.[0]?.text ?? "";
}

async function main(): Promise<void> {
  const cfg = loadConfig();
  const client = new TavilyClient(cfg);

  console.log("\n=== 1) tavily_search ===");
  {
    const r = await handleSearch(client, {
      query: "What is the Model Context Protocol?",
      max_results: 3,
      include_answer: true,
    });
    const d = JSON.parse(textOf(r));
    ok("isError falsy", !r.isError);
    ok("answer present", (d.answer?.length ?? 0) > 0, `(${d.answer?.length} chars)`);
    ok("results present", (d.results?.length ?? 0) > 0, `(${d.results?.length})`);
    ok(
      "results have url + numeric score",
      d.results?.every((x: { url?: string; score?: unknown }) => x.url && typeof x.score === "number"),
    );
    ok("request_id present", !!d.request_id, `(${d.request_id})`);
    noLeak("search", r);
  }

  console.log("\n=== 2) tavily_extract ===");
  {
    const r = await handleExtract(client, {
      urls: "https://en.wikipedia.org/wiki/Web_search_engine",
      extract_depth: "basic",
    });
    const d = JSON.parse(textOf(r));
    ok("isError falsy", !r.isError);
    ok("results present", (d.results?.length ?? 0) > 0, `(${d.results?.length})`);
    ok(
      "raw_content extracted",
      (d.results?.[0]?.raw_content?.length ?? 0) > 100,
      `(${d.results?.[0]?.raw_content?.length} chars)`,
    );
    ok("failed_results is array", Array.isArray(d.failed_results));
    noLeak("extract", r);
  }

  console.log("\n=== 3) tavily_map (BETA) ===");
  {
    const r = await handleMap(client, { url: "https://docs.tavily.com", max_depth: 1 });
    const d = JSON.parse(textOf(r));
    ok("isError falsy", !r.isError);
    ok("base_url present", !!d.base_url, `(${d.base_url})`);
    ok("url list present", (d.results?.length ?? 0) > 0, `(${d.results?.length} urls)`);
    noLeak("map", r);
  }

  console.log("\n=== 4) tavily_crawl (BETA) ===");
  {
    const r = await handleCrawl(client, {
      url: "https://docs.tavily.com",
      max_depth: 1,
      limit: 3,
    });
    const d = JSON.parse(textOf(r));
    ok("isError falsy", !r.isError);
    ok("base_url present", !!d.base_url, `(${d.base_url})`);
    ok("pages crawled", (d.results?.length ?? 0) > 0, `(${d.results?.length})`);
    ok("page has raw_content", (d.results?.[0]?.raw_content?.length ?? 0) > 50);
    noLeak("crawl", r);
  }

  console.log("\n=== 5) client.usage() ===");
  {
    const u = await client.usage();
    ok(
      "account present",
      !!u.account,
      `(plan: ${u.account?.current_plan}, limit: ${u.account?.plan_limit})`,
    );
    ok("key usage numeric", typeof u.key?.usage === "number", `(used ${u.key?.usage})`);
    noLeak("usage", u);
  }

  console.log("\n=== 6) validation error (no API call) ===");
  {
    const r = await handleSearch(client, {} as unknown as { query: string });
    ok("isError true on missing query", r.isError === true);
    noLeak("validation-error", r);
  }

  console.log("\n=== 7) bad API key -> 401, key redacted ===");
  {
    const bad = new TavilyClient({ ...cfg, apiKey: "tvly-totally-invalid-key", maxRetries: 0 });
    const r = await handleSearch(bad, { query: "test" });
    const t = textOf(r);
    ok("isError true on 401", r.isError === true);
    ok("error mentions auth", /unauth|401|invalid/i.test(t));
    ok("invalid key redacted", !t.includes("tvly-totally-invalid-key"));
  }

  console.log(`\n======== RESULT: ${pass} passed, ${fail} failed ========`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error("❌ live test crashed:", err?.message ?? err);
  process.exit(1);
});
