---
'@masia-media-lab/spec': minor
---

An image or video layer can be cut out: `key: 'luma'` makes black see-through (each pixel as visible as its brightest channel), and
`mask` shows it only through a picture (`src`) or a soft disc (`circle`); `validate` refuses a key or a mask on another kind and a mask
with both or neither (`layer-mask`). A new `highway` generator draws the paint on a road in perspective and the light of a ball that
flies off it, and `highway.ts` exports the left-turn jam it comes from as plain functions of time (`makeHighway`, `highwayAt`,
`highwayTimes`, `highwayMarks`, `highwayBoltAt` and the rest).
