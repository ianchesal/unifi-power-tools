# In-app AI analysis via a LiteLLM proxy

Date: 2026-12-24. Status: implemented (https://github.com/ianchesal/unifi-power-tools/issues/135).

Extends [`2026-12-23-openrouter-analysis-design.md`](2026-12-23-openrouter-analysis-design.md)
(and the feedback review in
[`2026-12-23-ai-feedback-review-design.md`](2026-12-23-ai-feedback-review-design.md)).
Everything not listed here is unchanged: the bundle and its trimming, the
verdict and feedback schemas and prompts, `applyAiVerdict` and its guardrails,
runs, the 25-request limit, the retry-once rule, token caps, attempt
bookkeeping and the dashboard flow.

## Intent

An operator who already runs a [LiteLLM](https://docs.litellm.ai) proxy (for a
local model, a company gateway, or a provider OpenRouter doesn't offer) can
point in-app analysis at it instead of OpenRouter. "AI provider" in
`GLOSSARY.md` names whichever of the two is configured.

## Config

Provider-neutral `AI_*` variables replace `OPENROUTER_*`:

| | `openrouter` | `litellm` |
|---|---|---|
| `AI_API_KEY` | required | optional; unset sends no `Authorization` header |
| `AI_BASE_URL` | an error | required, `http://` or `https://` |
| `AI_MODEL` | default `anthropic/claude-haiku-5.5` | required (the proxy's model name) |
| `AI_TIMEOUT_MS` | default 60000 | default 120000 (proxies to local models are slower) |

- `AI_PROVIDER` must be exactly `openrouter` or `litellm`.
- Mixing is refused: other `AI_*` variables without `AI_PROVIDER`, and any
  `OPENROUTER_*` with it, stop startup.
- **Deprecated path:** with `AI_PROVIDER` unset, `OPENROUTER_API_KEY` configures
  OpenRouter exactly as before (`OPENROUTER_MODEL`, `OPENROUTER_TIMEOUT_MS`, and
  the existing "set without the key" errors), plus one startup warning naming
  the replacements. A later version moves them to `REMOVED_ENV_VARS`.
- `AiConfig` is a union on `provider`. Non-fatal problems go into
  `Config.warnings`, which `start()` logs at warn level and
  `GET /api/config/warnings` serves to a Configuration warnings card on `/admin`
  (so a warning never carries a secret): the deprecated path,
  and a LiteLLM `http://` base URL to a non-loopback host (`localhost`,
  `127.0.0.0/8`, `[::1]`) with a key set, whose key travels unencrypted.
  Redirects stay refused (`redirect: 'error'`).

## Client

A mechanical first commit renamed `OpenRouterError` → `AiError` and
`OpenRouterClient` → `AiClient` and moved them, `Completion` and `CallOptions`
to `ai/client.ts`. `AiClient` gains `provider`, so attribution is
`<provider>:<model>` without a lookup. `createAiClient` picks the
implementation. Response reading, error naming (each message names the provider
called) and redaction moved to `ai/chatHttp.ts` for both clients; the OpenRouter
request is unchanged byte for byte (tested: `AI_*` and `OPENROUTER_*` send
identical requests).

LiteLLM (`ai/litellmClient.ts`) differs from OpenRouter in:

- **One endpoint:** `POST <AI_BASE_URL>/chat/completions`. No `/models` lookup
  or capability check: probing `/model/info` was out of scope, so a model
  without structured outputs is found out at its first call (a 4xx stops the
  run as an `account` error; an answer that ignores the schema fails parsing).
- **No `provider`, no `reasoning`, no `cache_control`.** Reasoning and routing
  belong on the proxy's model alias; the system message is a plain string.
- **Errors:** 408, 429 and 5xx are `transient`, any other non-2xx `account`.
  There is no reasoning-effort branch, so a 400 about reasoning stops the run.
- **Cost** is the `x-litellm-response-cost` header. Missing, empty, negative or
  unparseable counts as 0: "none reported", with no separate unknown state and
  no migration. A cost header with no `usage` body still records the cost.
- **Model** in attribution is the body's `model` when present, else
  `AI_MODEL`. For a LiteLLM alias that is usually the underlying model.

Key handling carries over: the key is only ever the `Authorization` header,
error bodies are redacted before they are cut, a network error never quotes
the underlying message, and the app's `redact` is a no-op when there is no key.

## Display

- `GET /api/ai/run` gains `provider` (`openrouter | litellm | null`). The Admin
  card says "through OpenRouter" or "through your LiteLLM proxy".
- `analyzerLabel` treats both `openrouter:` and `litellm:` as a model (shown by
  the last `/` segment); anything else, `claude_code` and null are Claude Code.
- The startup line is `AI: <OpenRouter|LiteLLM> <model>`.
- The playbook core calls `previous_automated_attempt` a "server-side (AI
  provider) attempt".

## Security

OpenRouter's ZDR request has no LiteLLM equivalent: the service can't see where
the proxy sends data or what it keeps. The README states that data handling and
cost reporting are the operator's responsibility with LiteLLM. Every other
property holds: no tools, a strict schema, the guardrails, the key confined to
the header.
