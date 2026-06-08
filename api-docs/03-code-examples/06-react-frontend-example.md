# Tavily API — React Frontend Example

This example shows a React component and a custom hook that call **your backend
proxy** (see [Express backend](05-node-express-backend.md)) — **never** the
Tavily API directly.

> ## ⚠️ Security warning — never put your Tavily key in frontend code
>
> Anything shipped to the browser is public: bundled JS, environment variables
> prefixed for the client (`VITE_`, `REACT_APP_`, `NEXT_PUBLIC_`), network
> requests — all of it is visible to anyone with DevTools. If you put
> `TAVILY_API_KEY` in frontend code, **it will be stolen and your credits drained.**
>
> The key must live only on a server you control. The frontend calls your
> proxy; the proxy adds the key and calls Tavily. This is the only safe pattern.

Why a proxy (recap):

1. **Secret stays server-side.** The browser only knows your `/api/*` URLs.
2. **You control abuse.** Rate limiting, caching, and validation live in one place.
3. **CORS / origin control.** You decide which origins may call your proxy.

---

## 1. The data hook: `useTavilySearch`

```jsx
// useTavilySearch.js
import { useState, useCallback, useRef } from "react";

// Point this at YOUR backend proxy, not api.tavily.com.
const API_BASE = import.meta.env.VITE_API_BASE ?? "http://localhost:8787";

export function useTavilySearch() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  // Track the in-flight request so we can cancel a stale one.
  const abortRef = useRef(null);

  const search = useCallback(async (query, options = {}) => {
    if (!query || !query.trim()) {
      setError("Please enter a search query.");
      return;
    }

    // Cancel any previous in-flight request.
    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setLoading(true);
    setError(null);

    try {
      const res = await fetch(`${API_BASE}/api/search`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: query.trim(), options }),
        signal: controller.signal,
      });

      const body = await res.json().catch(() => ({}));

      if (!res.ok) {
        // Proxy returns { error: "..." } on failure.
        throw new Error(body.error || `Request failed (HTTP ${res.status})`);
      }

      setData(body);
    } catch (err) {
      if (err.name === "AbortError") return; // superseded by a newer search
      setError(err.message);
      setData(null);
    } finally {
      // Only clear loading if this is still the active controller.
      if (abortRef.current === controller) {
        setLoading(false);
        abortRef.current = null;
      }
    }
  }, []);

  return { data, loading, error, search };
}
```

---

## 2. The component: `SearchPanel`

```jsx
// SearchPanel.jsx
import { useState } from "react";
import { useTavilySearch } from "./useTavilySearch";

export default function SearchPanel() {
  const [query, setQuery] = useState("");
  const { data, loading, error, search } = useTavilySearch();

  function onSubmit(e) {
    e.preventDefault();
    search(query, { search_depth: "advanced", max_results: 6, include_answer: true });
  }

  return (
    <section className="search-panel">
      <form onSubmit={onSubmit} className="search-form">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Ask anything…"
          aria-label="Search query"
        />
        <button type="submit" disabled={loading}>
          {loading ? "Searching…" : "Search"}
        </button>
      </form>

      {/* Loading state */}
      {loading && <p role="status">Searching the web…</p>}

      {/* Error state */}
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}

      {/* Results */}
      {data && !loading && (
        <Results answer={data.answer} results={data.results} cached={data.cached} />
      )}
    </section>
  );
}

function Results({ answer, results, cached }) {
  return (
    <div className="results">
      {answer && (
        <div className="answer">
          <h2>Answer {cached ? "(cached)" : ""}</h2>
          <p>{answer}</p>
          {/* Citations: link each source the answer was built from. */}
          {results?.length > 0 && (
            <p className="citations">
              Sources:{" "}
              {results.map((r, i) => (
                <a
                  key={r.url}
                  href={r.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={r.title}
                >
                  [{i + 1}]
                </a>
              ))}
            </p>
          )}
        </div>
      )}

      <h3>Results</h3>
      <ol className="result-list">
        {results?.map((r) => (
          <li key={r.url} className="result-item">
            <a href={r.url} target="_blank" rel="noopener noreferrer">
              {r.title}
            </a>
            <span className="score"> · score {r.score?.toFixed(2)}</span>
            <p className="snippet">{r.content}</p>
            <cite className="url">{r.url}</cite>
          </li>
        ))}
      </ol>
    </div>
  );
}
```

---

## 3. Minimal styling (optional)

```css
/* styles.css */
.search-form { display: flex; gap: 0.5rem; }
.search-form input { flex: 1; padding: 0.5rem; }
.error { color: #b00020; }
.answer { background: #f5f7ff; padding: 1rem; border-radius: 8px; }
.citations a { margin-right: 0.25rem; }
.result-item { margin-bottom: 1rem; }
.score { color: #666; font-size: 0.85rem; }
.snippet { margin: 0.25rem 0; }
.url { color: #2a7a2a; font-size: 0.8rem; }
```

---

## 4. Wiring it up (Vite)

```jsx
// App.jsx
import SearchPanel from "./SearchPanel";
import "./styles.css";

export default function App() {
  return (
    <main style={{ maxWidth: 720, margin: "2rem auto", padding: "0 1rem" }}>
      <h1>Tavily Search Demo</h1>
      <SearchPanel />
    </main>
  );
}
```

Environment for the frontend — note this only points at your **proxy**, it
contains **no secret**:

```bash
# .env  (Vite)
VITE_API_BASE=http://localhost:8787
```

Run both servers:

```bash
# Terminal 1: the proxy (holds the secret key)
cd tavily-proxy && node --env-file=.env server.mjs

# Terminal 2: the React app
npm run dev
```

---

## 5. Recap

- The component never imports an API key and never calls `api.tavily.com`.
- All requests go to `/api/search` on your proxy, which injects the key.
- Loading, error, and cached states are all surfaced to the user.
- Each source renders as a clickable citation (`target="_blank"` +
  `rel="noopener noreferrer"` for safety).

For deploying the proxy itself to the edge, see
[serverless functions](07-serverless-functions.md).
