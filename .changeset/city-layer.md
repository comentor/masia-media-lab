---
'@masia-media-lab/spec': minor
'@masia-media-lab/studio-tools': minor
---

A procedural layer can draw a 3D city: the `city` generator (seed, flight length, hold, the two stops and the final drift),
checked like any generator, with one rule across the values (the holds must leave half of the flight to fly out in) and a
warning when a layer plays past the end of its flight. `cityFlightSet` is the op and `studio_city_flight_set` the tool that change
a flight, with a preview before the write; `NOT_CITY` is the refusal for a layer that has no flight. `studio-tools` has 19 tools now.
