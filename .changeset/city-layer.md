---
'@masia-media-lab/spec': minor
'@masia-media-lab/studio-tools': minor
---

The spec describes and validates a `city` layer: a procedural generator with a seed, the length of a flight (1 to 20 s), a hold, two near-stops
and a final drift, checked like any generator, with one rule across the values (the holds must leave half of the flight to fly out
in) and a warning when a layer plays past the end of its flight. `cityFlightSet` is the op and `studio_city_flight_set` the tool
that change a flight, with a preview before the write; `NOT_CITY` is the refusal for a layer that has no flight. These packages only
describe and check the layer: drawing it takes the player and city packages of the source repository, which are not published.
