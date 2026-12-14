/**
 * The ComfyUI graph and the request that carries it through gen's local provider (dialect `comfy`).
 *
 * The graph is `workflows/wan22-fun-control-5b.json` (or `wan22-fun-control-14b.json`, see below) in ComfyUI's API format, with `{{placeholders}}` where a value belongs. The provider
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
 * A live ComfyUI accepted this graph and ran it to success in every live run, and from the second run on the client fetched every
 * frame back (neural/README.md, "The live runs"); the request is also tested against the fake worker in gen.
 *
 * With `--ref-frame none` the graph is the same without its reference (`withoutReference`): `ref_image` is an optional input of the
 * conditioning node, so it is left unconnected and the LoadImage is dropped; the templates are not changed, the variant is made from them.
 *
 * With `--init beauty --denoise x` the sampler starts from the window's beauty frames instead of an empty latent and denoises only
 * the share x of the way (`withBeautyInit`): the same graph with three more nodes of ComfyUI's core and a third uploaded file.
 *
 * `--model 14b` is the graph of ComfyUI's own Wan 2.2 14B Fun Control template (`workflows/wan22-fun-control-14b.json`): the same
 * conditioning node, but two models that each denoise a part of the way, a high-noise one for the first half of the steps and a
 * low-noise one for the rest, each a UNETLoader -> ModelSamplingSD3 -> KSamplerAdvanced chain (the first leaves its noise in, the second
 * continues from it), and the 2.1 VAE. `--lightning` puts a 4-step LoRA on each chain (`withLightning`). The graph was written from the
 * template and the node definitions of a live ComfyUI; it has not been run when this was written (neural/README.md says where it stands).
 */
import { readFile } from 'node:fs/promises';
import type { Artifact, GenRequest, Json } from '@masia-media-lab/gen';

export const MODEL_FILES = {
  unet: 'wan2.2_fun_control_5B_bf16.safetensors',
  clip: 'umt5_xxl_fp8_e4m3fn_scaled.safetensors',
  vae: 'wan2.2_vae.safetensors',
} as const;

export const SAMPLING = { steps: 20, cfg: 3.5, shift: 8, sampler: 'euler', scheduler: 'simple' } as const;

/** The 14B Fun Control pair (fp8 scaled): the high-noise model takes the first half of the steps, the low-noise one the rest. The 14B uses the Wan 2.1 VAE. */
export const MODEL_FILES_14B = {
  unet: 'wan2.2_fun_control_high_noise_14B_fp8_scaled.safetensors',
  unetLow: 'wan2.2_fun_control_low_noise_14B_fp8_scaled.safetensors',
  clip: 'umt5_xxl_fp8_e4m3fn_scaled.safetensors',
  vae: 'wan_2.1_vae.safetensors',
} as const;

/**
 * The 4-step distillation LoRAs of lightx2v, one per model of the pair (strength 1, before ModelSamplingSD3), and the steps and guidance
 * they are used with: 4 steps (2 and 2) at cfg 1, as ComfyUI's own template does. These are the IMAGE-to-video LoRAs: they were not made
 * for Fun Control, and whether they work with it is for a run to say.
 */
export const LIGHTNING_FILES = {
  high: 'wan2.2_i2v_lightx2v_4steps_lora_v1_high_noise.safetensors',
  low: 'wan2.2_i2v_lightx2v_4steps_lora_v1_low_noise.safetensors',
} as const;
export const LIGHTNING_SAMPLING = { steps: 4, cfg: 1 } as const;
export const LIGHTNING_NOTE =
  'the lightx2v LoRAs are the image-to-video ones (the files are named i2v), not made for Fun Control: whether they work with it is what the run shows';

/** The two model sizes the command can run. */
export const MODELS = ['5b', '14b'] as const;
export type ModelName = (typeof MODELS)[number];
export const isModel = (v: string): v is ModelName => (MODELS as readonly string[]).includes(v);

/** Every file a graph names. `unetLow` is the low-noise model of a 14B pair; the LoRAs are named only with `--lightning`. (A type, not an interface: it is part of the job's params, which are JSON.) */
export type ModelFiles = {
  readonly unet: string;
  readonly unetLow?: string;
  readonly clip: string;
  readonly vae: string;
  readonly loraHigh?: string;
  readonly loraLow?: string;
};

/** What a model is run with unless it is told otherwise: its graph, its files, its picture size and the numbers of its template. */
export interface ModelProfile {
  readonly name: ModelName;
  readonly id: string;
  readonly template: string;
  readonly size: { readonly width: number; readonly height: number };
  readonly files: ModelFiles;
  readonly sampling: { readonly steps: number; readonly cfg: number; readonly shift: number; readonly sampler: string; readonly scheduler: string };
}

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

/**
 * The two models. 5B: 1280x704, the sampling of its template. 14B: 832x480 (what the model was made for, and the conditioning node's own
 * default; the official template's 640x640 is the size of its example picture), and the numbers of the official 14B template, which are
 * the same as the 5B's here: 20 steps, cfg 3.5, shift 8, euler, simple.
 */
export const PROFILES: Readonly<Record<ModelName, ModelProfile>> = {
  '5b': { name: '5b', id: MODEL_ID, template: 'wan22-fun-control-5b.json', size: { width: 1280, height: 704 }, files: MODEL_FILES, sampling: SAMPLING },
  '14b': { name: '14b', id: 'wan2.2-fun-control-14b', template: 'wan22-fun-control-14b.json', size: { width: 832, height: 480 }, files: MODEL_FILES_14B, sampling: SAMPLING },
};

export async function loadWorkflow(model: ModelName = '5b'): Promise<Json> {
  return JSON.parse(await readFile(new URL(`../workflows/${PROFILES[model].template}`, import.meta.url), 'utf8')) as Json;
}

/**
 * The graph's nodes the variants below read, add and change. `sampler` is the KSampler of the 5B graph and the high-noise KSamplerAdvanced of
 * the 14B one, `samplerLow` the low-noise one; `loraHigh` and `loraLow` are made by `withLightning`, the three init nodes by `withBeautyInit`.
 */
export const NODE = {
  vae: '4', sampler: '11', initVideo: '14', initComponents: '15', initEncode: '16',
  unetHigh: '9', shiftHigh: '10', unetLow: '17', shiftLow: '18', samplerLow: '19', loraHigh: '20', loraLow: '21',
  startMask: '30', startLatent: '31',
} as const;

type Graph = Record<string, { class_type: string; inputs: Record<string, Json> }>;

/**
 * Where the high-noise and the low-noise model of a 14B graph hand over: after half the steps, as the official graph does (the first
 * model runs steps 0 to n - 1 of the schedule, the second the rest). At 20 steps and shift 8 that is step 10, about sigma 0.889. Pure.
 */
export const switchStep = (steps: number): number => Math.round(steps / 2);

/**
 * The step of a schedule of `steps` a denoise of `denoise` begins at, for a sampler that has no denoise (KSamplerAdvanced): the last
 * round(steps x denoise) steps are run, so 20 steps and 0.25 start at step 15 and run 5. Kept from 0 to steps - 1. Pure.
 */
export const initStartStep = (steps: number, denoise: number): number => Math.min(steps - 1, Math.max(0, steps - Math.round(steps * denoise)));

const OUTPUT_NODES: ReadonlySet<string> = new Set(['SaveImage']);
const linkedNode = (v: Json): string | null => (Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && typeof v[1] === 'number' ? v[0] : null);

/** Takes out the nodes no output node reads, however far back: a model that nothing samples with is not loaded. */
function dropUnused(graph: Graph): void {
  const used = new Set<string>();
  const visit = (id: string): void => {
    const node = graph[id];
    if (!node || used.has(id)) return;
    used.add(id);
    for (const value of Object.values(node.inputs)) {
      const to = linkedNode(value);
      if (to !== null) visit(to);
    }
  };
  for (const [id, node] of Object.entries(graph)) if (OUTPUT_NODES.has(node.class_type)) visit(id);
  for (const id of Object.keys(graph)) if (!used.has(id)) delete graph[id];
}

/** What a graph with two samplers needs to start from the beauty frames: the number of steps, and the share of the way to denoise. */
export interface InitPlan {
  readonly steps: number;
  readonly denoise: number;
}

/**
 * The same graph, started from the window's beauty frames: the video is loaded (`{{init_video}}`), split into frames and encoded to a
 * latent by the same VAE, and that latent, not the conditioning's empty one, is what the sampler denoises. The control and the reference
 * stay wired as they were. Pure: the graph it is given is not changed.
 *
 * The 5B graph (one KSampler) denoises by `{{denoise}}` (above 0 and under 1: 1 is the plain graph, a small number stays near the beauty
 * frames). The 14B graph has KSamplerAdvanced samplers, which have no denoise: they start at a step (`initStartStep`, which needs `plan`).
 * While that step is in the high-noise model's half (a denoise of about a half or more) the high-noise sampler starts there, from the
 * encoded frames with the noise of that step added, and hands over as before. Past it the frames are already as clean as the high-noise
 * model hands over, so that model is left out (its nodes are dropped, it is not loaded) and the low-noise sampler adds the noise itself.
 */
export function withBeautyInit(workflow: Json, plan?: InitPlan): Json {
  const graph = structuredClone(workflow) as unknown as Graph;
  for (const id of [NODE.initVideo, NODE.initComponents, NODE.initEncode]) {
    if (graph[id]) throw new Error(`the graph already has a node ${id}: pick other ids for the init nodes`);
  }
  const sampler = graph[NODE.sampler];
  if (sampler?.class_type !== 'KSampler' && sampler?.class_type !== 'KSamplerAdvanced') {
    throw new Error(`node ${NODE.sampler} of the graph is not the KSampler (or the high-noise KSamplerAdvanced of a 14B graph)`);
  }
  graph[NODE.initVideo] = { class_type: 'LoadVideo', inputs: { file: '{{init_video}}' } };
  graph[NODE.initComponents] = { class_type: 'GetVideoComponents', inputs: { video: [NODE.initVideo, 0] } };
  graph[NODE.initEncode] = { class_type: 'VAEEncode', inputs: { pixels: [NODE.initComponents, 0], vae: [NODE.vae, 0] } };
  if (sampler.class_type === 'KSampler') {
    sampler.inputs['latent_image'] = [NODE.initEncode, 0];
    sampler.inputs['denoise'] = '{{denoise}}';
    return graph as unknown as Json;
  }
  const low = graph[NODE.samplerLow];
  if (low?.class_type !== 'KSamplerAdvanced') throw new Error(`node ${NODE.samplerLow} of the graph is not the low-noise KSamplerAdvanced`);
  if (!plan) throw new Error('a graph of two samplers starts from the beauty frames at a step: withBeautyInit needs the steps and the denoise');
  const start = initStartStep(plan.steps, plan.denoise);
  if (start < switchStep(plan.steps)) {
    sampler.inputs['latent_image'] = [NODE.initEncode, 0];
    sampler.inputs['start_at_step'] = start;
  } else {
    low.inputs['latent_image'] = [NODE.initEncode, 0];
    low.inputs['add_noise'] = 'enable';
    low.inputs['start_at_step'] = start;
    dropUnused(graph);
  }
  return graph as unknown as Json;
}

/**
 * The 14B graph with a 4-step LoRA on each model, between its loader and ModelSamplingSD3 (the order of ComfyUI's own lightning
 * variant): the high-noise LoRA on the high-noise model, the low-noise one on the low-noise model. Steps and cfg are the request's
 * (`LIGHTNING_SAMPLING`: 4 and 1). `strength` is how strongly each LoRA is applied (`strength_model`; 1 for one that is not given, which
 * leaves the graph as it always was). Pure.
 */
export function withLightning(workflow: Json, strength: { readonly high?: number; readonly low?: number } = {}): Json {
  const graph = structuredClone(workflow) as unknown as Graph;
  const chains = [
    { unet: NODE.unetHigh, shift: NODE.shiftHigh, lora: NODE.loraHigh, name: '{{lora_high_name}}', by: strength.high ?? 1 },
    { unet: NODE.unetLow, shift: NODE.shiftLow, lora: NODE.loraLow, name: '{{lora_low_name}}', by: strength.low ?? 1 },
  ];
  for (const { unet, shift, lora, name, by } of chains) {
    const model = graph[shift];
    if (graph[unet]?.class_type !== 'UNETLoader' || model?.class_type !== 'ModelSamplingSD3') {
      throw new Error(`--lightning is for the 14B graph: nodes ${unet} and ${shift} are not a UNETLoader and a ModelSamplingSD3`);
    }
    if (graph[lora]) throw new Error(`the graph already has a node ${lora}: pick other ids for the LoRA nodes`);
    graph[lora] = { class_type: 'LoraLoaderModelOnly', inputs: { model: [unet, 0], lora_name: name, strength_model: by } };
    model.inputs['model'] = [lora, 0];
  }
  return graph as unknown as Json;
}

/**
 * The 14B graph with its own guidance for each sampler: `high` for the high-noise one (the first half of the steps), `low` for the
 * low-noise one, each left as the request's `cfg` when not given. Above 1 a sampler runs the model twice a step (the negative prompt is
 * then read), at 1 once. Pure: the graph it is given is not changed, and with neither given it comes back as it is.
 */
export function withSamplerCfg(workflow: Json, cfg: { readonly high?: number; readonly low?: number }): Json {
  if (cfg.high === undefined && cfg.low === undefined) return workflow;
  const graph = structuredClone(workflow) as unknown as Graph;
  for (const [id, value] of [[NODE.sampler, cfg.high], [NODE.samplerLow, cfg.low]] as const) {
    if (value === undefined) continue;
    const node = graph[id];
    if (node?.class_type !== 'KSamplerAdvanced') throw new Error(`--cfg-high and --cfg-low are for the 14B graph: node ${id} is not a KSamplerAdvanced`);
    node.inputs['cfg'] = value;
  }
  return graph as unknown as Json;
}

/**
 * The same graph with no reference image: the conditioning node's `ref_image` is left unconnected (it is an optional input of
 * `Wan22FunControlToVideo`, in the node definitions of a live ComfyUI) and the LoadImage that fed it is dropped, so no picture is
 * uploaded and the look comes from the prompt and the control alone. Pure: the graph it is given is not changed.
 */
export function withoutReference(workflow: Json): Json {
  const graph = structuredClone(workflow) as unknown as Graph;
  const conditioning = Object.values(graph).filter((n) => n.class_type === 'Wan22FunControlToVideo');
  const node = conditioning[0];
  if (conditioning.length !== 1 || !node) throw new Error('--ref-frame none: the graph has no single Wan22FunControlToVideo to take the reference away from');
  const loader = linkedNode(node.inputs['ref_image'] ?? null);
  if (loader === null || graph[loader]?.class_type !== 'LoadImage') throw new Error('--ref-frame none: the conditioning node of the graph takes its reference from something other than a LoadImage');
  delete node.inputs['ref_image'];
  dropUnused(graph); // the LoadImage is read by nothing now
  return graph as unknown as Json;
}

/**
 * The same graph with no control video: the conditioning node's `control_video` is left unconnected (an optional input of
 * `Wan22FunControlToVideo`, as `ref_image` is, in the node definitions of a live ComfyUI) and the LoadVideo and GetVideoComponents that
 * fed it are dropped, so nothing is uploaded for it and the clip comes from the prompt and the reference alone. The "without" side of a
 * control bench (`bench.ts`). Pure: the graph it is given is not changed.
 */
export function withoutControl(workflow: Json): Json {
  const graph = structuredClone(workflow) as unknown as Graph;
  const conditioning = Object.values(graph).filter((n) => n.class_type === 'Wan22FunControlToVideo');
  const node = conditioning[0];
  if (conditioning.length !== 1 || !node) throw new Error('control off: the graph has no single Wan22FunControlToVideo to take the control video away from');
  if (linkedNode(node.inputs['control_video'] ?? null) === null) throw new Error('control off: the conditioning node of the graph has no control video');
  delete node.inputs['control_video'];
  dropUnused(graph); // the LoadVideo and its GetVideoComponents are read by nothing now
  return graph as unknown as Json;
}

/**
 * The same 14B graph started on a given first frame, the control video still on: a step of a steered clip (steer.ts) that goes on from the
 * last frame of the step before. The 14B Fun Control weights take a start picture (their first layer reads 52 channels: 16 of noise, 16 of
 * control, a mask of 4, 16 of the start picture), but `Wan22FunControlToVideo` in a live ComfyUI has no `start_image` and leaves that slot
 * empty. Two stock nodes after it fill it, each setting only its own keys of the conditioning:
 *
 *   WanImageToVideo        the start picture: its `concat_mask` marks the first latent frame as given (the 2.2 node marks none)
 *   WanFunControlToVideo   the 2.1 Fun Control node: `concat_latent_image` = the control video's latents, then the start picture's latent
 *                          at frame 0, the layout the 2.2 node uses (control first; the mask goes in at channel 16, `concat_mask_index`,
 *                          which the 2.2 node set and neither node after it touches)
 *
 * The reference image stays (the 2.2 node's `reference_latents`): it is the same picture, the start frame. Both samplers read the last
 * node's conditioning; the latent stays the 2.2 node's empty one. Pure: the graph it is given is not changed.
 */
export function withStartFrame(workflow: Json): Json {
  const graph = structuredClone(workflow) as unknown as Graph;
  const ids = Object.keys(graph).filter((id) => graph[id]!.class_type === 'Wan22FunControlToVideo');
  const id = ids[0];
  if (ids.length !== 1 || id === undefined) throw new Error('a start frame: the graph has no single Wan22FunControlToVideo to start on a frame');
  const node = graph[id]!;
  const image = node.inputs['ref_image'] ?? null;
  const control = node.inputs['control_video'] ?? null;
  if (linkedNode(image) === null || graph[linkedNode(image)!]?.class_type !== 'LoadImage') throw new Error('a start frame: the conditioning node of the graph takes no picture from a LoadImage');
  if (linkedNode(control) === null) throw new Error('a start frame goes with the control video: the conditioning node of the graph has none');
  const low = graph[NODE.samplerLow];
  if (low?.class_type !== 'KSamplerAdvanced') throw new Error('a start frame is for the 14B graph (the 2.1 Fun Control node reads the 16-channel latents of the 2.1 VAE)');
  const size = { vae: node.inputs['vae']!, width: node.inputs['width']!, height: node.inputs['height']!, length: node.inputs['length']!, batch_size: node.inputs['batch_size'] ?? 1 };
  graph[NODE.startMask] = { class_type: 'WanImageToVideo', inputs: { positive: [id, 0], negative: [id, 1], ...size, start_image: image } };
  graph[NODE.startLatent] = { class_type: 'WanFunControlToVideo', inputs: { positive: [NODE.startMask, 0], negative: [NODE.startMask, 1], ...size, start_image: image, control_video: control } };
  for (const sampler of [NODE.sampler, NODE.samplerLow]) {
    const s = graph[sampler];
    if (s?.class_type !== 'KSamplerAdvanced') throw new Error(`a start frame: node ${sampler} of the graph is not a KSamplerAdvanced`);
    if (linkedNode(s.inputs['positive'] ?? null) !== id || linkedNode(s.inputs['negative'] ?? null) !== id) throw new Error(`a start frame: node ${sampler} does not read the conditioning node's prompts`);
    s.inputs['positive'] = [NODE.startLatent, 0];
    s.inputs['negative'] = [NODE.startLatent, 1];
  }
  return graph as unknown as Json;
}

/** Why guidance or LoRA strength for the high-noise model is refused when the start leaves that model out. */
export const HIGH_NOT_USED = '--cfg-high and --lora-strength-high are for the high-noise model, which this --init and --denoise do not use: they start in the low-noise model\'s half of the steps';

/** The graph a request sends: the template, without its reference when `noReference`, with the LoRAs when asked, and started from the beauty frames when `init` is given. Pure. */
export function restyleGraph(spec: Pick<RestyleSpec, 'lightning' | 'steps' | 'noReference' | 'noControl' | 'cfgHigh' | 'cfgLow' | 'loraStrengthHigh' | 'loraStrengthLow' | 'startFrame'>, workflow: Json, init?: { readonly denoise: number }): Json {
  if (spec.startFrame && (spec.noReference || spec.noControl || init)) throw new Error('a start frame goes with the reference picture (it is that picture) and the control video, and starts from noise, not from the beauty frames');
  if (init && initStartStep(spec.steps, init.denoise) >= switchStep(spec.steps) && (spec.cfgHigh !== undefined || spec.loraStrengthHigh !== undefined)) throw new Error(HIGH_NOT_USED);
  const referenced = spec.noReference ? withoutReference(workflow) : workflow;
  const bare = spec.noControl ? withoutControl(referenced) : referenced;
  const sampled = withSamplerCfg(bare, { ...(spec.cfgHigh !== undefined ? { high: spec.cfgHigh } : {}), ...(spec.cfgLow !== undefined ? { low: spec.cfgLow } : {}) });
  const started = spec.startFrame ? withStartFrame(sampled) : sampled;
  const graph = spec.lightning
    ? withLightning(started, { ...(spec.loraStrengthHigh !== undefined ? { high: spec.loraStrengthHigh } : {}), ...(spec.loraStrengthLow !== undefined ? { low: spec.loraStrengthLow } : {}) })
    : started;
  return init ? withBeautyInit(graph, { steps: spec.steps, denoise: init.denoise }) : graph;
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
  readonly models: ModelFiles;
  /** Which graph: `5b` (default) or `14b`. */
  readonly model?: ModelName;
  /** 14B only: the 4-step LoRAs on both models (`models.loraHigh` and `models.loraLow` name them). */
  readonly lightning?: boolean;
  /** 14B with `lightning`: how strongly each LoRA is applied (default 1, as the graph always did): `withLightning`. */
  readonly loraStrengthHigh?: number;
  readonly loraStrengthLow?: number;
  /** 14B only: the guidance of the high-noise and of the low-noise sampler, each `cfg` when not given: `withSamplerCfg`. */
  readonly cfgHigh?: number;
  readonly cfgLow?: number;
  /** No reference image: the graph leaves `ref_image` unconnected (`withoutReference`) and the request carries no picture for it. */
  readonly noReference?: boolean;
  /** No control video: the graph leaves `control_video` unconnected (`withoutControl`) and the request carries no video for it. */
  readonly noControl?: boolean;
  /** 14B only: the clip starts on the reference picture, which is then the frame a step goes on from (`withStartFrame`). */
  readonly startFrame?: boolean;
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
 * video (a third upload) and denoise that share of the way. `ref` is null exactly when `spec.noReference`: the graph has no reference
 * and nothing is uploaded for it.
 */
export function restyleRequest(spec: RestyleSpec, workflow: Json, ref: Artifact | null, control: Artifact | null, window?: number, init?: RestyleInit): GenRequest {
  if ((ref === null) !== (spec.noReference === true)) throw new Error(ref === null ? 'no reference picture was given for a graph that has a reference: set noReference' : 'a reference picture was given for a graph that has none (noReference)');
  if ((control === null) !== (spec.noControl === true)) throw new Error(control === null ? 'no control video was given for a graph that has one: set noControl' : 'a control video was given for a graph that has none (noControl)');
  const suffix = window === undefined ? '' : `-w${window}`;
  const model = spec.model ?? '5b';
  const pair = model === '14b';
  if (pair && !spec.models.unetLow) throw new Error('the 14B graph has two models: models.unetLow names the low-noise one');
  if (spec.lightning && (!spec.models.loraHigh || !spec.models.loraLow)) throw new Error('--lightning needs a LoRA for each model: models.loraHigh and models.loraLow');
  return {
    id: `restyle-seed${spec.seed}${suffix}`,
    provider: 'local-gpu',
    kind: 'video',
    model: PROFILES[model].id + (spec.lightning ? '+lightx2v-4steps' : ''),
    prompt: spec.prompt,
    seed: spec.seed,
    outputSeconds: spec.frames / spec.fps,
    params: {
      workflow: restyleGraph(spec, workflow, init),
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
      ...(pair ? { unet_low_name: spec.models.unetLow as string, split_step: switchStep(spec.steps) } : {}),
      ...(spec.lightning ? { lora_high_name: spec.models.loraHigh as string, lora_low_name: spec.models.loraLow as string } : {}),
      filename_prefix: `neural/seed${spec.seed}${suffix}`,
      ...(init && !pair ? { denoise: init.denoise } : {}), // the 14B graph starts at a step it was built with, not at a denoise it is given
    },
    inputs: { ...(ref ? { ref_image: ref } : {}), ...(control ? { control_video: control } : {}), ...(init ? { init_video: init.video } : {}) },
  };
}
