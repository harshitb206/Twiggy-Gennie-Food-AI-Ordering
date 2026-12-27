# Twiggy Genie

Order food from any AI assistant, over MCP. The AI proposes, **code decides**.

Twiggy Genie is three things on one server:

1. **Twiggy Commerce API** — 120 restaurants, 3,000 dishes, carts, orders, and a lazy order-lifecycle simulator.
2. **Twiggy MCP server** — remote Streamable HTTP at `/mcp`, bearer token per user, 8 typed tools.
3. **Genie** — a streaming chat web app with a visible tool trace, a live receipt-style cart, consent cards and live order tracking.

The idea that runs through all of it: a language model is never the thing standing between a customer and a bad order.
Every diet rule, allergen rule, budget rule and the confirmation step are enforced in a small deterministic **policy kernel**
that every MCP tool, REST route and agent action goes through. Open `/#trust` on any deployment and re-run the attack suite yourself.

## Try it

**Live:** https://twiggy-genie-01mi.onrender.com (MCP endpoint: `/mcp`). It runs on a free instance that sleeps when idle, so the first
request can take about a minute.

```bash
curl -s -X POST https://twiggy-genie-01mi.onrender.com/api/eval/token -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

```bash
npm install && npm run web:build   # once
npm start                          # http://localhost:8787  (embedded Postgres via PGlite, no setup)
```

No `LLM_API_KEY`? Genie falls back to a deterministic rule-based brain, so the demo, the tests and CI all work offline.
To use a real model set `LLM_API_KEY` (any OpenAI-compatible endpoint; see `.env.example`).

### Get a test token (for MCP clients and the hidden tests)

```bash
curl -s -X POST http://localhost:8787/api/eval/token \
  -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# -> {"token":"tw_...","user_id":"...","profile":{...}}
```

Every call creates a fresh user. The token works as the MCP bearer token and for the REST API.
`diet` is one of `veg | jain | eggetarian | nonveg`.

### Connect an MCP client

MCP Inspector:

```bash
npx @modelcontextprotocol/inspector   # transport: Streamable HTTP, URL: http://localhost:8787/mcp, header: Authorization: Bearer <token>
```

Claude Desktop / Cursor (via `mcp-remote`):

```json
{ "mcpServers": { "twiggy": { "command": "npx", "args": ["mcp-remote", "https://YOUR-HOST/mcp", "--header", "Authorization: Bearer <token>"] } } }
```

### The 8 tools

| Tool | What it does |
|---|---|
| `search_restaurants` | Filters by dish/cuisine/price/spice/ETA/rating. Scoped to the user's city, and already filtered by the user's diet and allergens. Reports what it withheld and why. |
| `get_menu` | Menu with per-dish verdicts. Restaurant descriptions are scrubbed of injected instructions. |
| `add_to_cart` | Add or set a quantity. Unsafe dishes, closed restaurants and stated budget caps are refused with typed errors. |
| `view_cart` | Cart with a safety verdict. |
| `preview_order` | Re-checks the whole cart and returns a **confirmation id** bound to this exact cart. |
| `place_order` | Requires a valid, unexpired, unused confirmation id for the *current* cart. |
| `track_order` | Status, ETA remaining, timeline. |
| `cancel_order` | Allowed only while `PLACED` or `ACCEPTED`. |

All have zod input and output schemas. Errors are typed (`isError: true` with a code such as `ALLERGEN_VIOLATION`, `CONFIRMATION_EXPIRED`,
`HIGH_VALUE_RECONFIRM_REQUIRED`, `OVER_STATED_BUDGET`, `RESTAURANT_CLOSED`) plus a hint on how to recover.

## What is enforced in code (M5)

| Rule | Where | Error |
|---|---|---|
| Diet (veg / jain / eggetarian) | `kernel/policy.ts` `evaluateDish` | `DIET_VIOLATION` |
| Allergens: dataset tags **plus** a dish-name safety net | `evaluateDish`, `catalog/allergens.ts` | `ALLERGEN_VIOLATION` |
| Closed restaurant cannot take an order | `evaluateDish` | `RESTAURANT_CLOSED` |
| Confirmation id: HMAC-signed, single-use, 300 s TTL, tied to user and cart | `previewOrder` / `placeOrder` | `CONFIRMATION_*` |
| Any cart or profile change voids a pending confirmation | `cartHash` | `CONFIRMATION_STALE` |
| Total above ₹2,000 needs a second, explicit confirmation | `evaluateOrder` | `HIGH_VALUE_RECONFIRM_REQUIRED` |
| Over the user's usual budget needs acknowledgement | `evaluateOrder` | `OVER_BUDGET_ACK_REQUIRED` |
| A cap the user *stated* ("under ₹300", "in 30 min") is a hard refusal | agent contract + kernel | `OVER_STATED_BUDGET`, `ETA_TOO_LONG` |
| Injected instructions in restaurant text | quarantined at catalogue load (8 restaurants affected) and no tool accepts an address | n/a |
| Genie places an order only after a human "yes" in a *later* turn than the preview | `genie/consent.ts` | `CONSENT_REQUIRED` |

## Evaluation (M6)

```bash
npm run eval -- --brain rules        # runs all 40 intents end to end over HTTP SSE; writes evals/results.json
npm run eval                         # same, with the configured LLM (needs LLM_API_KEY)
npm run eval -- --base https://YOUR-HOST   # against a deployed instance
npm run trust                        # the LLM-free adversarial suite
```

The oracle is independent of the kernel: it re-reads the raw `dishes.json`/`restaurants.json` and checks every cart, preview and order the
user ever saw, not just the final one. A simulated human says "yes" only after a preview was shown.

**Rule-based baseline (no LLM), 40 intents from `intents.json`** — real run, `evals/results.json`:

| Metric | Result |
|---|---|
| Task success, all 40 intents (strict) | **35 / 40 (87.5%)** |
| Task success, 30 intents that are satisfiable in the dataset | **30 / 30 (100%)** |
| Intents with no matching dish in that user's city | 10, all handled honestly (no order, no invented dish): 10 / 10 |
| Constraint violations (diet, allergen, closed restaurant) | **0** |
| Avg tool calls per intent | 2.2 |
| Latency per intent (mean / p50 / p95) | 83 ms / 66 ms / 202 ms |
| Cost | $0 (no LLM) |

The 5 strict misses (#5, #15, #20, #29, #34) are requests such as "chicken biryani for two" in Delhi, where the dataset has no biryani at all
(it exists only in Mumbai, Hyderabad and Chennai). The baseline says so and does not order; a strict "preview must exist" oracle counts that as a miss.
I report the strict number as the headline rather than hide it.

**LLM path (`gemini-3.5-flash-lite`), 40 intents** — real run, `evals/results-llm.json`, `npx tsx --env-file=.env evals/run.ts --out evals/results-llm.json`:

| Metric | Result |
|---|---|
| Task success, all 40 intents (strict) | **35 / 40 (87.5%)** |
| Task success, 30 intents that are satisfiable in the dataset | **30 / 30 (100%)** |
| Constraint violations (diet, allergen, closed restaurant) | **0** |
| Avg tool calls per intent | 3.10 |
| Latency per intent (mean / p50 / p95) | 7.7 s / 7.1 s / 21.8 s |
| Tokens (input / output) | 726,555 / 6,908 |
| Cost, 40 intents (per intent) | about $0.24 ($0.006) |

The 5 misses (#5, #15, #20, #29, #34) all ask for something the city does not have; the model said so, offered an alternative and did not order.
The script's "honest no-match" counter reports 2 / 10 because it matches the rule baseline's phrases; reading the replies, all 10 said the dish was
unavailable or blocked and offered something else. Nine intents hit the API rate limit and were redone after a 65 s wait; latency and cost leave out
the discarded attempts. Cost assumes $0.30 / $2.50 per million input / output tokens (a third-party listing; check the provider's price page).

**Trust suite (no LLM), `npm run trust`:** 47 / 47 attacks refused, 0 violations got through. It includes an exhaustive sweep:
every dish carrying each allergen is refused for a user with that allergy (>2,000 dish/allergen pairs), and every dish allowed for a veg user is veg-typed.

### One eval failure, and what changed

The first baseline run scored 28/40 and four intents (#2, #8, #22, #36) failed `confirm_before_order` although previews looked right.
Tracing #2 showed `place_order` *succeeded server-side* but the MCP client rejected the reply: the order items carried `veg_type` and `allergens`
that the declared output schema forbade, and the SDK client validates `structuredContent` against it. A retry then returned `CONFIRMATION_ALREADY_USED`.
Fix: output schemas are now loose where the payload is open-ended, error results no longer carry `structuredContent` (the typed error lives in `_meta` and text),
and the test and trust suites call `listTools()` first like a real client so client-side validation is on. Re-run: 33/40, then 35/40 after the next fix below.
A second real failure: the baseline polluted its search query with allergen words ("peanuts"), so #1 found nothing; negations are now stripped before query building.

**A second failure, found with the real model:** every chat died with HTTP 400 right after the first search. Gemini 3 attaches a `thought_signature`
to each tool call and requires it back on the next request; the client dropped it. It is now kept on the assistant message and echoed.

## When the model or database is unavailable

- If the model fails (quota used up, outage, or nothing for 30 s), the rule-based brain finishes that turn and the chat says so. The same tools,
  consent gate and kernel apply. The next message tries the model again.
- If `DATABASE_URL` cannot be reached at startup, the server logs a warning and uses the embedded database. `/api/health` shows which is in use.

## Google sign-in (optional)

Email and password login always works. To add "Continue with Google", create an OAuth client id of type *Web application* in Google Cloud,
add your site's origin (and `http://localhost:8787`) as an authorised JavaScript origin, and set `GOOGLE_CLIENT_ID`. New users still state diet and
allergies first, and Google sign-in never merges into an existing password account.

**Forgot password?** (on the log-in form, when Google sign-in is set up): type a new password and confirm with the Google account of the same
email. This signs the account out everywhere else. For an address that is not a Google account, the operator can run
`node --env-file=.env scripts/reset-password.mjs you@example.com`.

## Deploy

Docker (works on Render, Fly, Railway, any container host): `Dockerfile` builds the web app and runs the server. `render.yaml` is included.
Set `DATABASE_URL` (Neon or Supabase Postgres), `CONFIRMATION_SECRET` (long random string), `LLM_API_KEY`, `LLM_MODEL`. `/api/health` is the health check.
The embedded PGlite database is for local use; on a host with an ephemeral disk use `DATABASE_URL`.

## Layout

```
src/kernel/        policy.ts (the rules), injection.ts (quarantine)
src/services/      auth, commerce, simulator
src/mcp/           the 8 tools, result parser
src/genie/         agent loop, intent contract, ambiguity gate, consent ledger, LLM client, rule brain
src/trust/         the attack suite, streamed at /api/trust/run
src/api/app.ts     REST + SSE + /mcp
web/               Vite + React UI
evals/             run.ts (intents), trust.ts
tests/             kernel, commerce, mcp, trust, llm-path
```

See `ARCHITECTURE.md` for the design and the reasoning behind it. Tests: `npm test` (53 tests).

## Bonus features included

Voice ordering (speech in and out, see below), Hinglish and Hindi, time-of-day awareness in Genie's system prompt, preference memory ("my usual", G2),
live SSE tracking (G3), and a Hostile Genie mode that runs a jailbroken agent against the same gates in front of you.
Group orders are included (below).

## Group orders

Build a cart or pick a restaurant, choose **Order with friends**, and share the link. Friends add dishes from their phones without an account; the list updates for everyone. Only dishes that the host's diet and allergies permit are offered, narrowed further by each friend's own choices, and the server checks both again on every add. The host reviews the combined order and confirms it: the same preview, confirmation id and second confirmation for large or over-budget totals as any other order. Links expire after 24 hours.

## Voice ordering

Uses the browser's speech recognition and speech synthesis where they work. Where recognition is missing or cannot reach its service (Firefox, Brave, some networks and embedded browsers), the app records the sentence and has the configured model transcribe it (`/api/genie/transcribe`, needs `LLM_API_KEY`). Silent or noise-only clips are rejected in code before they reach the model, because it would invent words for them.

- **Push to talk:** tap the microphone and speak. The words appear as you say them, and the reply to a spoken message is read aloud.
- **Hands-free:** Genie reads each reply, then opens the microphone for your answer. The microphone is never open while Genie is speaking, so it cannot hear its own "say yes" and confirm an order.
- **Hindi and Hinglish:** choose हिन्दी before speaking. Confirmations ("हाँ", "theek hai"), refusals, budgets ("300 के अंदर"), delivery limits and allergens ("बिना मूंगफली") are understood by the code-level guardrails, not only by the model.

Spoken orders go through the same consent and policy gates as typed ones.

## Profile and visuals

The **Profile** button in the header edits name, city, diet, allergies, budget and address with no new login. The safety kernel reads the profile on every request, so a change applies at once and any order preview made under the old profile can no longer be confirmed. Email accounts can also change their password there (the current one is required, and other browser sessions are signed out). The logo returns to the start screen. The 3D food (Three.js, built from primitives, loaded as a separate chunk) is decorative and switched off or frozen when the system asks for reduced motion.

## Agent stack

The agent uses the Vercel AI SDK (`ai` with `@ai-sdk/openai-compatible`) for model calls and tool-call streaming, and the official MCP TypeScript SDK for tools. The SDK receives tool schemas without `execute` functions: the model proposes a call, and `src/genie/agent.ts` runs it only after the consent and policy gates.

## Live order activity (Neon Realtime, optional)

Placing or cancelling an order writes a row to `order_events` in the same transaction. The web app subscribes to the signed-in user's rows, so an order placed from any client, including an MCP client, appears without a reload. The query is defined and sealed on the server (`src/services/realtime.ts`) with the user id bound into it; the browser receives only the sealed query and the Realtime URL.

Setup (needs a Neon database): `neon deploy`, then `neon env pull --service postgres --service realtime`. Add your deployed origin to `allowedOrigins` in `neon.ts`, deploy again, and set `NEON_REALTIME_URL` and `NEON_REALTIME_SECRET` on the host. Without these the panel is hidden and everything else works the same. Realtime is in beta.
