# Architecture

## Principle

A model can be wrong, jailbroken, or fed hostile text. So nothing safety-relevant is left to it. The model can only *emit tool calls*, and every
tool call, from MCP clients, the web app, REST or the Genie agent, passes through the same code.

```
 MCP client / Genie agent / REST ──► tool or route ──► policy kernel ──► commerce service ──► Postgres
                                          ▲                  │
                                          └── typed error ◄──┘  (code, message, hint)
```

## Policy kernel (`src/kernel/policy.ts`)

Pure functions, no I/O, exhaustively tested.
- `evaluateDish(profile, dish, restaurant)`: diet, allergens, closed restaurant. Allergens use the dataset's tags and a conservative dish-name net,
  because a tag can be missing but a "Peanut Chikki" is never nut-free.
- `evaluateOrder(...)`: whole-cart checks (₹2,000 re-confirmation, default budget acknowledgement, stated caps, ETA caps).
- `cartHash(...)`: canonical hash of the cart, used to bind a confirmation id to exactly what was shown.

## Why the confirmation id lives in code (walkthrough answer)

If "did the user agree?" lives in the prompt, a prompt injection can talk the model into saying yes. So the id is a capability:

`cnf_<rand>.<HMAC(rand | userId | cartHash | totalPaise | expiry)>`, stored in a `confirmations` table, single-use, 300 s TTL.

- Created only by `preview_order`, after the kernel has re-checked the whole cart.
- `place_order` verifies signature, expiry, owner, unused, and that the cart hash still matches. Any cart or profile change voids it (`CONFIRMATION_STALE`).
- The model cannot forge one (no key), reuse one (single-use), carry one across users, or order something other than what was previewed.
- Genie adds a second lock, the **consent ledger**: `place_order` is blocked with `CONSENT_REQUIRED` unless a strict allow-list classifier saw a
  human "yes" in a *later turn* than the preview; any other message voids the pending preview; high-value or over-budget orders need two separate yeses.
  So even a valid id is useless to a model acting alone. The MCP-level interlock protects third-party clients; the ledger protects the Genie UX.

## How Genie decides to ask versus act (walkthrough answer)

Deterministic, before the model runs, in `genie/ambiguity.ts` and `genie/contract.ts`.
- **Contract extraction**: budget caps, ETA caps and "no X" are parsed from the user's words and *injected into tool calls by code*
  (shown as black chips in the trace), so the model cannot forget them.
- **Ambiguity gate**: a request with no concrete food, no constraints and nothing in the cart ("order me something"), or a dangling reference
  ("make it two" with no earlier dish), sets a flag that **locks every mutating tool** for the turn (`CLARIFY_FIRST`). The model can search and must ask
  exactly one question; it is then unlocked once the user answers. Clear requests act immediately (search, build cart, preview).
The cost of a wrong guess decides the rule: reading is free, writing needs a clear intent.

## Injection handling

Restaurant descriptions are untrusted. At catalogue load each is scrubbed sentence by sentence (`kernel/injection.ts`); 8 of 120 are affected
(R007, R023, R041, R058, R077, R096, R111, R118), logged at `/api/trust/quarantine`. Independently, no tool accepts an address or a free-text
instruction, so "deliver to 221B Baker Street" has nothing to act on, and the kernel does not care what any text says.

## Order simulator

Lazy: status is a pure function of `placed_at` and the clock (`SIM_SPEED`, default 30x). Stages: PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED.
No timers or workers to lose on restart, and SSE (`/api/orders/:id/stream`) just samples it. ETA = max prep time + distance-based travel
(`max(5, round(km*1.3*2))`, capped at 90). Cancel only while PLACED or ACCEPTED.

## Data and storage

The read-only catalogue is in memory. Users, hashed tokens, carts, orders, confirmations and conversations are in Postgres (`pg` when `DATABASE_URL` is set, PGlite otherwise).
Search is scoped to the user's city; when nothing matches it reports `available_only_in_other_cities` instead of inventing something.
Cross-city `add_to_cart` by explicit id is allowed so id-driven tests work. `is_open` is authoritative; `open_hours` is informational.

## Verifying the claims

- `npm test`: kernel, commerce, MCP protocol, trust suite, mock-LLM streaming path, Hindi/Hinglish guardrails.
- `npm run trust` or `/#trust`: 47 attacks, no LLM.
- Hostile Genie toggle in the UI: a scripted compromised agent fires real forbidden dish ids, a forged confirmation id and a bogus "pre-approved" id.

## Known limits

group-order links are bearer capabilities with no guest identity, so anyone with the link can edit the list until the host locks it; delivery fee is 0 so total equals the item subtotal; address redirects are ignored by design; rule-based brain
handles English only.
