// The looks of the beauty pass, shared by the bake (render.mjs), the control pack (control.ts), the page and the viewer.
// A look changes how the beauty frame is lit and coloured and nothing else: geometry, ids, depth and normals are the same under
// every look (README, "Looks").
//
//   default   the stylised night-forge look the film used: key, rim and fill, a sky, stars, an aurora, a fresnel membrane
//   vacuum    one Sun, no ambient light, no sky, no haze: what a deterministic rasteriser can do towards a photograph taken in space
export const LOOKS = ['default', 'vacuum'];
export const DEFAULT_LOOK = 'default';

/** Whether `text` names a look. The viewer reads its URL parameter with this and falls back to the default on anything else. */
export const isLook = (text) => typeof text === 'string' && LOOKS.includes(text);

/** The look `text` names; anything else is an error, which is what a command line wants (`--look vacuum`). */
export function parseLook(text) {
  if (isLook(text)) return text;
  throw new Error(`--look wants ${LOOKS.join(' or ')}, not "${String(text)}"`);
}
