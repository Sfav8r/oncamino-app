# OnCamino AI Trip Pass (staging)

Replaces the earlier 60-day rule. Paul's rules, 12 Dec 2026:

| Rule | Where it's enforced |
|---|---|
| No pass for a trip that ends after its 12 months | `checkout` refuses it ("Buy it within 12 months of your finish date"); a payment that still arrives gets its pass and a `review` note, never lost |
| $30 once, for one saved Camino trip | `trippass.config.price_cents`; `grant_pass` checks the paid amount; one pass per `(user_id, trip_ref)` |
| Access from purchase until 14 days after the planned finish or 12 months after purchase, whichever is first | `trippass.expiry()`; `hard_max_at` is set once at purchase and never changes |
| Changing the same trip's dates doesn't reset usage or extend the 12 months | `update_finish` only moves `expires_at`, capped by `hard_max_at`; a second purchase for the same trip is refused |
| Camino questions only; off-topic declined and not counted; no bookings | topic check in `core.js` (`classify`), `GUIDE_RULES` in `ai.js`; declined requests are logged as `declined`, never counted |
| 150 answered questions, 10 full rebuilds (test values, configurable) | `trippass.config` (new passes copy the limits at purchase); `reserve` / `commit` / `release` with a row lock, so overlapping requests can't overspend |
| A rebuild only from the "Rebuild my whole plan" button, after confirming "This uses 1 of your N rebuilds"; counted only when the planner engine builds a real plan (server-side, `engine.js` + `oncamino-engine.js`) |  `ask` with `rebuild: true, confirm: true`; anything the AI thinks is a rebuild without the button is answered as a question |
| One-stage edits aren't rebuilds; failed replies and declined questions don't count | `kind: stage_edit` is counted as a question; `release` on any AI error, empty reply or a rebuild without a plan |
| Show what's left and warn before running out; no automatic overage | `status` returns what's left and warnings (≤ 15 questions, ≤ 2 rebuilds, ≤ 7 days); at 0 the Guide stops with "no extra charges" |
| Nothing unconfirmed shown as confirmed | `GUIDE_RULES` + `sources.json` (only places that confirmed charging/storage to OnCamino, with dates) |
| Emergencies go to SOS | a keyword rule before any AI call, plus the topic check; works with no pass and after expiry; never counted |
| Map, manual planner, saved itinerary, offline and SOS stay free | the pass gates only `trip-pass/ask`; nothing in the migration touches `public.*` |
| Enforced on the server | all writes through `security definer` functions callable only by the service role; the app can read only its own pass (RLS) |

## Decided 12 Dec (Paul: "Yes to all")
| Decision | Where |
|---|---|
| One travel companion shares the pass and its allowance; only the buyer changes dates, adds the companion or asks for a refund | `set_companion`, `find_pass`; `companion` action (by OnCamino account email) |
| 3 free questions per account before buying (none for rebuilds; none once someone has bought a pass) | `free_usage`, `reserve` free path; `config.free_questions` |
| Refund: before the trip's start date (Spain time) and fewer than 10 questions + rebuilds used; access ends at once | `request_refund`; Paul pays it back in the Stripe dashboard. Pending refunds: `select id, user_id, payment_ref, refund_requested_at from trippass.passes where refund_state = 'requested';` then set `refund_state = 'refunded'` |
| Buying: website (Stripe) first; Apple in-app purchase when the app is in the App Store (check Apple's current US rules on linking out to web purchases before launch) | `checkout` (Stripe test mode in staging) |
| Replies and every message in the user's language (en, es, de, fr, it, pt, ko); emergency words in those languages too | `messages.js`, `GUIDE_RULES` in `ai.js`, `EMERGENCY` / `EMERGENCY_KO` in `core.js` |
| Checkout asks for the start and finish dates | `checkout` (both required) |

## From the 60-day prototype (12 Dec)
Kept: a minimal trip snapshot for the AI (route, mode, stage towns, dates, km, nights; never names, booking references, payment data or live coordinates); the per-route cautions (Napoleon closures, Labruja, Minho crossings, Inglés Compostela); an 18-second timeout and incomplete-answer check; no prompt or answer text stored; the page design and the quick-topic buttons; OpenAI as an optional provider (`TP_PROVIDER=openai`, `OPENAI_API_KEY`, `TRIP_PASS_MODEL`).
Replaced: 60 days from first use (now: purchase to finish + 14 days, at most 12 months); topic-only requests (now: free questions, with off-topic declined and not counted); bearer codes (now: signed-in user + one saved trip); failed attempts counting (now: never counted); SQLite on a single server (now: Postgres functions in Supabase, row-locked).
Added: a rate limit (20 requests per pass in 10 minutes, configurable).

## Files
- `supabase/migrations/20261212_trip_pass.sql`: schema `trippass` (config, passes, events) and its functions.
- `supabase/functions/trip-pass/`: Edge Function. `core.js` (rules, no vendor code), `ai.js` (Anthropic calls, cost per model from `TP_PRICES`), `sig.js` (Stripe signature check), `index.ts` (Supabase wrapper), `sources.json`.
- `test/trip-pass.test.mjs`: tests on a real Postgres engine (PGlite).
- `public/`: the staging page (the staging planner sets `window.OC_TP` with the API URL, session token, trip id and trip snapshot).
- `supabase/functions/trip-pass/oncamino-engine.js`: copy of the engine build (engine branch); copy it again when the engine changes.
- `test/serve-local.mjs`: runs everything locally (real database rules, stand-in AI and Stripe test signatures) on http://127.0.0.1:8799.

## Test
```
npm install
node --test test/trip-pass.test.mjs
```

## Staging setup (not done yet: needs Paul's choice of staging project)
1. Create the staging database (a Supabase branch of `oncamino`, or a separate project) and apply the migration there. Never on production.
2. Deploy the `trip-pass` function there with JWT verification on, except for `/webhook` (Stripe can't send a user token).
3. Paul sets the secrets in the staging dashboard himself: `ANTHROPIC_API_KEY`, `STRIPE_SECRET_KEY` (must start `sk_test_`; the function refuses anything else), `STRIPE_WEBHOOK_SECRET` (from a Stripe **test-mode** webhook to `/trip-pass/webhook`), `TP_PRICES` (e.g. `{"claude-haiku-5-5":[1,5],"claude-sonnet-5-5":[3,15]}` in USD per million tokens), `TP_SITE_URL`.
4. Measure: `select kind, state, count(*), avg(cost_usd), sum(cost_usd) from trippass.events group by 1, 2;`
