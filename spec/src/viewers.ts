/**
 * Viewers: where a person can look around a layer's world instead of watching the film's one camera.
 *
 * Two places declare one, and both are data:
 *
 *  - an engine package, in its own package.json under `mediaLab.viewer` ({@link PackageViewerSchema}). The editor reads the
 *    workspace's package.json files and serves every viewer it finds; adding a viewer is adding the declaration, the editor's
 *    code has no list of them. `three`: a page the package builds (`build` writes `dist/viewer/`), for the layers of the
 *    `generators` it names, published on the lab's site under `pages` when it is. `blender`: a package that renders the named
 *    `scenes` in Blender, one frame on request, for layers whose viewer is that scene.
 *  - a layer, in the film ({@link LayerViewerSchema}): a viewer of that one layer. `three` is a page, either `url` (http or
 *    https, opened in a new tab, never inside the editor) or `dir` (a folder inside the film's own folder, served by the editor
 *    in a sandbox); `blender` names a Blender scene and, in `path`, the data artifact of the scene that holds the camera path
 *    to render (flight keys in the film world's frame: km, +X east, +Y up, -Z north, the frame of island/flights/film.json).
 */
import { z } from 'zod';

/** The key a package.json keeps the lab's own declarations under. */
export const LAB_MANIFEST_KEY = 'mediaLab';

export const VIEWER_KINDS = ['three', 'blender'] as const;
export type ViewerKind = (typeof VIEWER_KINDS)[number];

const id = z.string().regex(/^[a-z][a-z0-9-]*$/, 'a lower-case id: letters, digits and "-"');

/** A relative path of plain names (no `.` or `..`, no leading `/`, no drive, no backslash); a trailing `/` is allowed. */
const PLAIN_PATH = /^[A-Za-z0-9_][A-Za-z0-9._-]*(\/[A-Za-z0-9_][A-Za-z0-9._-]*)*\/?$/;
export const isPlainRelativePath = (p: string): boolean => p.length <= 200 && PLAIN_PATH.test(p) && !p.split('/').some((s) => s === '..' || s === '.');
const relPath = z.string().refine(isPlainRelativePath, 'a relative path of plain names inside the folder (no "..", no leading "/")');

/** An http or https address, without a user name or password in it. Anything else (javascript:, data:, file:) is refused. */
export function isWebUrl(s: string): boolean {
  if (s.length > 2000) return false;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return false;
  }
  return (u.protocol === 'http:' || u.protocol === 'https:') && u.username === '' && u.password === '';
}
const webUrl = z.string().refine(isWebUrl, 'an http or https address');

// ── a package's viewer: package.json `mediaLab.viewer` ────────────────────────────────────────────────────────────

export const PackageThreeViewerSchema = z.object({
  kind: z.literal('three'),
  /** The build script, relative to the package folder; it writes `dist/viewer/` (relative paths inside, so any prefix works). */
  build: relPath,
  /** The layer generators this viewer shows (a scene's engine layer links here). */
  generators: z.array(id).min(1),
  /** The folder of the lab's published site that holds a copy, when there is one (site/ builds it from the same folder). */
  pages: relPath.optional(),
  /**
   * The Blender scenes whose world this viewer flies at full scale, each with its page in `dist/viewer/` (e.g. island ->
   * world.html): a layer whose own viewer is that Blender scene links there, and the page's "Save to scene" gives the layer the
   * camera path (km, the film world's frame) through `studio_viewer_set`.
   */
  explores: z.record(id, z.string().regex(/^[a-z][a-z0-9-]*\.html$/, 'a page of the viewer, such as world.html')).optional(),
}).strict();

export const PackageBlenderViewerSchema = z.object({
  kind: z.literal('blender'),
  /** The Blender scenes this package renders (its `scene/<id>.json`); a layer's blender viewer names one. */
  scenes: z.array(id).min(1),
  /** The layer generators whose layers a Blender scene here can stand in for. */
  generators: z.array(id).min(1),
  /** The module (relative to the package) that renders one preview frame: it exports `frameReadiness` and `renderFrame`. */
  frame: relPath,
}).strict();

export const PackageViewerSchema = z.discriminatedUnion('kind', [PackageThreeViewerSchema, PackageBlenderViewerSchema]);
export type PackageViewer = z.infer<typeof PackageViewerSchema>;

/** A package.json's viewer declaration, checked: undefined when it declares none, an Error that says what is wrong otherwise. */
export function packageViewerOf(manifest: unknown): PackageViewer | undefined | Error {
  if (typeof manifest !== 'object' || manifest === null) return undefined;
  const lab = (manifest as Record<string, unknown>)[LAB_MANIFEST_KEY];
  if (lab === undefined) return undefined;
  if (typeof lab !== 'object' || lab === null) return new Error(`"${LAB_MANIFEST_KEY}" must be an object`);
  const v = (lab as Record<string, unknown>).viewer;
  if (v === undefined) return undefined;
  const r = PackageViewerSchema.safeParse(v);
  return r.success ? r.data : new Error(`"${LAB_MANIFEST_KEY}.viewer": ${r.error.issues.map((i) => `${i.path.join('.') || '(root)'} ${i.message}`).join('; ')}`);
}

// ── a layer's viewer: the film ────────────────────────────────────────────────────────────────────────────────────

export const LayerThreeViewerSchema = z.object({
  kind: z.literal('three'),
  /** A published page (http or https). The editor opens it in a new tab with rel=noopener; it never frames it. */
  url: webUrl.optional(),
  /** A folder inside the film's own folder, holding an index.html; the editor serves it sandboxed (no access to the editor). */
  dir: relPath.optional(),
}).strict();

export const LayerBlenderViewerSchema = z.object({
  kind: z.literal('blender'),
  /** The Blender scene that stands in for this layer (one a package declares, e.g. `island`). */
  scene: id,
  /** The id of the scene's data artifact holding the camera path (flight keys, film world frame); none: the film's own flight. */
  path: z.string().min(1).max(120).optional(),
}).strict();

export const LayerViewerSchema = z.discriminatedUnion('kind', [LayerThreeViewerSchema, LayerBlenderViewerSchema]).superRefine((v, ctx) => {
  if (v.kind === 'three' && (v.url === undefined) === (v.dir === undefined)) {
    ctx.addIssue({ code: 'custom', message: 'a three viewer has exactly one of url (a published page) or dir (a folder inside the film\'s folder)' });
  }
});
export type LayerViewer = z.infer<typeof LayerViewerSchema>;
