# 0021 · Geocoding under the geocoder's usage policy, not robots.txt

**Context.** M4.1 asks for `engine geocode` on Nominatim, so in-person events get a pin on
the map (M4.2, gate: 30+ geocoded events with correct pins). `02` §7 says the engine respects
`robots.txt`, and `nominatim.openstreetmap.org/robots.txt` disallows `/search` for every user
agent. So do Photon (komoot), OpenCage and geocode.maps.co, checked 2026-11-28: public
geocoders keep crawlers off their result pages and let programs in under a written usage
policy instead. Nominatim's policy allows an application at no more than one request a second,
with a User-Agent naming it, results cached, no bulk or systematic queries, and
"© OpenStreetMap contributors" shown where results are displayed. Our sources carry no
coordinates: Bevy's event pages (most in-person events) give a venue name and address only.

On 2026-11-28 production has 8 in-person events with an address. Some name only the city
("kano", "Port Harcourt"), which must not become a pin: a pin at the city centre would be a
guess.

**Options.**

- **A. Nominatim under its usage policy.** `robots.txt` still governs every source we read;
  a geocoding API is called under its own published terms, named in code (one host), never
  faster than one request a second, with our User-Agent, and each address looked up once
  (a found or not-found result is kept until the address changes). A result is used only when
  it lies within 30 km of the city the item names and is more precise than the city itself;
  otherwise the event stays in the list without a pin. The map credits OpenStreetMap, as the
  OpenFreeMap tiles already require.
- **B. Pins by hand only.** The maintainer enters latitude and longitude in `/admin`. No
  outside calls; about one pin per in-person event, which is a few a week today and 30 for
  the gate.
- **C. Host a geocoder.** Nominatim or Photon with Nigeria's extract on our own machine. No
  policy question, but a server to run, which the budget (`09`) has no room for.

**Recommendation.** A, with B as the override (built either way: a maintainer's pin is never
replaced by the engine). The volume is a handful of new addresses a day, far inside the
policy, and the 30 km and better-than-city checks keep a wrong pin off the map. `02` §7
would gain one sentence: APIs we call under a published usage policy follow that policy.

**Decision.** A, accepted by the maintainer on 2026-11-28.

**Consequences, if A is accepted.** `engine geocode` runs after each engine run, capped per
run. How many addresses it places is measured on production's before the map is built; if it
places too few, B carries the gate.

**Status.** Accepted

**Date.** 2026-11-28
