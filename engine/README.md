# OnCamino planner engine

The trip planner's logic as one plain JavaScript module, with no browser or WordPress code, so it can be tested in seconds.

- `src/route.js`: route data (stops, km, climbs, beds, seasons) from `data/route-frances.json`, a snapshot of the live map's data.
- `src/plan.js`: a plan is a list of nights. Each button is one **edit** (`nightPlus`, `nightMinus`, `restDay`, `stopSooner`, `goFurther`, `stopAt`). An edit never rebuilds the trip: it changes its own day, re-splits only the days up to the next booked night (evenly, keeping rest nights), and keeps everything else.
- `check()`: the one rule. A change is refused, and the plan left as it was, if a day becomes new-or-longer and over the limit, a booked night moves, a rest night disappears, or the days stop being in order.

Run the tests: `npm test` (Node 18+). They build hundreds of plans in every mode, pace and season, add bookings, and try every edit on every day, checking the rules each time.
