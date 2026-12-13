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

/**
 * The request the runner sends: the template, every value it names, and the two input artifacts (uploaded by the provider). `window`
 * is the number of the window when the clip is made in several jobs: it is in the job's id and in the prefix of its output files, so one
 * window's frames are never mistaken for another's; `spec.frames` is then that window's length.
 */
export function restyleRequest(spec: RestyleSpec, workflow: Json, ref: Artifact, control: Artifact, window?: number): GenRequest {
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
      workflow,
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
    },
    inputs: { ref_image: ref, control_video: control },
  };
}
