# Data card: paired control frames

Format `masia-media-lab/paired-control` version 1. 4 clips, 64 frames, 256x144 at 24 fps, 6.37 MiB.
Manifest sha256 `0f482f679389ce6168c27c26d30d39830fa61593309a661ad18b38f85be68643`.

## What it is

Clips of a moving camera through procedurally generated worlds. Every frame comes as a set of five things that were drawn
from the same geometry in the same instant: the clean frame, its depth in metres, its surface normals, an object mask, and
the camera (intrinsics and extrinsics). It is meant as paired data: control signal in, clean frame out, or the reverse.

| | |
|---|---|
| clips per world | city 2, island 2 |
| shots | drift 2, truck 2 |
| frames per clip | 16 (0.625 s) |
| size | 256x144 |
| renderer | Chromium 148.0.7778.96, software GL (ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver)) |

## How it was made

- Each clip builds its own world from its own seed, derived from the dataset seed, the world and the clip index (`meta.json` `seeds`).
- Each clip draws its camera path from a seeded stream of its own: a shot kind (orbit, dolly, truck, pan, drift) around a
  subject the world picks. A path is accepted only if every frame's eye, and the eye's whole route between frames, keeps
  the world's clearance margin from all geometry; otherwise the next path is drawn from the same stream (`meta.json` `path`).
- The page draws the clean frame and, in one more pass over the same objects, depth, normal and object id per pixel. The
  frame is antialiased; the three control signals are not, so a mask pixel is exactly one id.
- No noise, blur, compression or lens distortion is added. The frames are PNG, lossless.

## Layout

```
manifest.jsonl              one JSON line per clip: seeds, shot, size, bytes, sha256 of its meta.json
DATACARD.md                 this card
<clip>/frames/0000.png      clean frame
<clip>/depth/0000.png       depth
<clip>/normals/0000.png     normals
<clip>/masks/0000.png       object ids
<clip>/camera.json          intrinsics, and per frame: near, far, eye, target, up, K, worldToCamera, cameraToWorld
<clip>/meta.json            seeds, world parameters, the camera path, renderer, legend, encodings, sha256 of every file
```

## Reading the files

- **frames**: 8-bit sRGB RGB PNG: the frame exactly as the renderer drew it (antialiased), its alpha (255 everywhere) dropped.
- **depth**: 16-bit grey PNG, one sample per pixel; metres; eye-space depth (distance along the camera's -Z axis, not along the ray), log-encoded between that frame's own near and far.
  Decode: `z = near * (far / near) ** ((code - 1) / 65534); near and far are per frame in camera.json`. code 0: no solid geometry (sky), never a surface on the eye.
- **normals**: 8-bit RGB PNG; view-space unit normal (same axes as the camera: +X right, +Y up, +Z towards the viewer), the normal the frame was shaded with. Decode: `component = (code - 128) / 127`. code 128 in all three channels: the zero vector.
- **masks**: 8-bit indexed PNG, drawn without antialiasing: one pixel is exactly one id; the palette INDEX of a pixel is its object id in the world's legend (meta.json); the palette colours are only for viewing. id 0 (sky).

Depth, normals and masks cover exactly the same pixels: a pixel has depth if and only if its normal is not the zero vector
and its id is not 0.

### Camera

- **world**: right-handed, +Y up, metres.
- **view**: right-handed; the camera sits at the origin looking down -Z, +X right, +Y up (the OpenGL convention); a point in front has negative z and depth stores -z.
- **worldToCamera**: 4x4, 16 numbers COLUMN-major (m[col * 4 + row]); p_view = M * p_world for a column vector p.
- **cameraToWorld**: the inverse of worldToCamera, also column-major; its last column is the eye.
- **pixels**: x right from the left edge, y DOWN from the top edge; the centre of pixel (x, y) is at (x + 0.5, y + 0.5).
- **intrinsics**: pinhole: fx = fy = focalPx, principal point (cx, cy) at the image centre, no skew, no distortion.
- **toOpenCV**: flip the Y and Z axes of view space: R_cv = diag(1, -1, -1) * R_gl, t_cv = diag(1, -1, -1) * t_gl.

### Object ids

**city**: object classes: every pixel of a body carries its class id, and bodies of one class share it (all homes are 7). No solid surface moves; the aurora curtains change with time, and they are not solid (id 0, no depth).

| id | name | colour | what |
|---|---|---|---|
| 0 | sky | `#000000` | nothing solid: sky gradient, stars, aurora curtains, membrane |
| 1 | skin | `#1b7f4b` | the city sphere's panels, and the lit mint panels over them |
| 2 | gatePad | `#7a5230` | the pad where a gate avenue starts on the skin |
| 3 | avenue | `#e8531f` | a straight tube out along one direction |
| 4 | hoop | `#3aa0e0` | a strut between two neighbouring nodes of a layer |
| 5 | disc | `#f0c419` | one of the three discs of a node (transport, life, cradles) |
| 6 | blob | `#8e44ad` | one blob standing for a far grono |
| 7 | home | `#ecf0f1` | a home sphere, settled or dark |
| 8 | heart | `#e91e8c` | the Masia sphere, the heart of the hero grono |
| 9 | ember | `#00e5d0` | the glowing cap on the Masia sphere |

**island**: land-cover zones of one continuous surface: a border between two land ids is a change of what the ground is called, not an edge in the geometry; only sky, sea and land borders are edges. Nothing moves: the ground and the sea are still.

| id | name | colour | what |
|---|---|---|---|
| 0 | sky | `#000000` | nothing solid: the sky, and the sea beyond the far plane |
| 1 | sea | `#1f5a9c` | the water plane, 5 m above the datum |
| 2 | shore | `#e3d28f` | land on the coast ramp (within 1.5 km of the sea) and the cells the coast mask cuts through |
| 3 | broadleaf | `#4f9a3c` | forest mode broadleaf: the cold field is below 0.2 |
| 4 | mixed | `#2f7a55` | forest mode mixed: the cold field is 0.2 to 0.55 |
| 5 | conifer | `#1c4a3a` | forest mode conifer: the cold field is 0.55 to 0.9 |
| 6 | bare | `#b3a9a0` | forest mode bare: the cold field is 0.9 or more, above or beyond the tree line |
| 7 | seam | `#e8531f` | the cells the seam meter scores: a band on the seam centre line, away from the coast |

## Limits

- **These are not photographs.** Both worlds are stylised and procedural: a city of spheres, tubes and discs in space,
  and an island terrain with flat-coloured land cover. A model trained only on this will learn these looks, not the world's.
- The scenes are static. Only the camera moves; there are no moving objects, people, weather or changing light.
- The island's ids are land-cover zones on one continuous ground, not object silhouettes: a border between two land ids
  is not an edge in the geometry.
- The city's id 0 covers the sky, the stars, the aurora curtains and the membrane: they are drawn in the frame but have no
  depth, normal or id of their own.
- The frames are clean: no sensor noise, no motion blur, no depth of field, no distortion, no compression artefacts.
- Depth is quantised to 16 bits on a log scale between each frame's own near and far plane: a relative step of
  ln(far / near) / 65534, about 1e-4.

## License

MIT, the same as the code that made it. See the repository's LICENSE.

## Reproduce

From the repository root, after `pnpm install` and `pnpm exec playwright install chromium`:

```sh
pnpm --filter @masia-media-lab/dataset gen -- --world city,island --clips 2 --seed 1 --frames 16 --size 256x144 --out <dir>
pnpm --filter @masia-media-lab/dataset verify -- <dir>
```

Byte for byte needs the same renderer and the same compressor: Chromium 148.0.7778.96 on software GL (SwiftShader), and
Node's zlib 1.3.1-e00f703. With them, `manifest.jsonl` has the sha256 above. Another browser build or GPU draws
frames that differ in a few low bits; another zlib packs the same pixels into other bytes.

## What `verify` checks

- the hash chain: this card names the manifest's sha256, each manifest line its `meta.json`'s, each `meta.json` every file's; no file is missing or extra;
- every image has the size, bit depth and colour type stated here, and the mask palette is the legend's;
- the camera: every matrix is rigid, cameraToWorld is the inverse of worldToCamera, the eye and target match the matrix,
  the intrinsics match the field of view, and every eye and target is the one the seeded path in `meta.json` gives;
- coverage: depth, normals and masks cover the same pixels, normals are unit length, ids are in the legend;
- depth against the camera: every pixel inside a surface in frame k is lifted to 3D through its depth and camera k and
  projected into frame k + 1; where it lands inside one surface again, the depth frame k + 1 holds there (1/z blended
  between the four nearest pixel centres) must be the depth the cameras predict. Every pair of frames needs
  95 % of those pixels within 0.002 relative error and a median error of 0.0005 or less;
  the worst pair of 24 clean clips measured 98.7 % and 0.00013.
  Nothing solid moves in either world, so every covered pixel is a static one.
