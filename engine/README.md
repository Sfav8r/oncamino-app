# OnCamino planner engine

The trip planner's logic as one plain JavaScript module, with no browser or WordPress code, so it can be tested in seconds.

- `src/route.js`: route data (stops, km, climbs, beds, seasons) from `data/route-frances.json`, a snapshot of the live map's data.
- `src/plan.js`: a plan is a list of nights. Each button is one **edit** (`nightPlus`, `nightMinus`, `restDay`, `stopSooner`, `goFurther`, `stopAt`). An edit never rebuilds the trip: it changes its own day, re-splits only the days up to the next booked night (evenly, keeping rest nights), and keeps everything else.
- `check()`: the one rule. A change is refused, and the plan left as it was, if a day becomes new-or-longer and over the limit, a booked night moves, a rest night disappears, or the days stop being in order.

Run the tests: `npm test` (Node 18+). They build hundreds of plans in every mode, pace and season, add bookings, and try every edit on every day, checking the rules each time.

## Open cases from testing

`test/cases.test.js` holds the testing team's open cases (E1–E33, D1–D7, T1–T9), one test per case,
named by its ID. Each checks the rule the bug broke across the same kind of plan. Cases that need data
the engine doesn't have yet (road km, charging, town pages, Find a bed records) are listed as `todo`.

New in the engine for these cases: `settings()` (battery or pace change without a rebuild),
`fitBookings()` ("Keep my booked nights"), move-booking offers on refusals (`detail.offer`),
`stopOptions()`, `describe()` (the change message, built only from the two plans), and a bike limit
by pace that counts climbing.

## Saved plans and road km

`fromSaved(route, saved, road)` takes over a plan saved by the live planner (planner2 `ocPlan2`) from its
own day list, so nothing is rebuilt: same stops, nights, dates and bookings. Tested against a live saved
road plan: all 21 days match the page, stop for stop and km for km.

`data/route-frances.json` now has `road`: road km per place from the site's road line (BRouter on
OpenStreetMap), matched the same way as the live planner. With road riding on, bikes use these km,
and Saint-Jean to Roncesvalles uses the Valcarlos road.

Fresh plans are not copied from the live planner on purpose: its builder makes days the testers
flagged (E24, E26). Existing trips keep their days through `fromSaved`.

## Fixed scenarios

`test/scenarios.json` holds the testing team's fixed scenarios: the four personas (M1–M4) with their
bookings on exact nights, and the twelve stretch testers (A–F, walker plus bike or e-bike). Full persona
rounds score exactly these plans. `test/scenarios.test.js` builds each one, places the bookings, then
tries every edit on every day and checks the general rules after each: no new or longer day over the
limit, bookings on their dates, rest nights kept or named, a message that matches the result, the same
plan after a reload, no silent no-op, and one distance per day.
