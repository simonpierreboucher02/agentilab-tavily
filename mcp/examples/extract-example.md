# `tavily_extract` Example

The `tavily_extract` tool fetches the full, cleaned content of one or more URLs.

## Tool-call arguments

`urls` accepts either a single string or an array of strings.

```json
{
  "urls": [
    "https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-5.html",
    "https://example.com/this-page-does-not-exist"
  ],
  "extract_depth": "basic",
  "include_images": false
}
```

A single-URL form is also valid:

```json
{ "urls": "https://devblogs.microsoft.com/typescript/announcing-typescript-5-5/" }
```

## Example returned content

```json
{
  "results": [
    {
      "url": "https://www.typescriptlang.org/docs/handbook/release-notes/typescript-5-5.html",
      "title": "TypeScript 5.5 Release Notes",
      "raw_content": "# TypeScript 5.5\n\nInferred Type Predicates\n\nTypeScript 5.5 now infers type predicate functions..."
    }
  ],
  "failed_results": [
    {
      "url": "https://example.com/this-page-does-not-exist",
      "error": "Failed to fetch the URL (HTTP 404)."
    }
  ],
  "response_time": 2.05,
  "request_id": "req_def456"
}
```

## Handling `failed_results`

- **Always inspect `failed_results`.** A request can partially succeed: some URLs land in
  `results`, others in `failed_results`. The tool call itself still succeeds.
- For each entry in `failed_results`, the URL could not be fetched/parsed (404, timeout,
  blocked, etc.). Do **not** cite those URLs as if you had their content.
- If a needed source failed, either retry it, fall back to its `tavily_search` snippet, or
  tell the user the source could not be retrieved.
- Use `results[].raw_content` as the authoritative text for extracted pages. It may be long;
  summarize rather than echoing it verbatim.
