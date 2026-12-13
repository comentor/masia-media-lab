/**
 * The ComfyUI graph and the request that carries it through gen's local provider (dialect `comfy`).
 *
 * The graph is `workflows/wan22-fun-control-5b.json` in ComfyUI's API format, with `{{placeholders}}` where a value belongs. The provider
 * fills them (gen/src/providers/localGpu.ts `fillWorkflow`): a seed stays a number, and the two input files are uploaded first and
 * their stored names put where `{{ref_image}}` and `{{control_video}}` stand. What the graph does:
 *
 *   text encoders  umt5 (CLIPLoader, type wan): the prompt and the negative prompt
 *   Wan22FunControlToVideo   the reference first frame (LoadImage) and the control video (LoadVideo -> GetVideoComponents), the
 *                  VAE, the size and the length: it makes the conditioning and the empty latent
 *   UNETLoader -> ModelSamplingSD3   the Wan 2.2 Fun Control 5B weights, shift 8
 *   KSampler       seed, steps, cfg, euler / simple, denoise 1
 *   VAEDecode -> SaveImage   a PNG per frame, which the provider fetches in order
 *
 * A live ComfyUI accepted this graph once and ran it to success (neural/README.md, "First live run"); the request is tested against
 * the fake worker in gen.
 *
 * With `--init beauty --denoise x` the sampler starts from the window's beauty frames instead of an empty latent and denoises only
 * the share x of the way (`withBeautyInit`): the same graph with three more nodes of ComfyUI's core and a third uploaded file. That
 * variant has not been run against a live ComfyUI.
 */
import { readFile } from 'node:fs/promises';
import type { Artifact, GenRequest, Json } from '@masia-media-lab/gen';

export const MODEL_FILES = {
  unet: 'wan2.2_fun_control_5B_bf16.safetensors',
  clip: 'umt5_xxl_fp8_e4m3fn_scaled.safetensors',
  vae: 'wan2.2_vae.safetensors',
} as const;

export const SAMPLING = { steps: 20, cfg: 3.5, shift: 8, sampler: 'euler', scheduler: 'simple' } as const;

/**
 * A restyle that keeps the subject. The city is not buildings: it is a sphere of spheres, a cluster of glowing homes hung on struts and
 * discs in deep space, flown into from one sphere out to the whole, under an aurora. The prompt names that, and the negative prompt
 * names what a model reaches for instead.
 */
export const PROMPT =
  'A slow cinematic flight through a vast cluster of glowing spheres hanging in deep space: luminous glass spheres of every size, ' +
  'thin straight struts and wide flat discs between them, a huge pale sphere close by and the whole spherical cluster far away under ' +
  'a green aurora. Painterly gouache illustration, soft light, deep blue and mint, warm amber glow, calm and clear.';

export const NEGATIVE_PROMPT =
  'buildings, skyscrapers, streets, windows, roofs, people, cars, trees, text, letters, logo, watermark, blurry, distorted, ' +
  'deformed shapes, flicker, jitter, low quality, soft, out of focus, blobs, melted shapes';

/** The model name the request carries in the generation log (the provider does not read it: the graph names the weights). */
export const MODEL_ID = 'wan2.2-fun-control-5b';

export async function loadWorkflow(): Promise<Json> {
  return JSON.parse(await readFile(new URL('../workflows/wan22-fun-control-5b.json', import.meta.url), 'utf8')) as Json;
}

/** The graph's nodes `withBeautyInit` reads, adds and changes. */
export const NODE = { vae: '4', sampler: '11', initVideo: '14', initComponents: '15', initEncode: '16' } as const;

type Graph = Record<string, { class_type: string; inputs: Record<string, Json> }>;

/**
 * The same graph, started from the window's beauty frames: the video is loaded (`{{init_video}}`), split into frames and encoded to a
 * latent by the same VAE, and that latent, not the conditioning's empty one, is what the sampler denoises, by `{{denoise}}` (above 0
 * and under 1: 1 is the plain graph, a small number stays near the beauty frames). The control and the reference stay wired as they
 * were. Pure: the graph it is given is not changed.
 */
export function withBeautyInit(workflow: Json): Json {
  const graph = structuredClone(workflow) as unknown as Graph;
  for (const id of [NODE.initVideo, NODE.initComponents, NODE.initEncode]) {
    if (graph[id]) throw new Error(`the graph already has a node ${id}: pick other ids for the init nodes`);
  }
  const sampler = graph[NODE.sampler];
  if (sampler?.class_type !== 'KSampler') throw new Error(`node ${NODE.sampler} of the graph is not the KSampler`);
  graph[NODE.initVideo] = { class_type: 'LoadVideo', inputs: { file: '{{init_video}}' } };
  graph[NODE.initComponents] = { class_type: 'GetVideoComponents', inputs: { video: [NODE.initVideo, 0] } };
  graph[NODE.initEncode] = { class_type: 'VAEEncode', inputs: { pixels: [NODE.initComponents, 0], vae: [NODE.vae, 0] } };
  sampler.inputs['latent_image'] = [NODE.initEncode, 0];
  sampler.inputs['denoise'] = '{{denoise}}';
  return graph as unknown as Json;
}

/**
 * Where on the noise scale a denoise of `denoise` starts: the model's flow-matching time is shifted, sigma = shift * t / (1 + (shift - 1) * t),
 * and a sampler asked to denoise the share t of the way begins at that sigma (1 is pure noise, 0 the clean picture). Shift 8: a denoise of 0.25
 * begins at 0.73; shift 3: a denoise of 0.45 begins at 0.71. Approximate (the scheduler spaces its steps its own way). Pure.
 */
export const startSigma = (shift: number, denoise: number): number => (shift * denoise) / (1 + (shift - 1) * denoise);

export interface RestyleSpec {
  readonly seed: number;
  readonly width: number;
  readonly height: number;
  readonly frames: number;
  readonly fps: number;
  readonly steps: number;
  readonly cfg: number;
  readonly shift: number;
  readonly sampler: string;
  readonly scheduler: string;
  readonly prompt: string;
  readonly negative: string;
  readonly models: { readonly unet: string; readonly clip: string; readonly vae: string };
}

/** Start from the beauty frames: the window's beauty video, and the share of the denoising done on it. */
export interface RestyleInit {
  readonly video: Artifact;
  readonly denoise: number;
}

/**
 * The request the runner sends: the template, every value it names, and the two input artifacts (uploaded by the provider). `window`
 * is the number of the window when the clip is made in several jobs: it is in the job's id and in the prefix of its output files, so one
 * window's frames are never mistaken for another's; `spec.frames` is then that window's length. `init`: start from the window's beauty
 * video (a third upload) and denoise that share of the way.
 */
export function restyleRequest(spec: RestyleSpec, workflow: Json, ref: Artifact, control: Artifact, window?: number, init?: RestyleInit): GenRequest {
  const suffix = window === undefined ? '' : `-w${window}`;
  return {
    id: `restyle-seed${spec.seed}${suffix}`,
    provider: 'local-gpu',
    kind: 'video',
    model: MODEL_ID,
    prompt: spec.prompt,
    seed: spec.seed,
    outputSeconds: spec.frames / spec.fps,
    params: {
      workflow: init ? withBeautyInit(workflow) : workflow,
      negative_prompt: spec.negative,
      width: spec.width,
      height: spec.height,
      length: spec.frames,
      steps: spec.steps,
      cfg: spec.cfg,
      shift: spec.shift,
      sampler_name: spec.sampler,
      scheduler: spec.scheduler,
      clip_name: spec.models.clip,
      vae_name: spec.models.vae,
      unet_name: spec.models.unet,
      filename_prefix: `neural/seed${spec.seed}${suffix}`,
      ...(init ? { denoise: init.denoise } : {}),
    },
    inputs: { ref_image: ref, control_video: control, ...(init ? { init_video: init.video } : {}) },
  };
}
