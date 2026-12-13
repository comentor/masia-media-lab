import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Readable } from 'node:stream';
import { encodePng } from '../png.ts';
import { ridgeFrame } from '../synthetic.ts';

/**
 * A ComfyUI-shaped worker in one process, for the provider's `comfy` dialect: no GPU, no model, no ComfyUI install. It answers
 * the five routes the dialect uses and refuses what a real worker refuses, so a test (or a dry run) that goes through it pins
 * the shapes of the requests, not just the happy path:
 *
 *   POST /upload/image   multipart `image` (+ `overwrite`, `subfolder`, `type`) -> { name, subfolder, type }; the file is kept
 *   POST /prompt         { prompt: { "<id>": { class_type, inputs } } } -> { prompt_id, number, node_errors } or a 400 with node_errors
 *   GET  /history/:id    {} until `pollsUntilDone` polls have passed, then the finished entry with every saved image
 *   GET  /view           ?filename&subfolder&type -> the bytes
 *   POST /interrupt, POST /queue   counted
 *
 * What a 400 from /prompt is made of mirrors what ComfyUI checks before it queues: a link to a node that is not there, a graph
 * with no output node, a loader (`LoadImage.image`, `LoadVideo.file`) naming a file that was never uploaded, and, because this
 * is the template's own mistake, a `{{placeholder}}` that was never filled. What it does NOT check is anything a model would:
 * the sampler, the shapes, the weights. It is the author's reading of ComfyUI's API. Two live runs have since accepted this dialect's
 * uploads and graph, and the second fetched its 81 frames back over /view through the client; this worker's answers have not been
 * compared with a live one's line by line beyond that. Two options make it awkward on purpose, where a real worker may be: the
 * history can list the saved files in any order (`listing`) and name them without zero padding (`padNames: false`), so a client that
 * trusts the listing's order or a plain string sort fails against it.
 */
export interface FakeComfyUpload {
  /** The multipart file's own name, which is the name the worker will list the file under. */
  filename: string;
  bytes: number;
  sha256: string;
  /** The form's other fields (`overwrite`, `subfolder`, `type`). */
  fields: Record<string, string>;
}

export interface FakeComfyPrompt {
  id: string;
  graph: Record<string, { class_type: string; inputs: Record<string, unknown> }>;
}

export interface FakeComfyOptions {
  /**
   * The frames a queued prompt "renders", as PNG bytes. Default: `length` frames of a synthetic ridge when the graph has a node with
   * a `length` input, else three.
   */
  frames?: (prompt: FakeComfyPrompt) => Uint8Array[] | Promise<Uint8Array[]>;
  /** `/history/:id` answers `{}` this many times before the entry appears. Default 1. */
  pollsUntilDone?: number;
  /** Make the run fail: the history entry carries `status_str: "error"` and this message. */
  failWith?: string;
  /**
   * Make the run end as ComfyUI reports a run that was interrupted (`POST /interrupt` while it ran): `status_str: "error"` and an
   * `execution_interrupted` message, which is a cancel and not a failure.
   */
  interrupted?: boolean;
  /**
   * The order the history lists the saved files in: `saved` (the order they were written, the default), `reversed`, or `shuffled` (a fixed
   * order that has nothing to do with the names). A client has to sort them by the number in the name.
   */
  listing?: 'saved' | 'reversed' | 'shuffled';
  /**
   * List a loader's UI preview of each file it was given among the outputs, with type `input`, as newer ComfyUI does: it echoes an
   * input and is not a result, and a client that fetches it as one fails after the model is done.
   */
  loaderPreviews?: boolean;
  /** Zero-pad the frame number of the saved names (`run_00010_.png`, the default) or not (`run_10_.png`, which a string sort puts before `run_2_.png`). */
  padNames?: boolean;
}

export interface FakeComfy {
  /** `http://127.0.0.1:<port>` */
  readonly url: string;
  readonly uploads: FakeComfyUpload[];
  readonly prompts: FakeComfyPrompt[];
  /** Every request, `GET /history/p1` style, in order. */
  readonly requests: string[];
  readonly interrupts: number;
  readonly queueClears: number;
  close(): Promise<void>;
}

const LOADERS: Readonly<Record<string, string>> = { LoadImage: 'image', LoadVideo: 'file' };
const OUTPUT_NODES = new Set(['SaveImage', 'PreviewImage', 'SaveAnimatedWEBP', 'SaveVideo']);

/** A fixed order that has nothing to do with a name's number: the order of the names' hashes. */
const scramble = (name: string): string => createHash('sha1').update(name).digest('hex');

const isLink = (v: unknown): v is [string, number] => Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && typeof v[1] === 'number';

/** The problems ComfyUI would report for a graph, as `node_errors`, or nothing when it would queue it. */
function validate(graph: unknown, uploaded: ReadonlySet<string>): { type: string; message: string; node_errors: Record<string, unknown> } | undefined {
  if (typeof graph !== 'object' || graph === null || Array.isArray(graph) || Object.keys(graph).length === 0) {
    return { type: 'prompt_no_outputs', message: 'Prompt has no outputs', node_errors: {} };
  }
  const nodes = graph as Record<string, { class_type?: unknown; inputs?: unknown }>;
  const errors: Record<string, unknown> = {};
  const bad = (id: string, type: string, message: string): void => {
    const e = (errors[id] ??= { class_type: nodes[id]?.class_type ?? null, errors: [] }) as { errors: unknown[] };
    e.errors.push({ type, message });
  };
  let outputs = 0;
  for (const [id, node] of Object.entries(nodes)) {
    if (typeof node?.class_type !== 'string' || typeof node.inputs !== 'object' || node.inputs === null) {
      bad(id, 'invalid_prompt', 'a node needs class_type and inputs');
      continue;
    }
    if (OUTPUT_NODES.has(node.class_type)) outputs += 1;
    for (const [name, value] of Object.entries(node.inputs as Record<string, unknown>)) {
      if (isLink(value) && !(value[0] in nodes)) bad(id, 'bad_linked_input', `${name} links to node ${value[0]}, which is not in the prompt`);
      if (typeof value === 'string' && /\{\{\w+\}\}/.test(value)) bad(id, 'unfilled_placeholder', `${name} is still ${value}`);
      if (LOADERS[node.class_type] === name && typeof value === 'string' && !uploaded.has(value)) {
        bad(id, 'value_not_in_list', `${name}: '${value}' not in [${[...uploaded].join(', ')}]`);
      }
    }
  }
  if (outputs === 0) return { type: 'prompt_no_outputs', message: 'Prompt has no outputs', node_errors: errors };
  if (Object.keys(errors).length > 0) return { type: 'prompt_outputs_failed_validation', message: 'Prompt outputs failed validation', node_errors: errors };
  return undefined;
}

/** A request body as web FormData: the standard parser, so a malformed multipart fails here the way it would at a real worker. */
async function formOf(req: IncomingMessage): Promise<FormData> {
  const request = new Request('http://fake-comfy.local/', { method: 'POST', headers: req.headers as Record<string, string>, body: Readable.toWeb(req) as ReadableStream, duplex: 'half' } as RequestInit);
  return request.formData();
}

async function textOf(req: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  for await (const part of req) parts.push(part as Buffer);
  return Buffer.concat(parts).toString('utf8');
}

export async function startFakeComfy(options: FakeComfyOptions = {}): Promise<FakeComfy> {
  const uploads: FakeComfyUpload[] = [];
  const stored = new Map<string, Uint8Array>();
  const prompts: FakeComfyPrompt[] = [];
  const requests: string[] = [];
  const saved = new Map<string, { filename: string; subfolder: string; data: Uint8Array }[]>();
  const pollsLeft = new Map<string, number>();
  const state = { interrupts: 0, queueClears: 0 };

  const send = (res: ServerResponse, status: number, body: string | Uint8Array, type = 'application/json'): void => {
    res.writeHead(status, { 'content-type': type });
    res.end(body);
  };
  const sendJson = (res: ServerResponse, status: number, value: unknown): void => send(res, status, JSON.stringify(value));

  const defaultFrames = (p: FakeComfyPrompt): Uint8Array[] => {
    const length = Object.values(p.graph).map((n) => n.inputs['length']).find((v): v is number => typeof v === 'number') ?? 3;
    return Array.from({ length }, (_, i) => encodePng(ridgeFrame({ width: 64, height: 36, seed: 1 + i })));
  };

  async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://fake-comfy.local');
    requests.push(`${req.method} ${url.pathname}`);

    if (req.method === 'POST' && url.pathname === '/upload/image') {
      let form: FormData;
      try {
        form = await formOf(req);
      } catch (err) {
        return send(res, 400, `bad multipart body: ${err instanceof Error ? err.message : String(err)}`, 'text/plain');
      }
      const file = form.get('image');
      if (!(file instanceof File)) return send(res, 400, 'no file named "image" in the form', 'text/plain');
      const data = new Uint8Array(await file.arrayBuffer());
      const fields: Record<string, string> = {};
      for (const [k, v] of form.entries()) if (typeof v === 'string') fields[k] = v;
      const subfolder = fields['subfolder'] ?? '';
      uploads.push({ filename: file.name, bytes: data.length, sha256: createHash('sha256').update(data).digest('hex'), fields });
      stored.set(subfolder ? `${subfolder}/${file.name}` : file.name, data);
      return sendJson(res, 200, { name: file.name, subfolder, type: fields['type'] ?? 'input' });
    }

    if (req.method === 'POST' && url.pathname === '/prompt') {
      let body: { prompt?: unknown };
      try {
        body = JSON.parse(await textOf(req)) as { prompt?: unknown };
      } catch {
        return sendJson(res, 400, { error: { type: 'invalid_prompt', message: 'the body is not JSON' }, node_errors: {} });
      }
      const problem = validate(body.prompt, new Set(stored.keys()));
      if (problem) return sendJson(res, 400, { error: { type: problem.type, message: problem.message }, node_errors: problem.node_errors });
      const id = `p${prompts.length + 1}`;
      const prompt: FakeComfyPrompt = { id, graph: body.prompt as FakeComfyPrompt['graph'] };
      prompts.push(prompt);
      const prefix = String(Object.values(prompt.graph).find((n) => n.class_type === 'SaveImage')?.inputs['filename_prefix'] ?? 'ComfyUI');
      const slash = prefix.lastIndexOf('/');
      const [subfolder, stem] = slash >= 0 ? [prefix.slice(0, slash), prefix.slice(slash + 1)] : ['', prefix];
      const frames = await (options.frames ?? defaultFrames)(prompt);
      saved.set(id, frames.map((data, i) => ({ filename: `${stem}_${options.padNames === false ? String(i + 1) : String(i + 1).padStart(5, '0')}_.png`, subfolder, data })));
      pollsLeft.set(id, options.pollsUntilDone ?? 1);
      return sendJson(res, 200, { prompt_id: id, number: prompts.length, node_errors: {} });
    }

    if (req.method === 'GET' && url.pathname.startsWith('/history/')) {
      const id = url.pathname.slice('/history/'.length);
      const left = pollsLeft.get(id);
      if (left === undefined) return sendJson(res, 200, {});
      if (left > 0) {
        pollsLeft.set(id, left - 1);
        return sendJson(res, 200, {});
      }
      if (options.failWith !== undefined) {
        return sendJson(res, 200, { [id]: { status: { status_str: 'error', completed: false, messages: [['execution_error', { exception_message: options.failWith }]] }, outputs: {} } });
      }
      if (options.interrupted) {
        return sendJson(res, 200, { [id]: { status: { status_str: 'error', completed: false, messages: [['execution_interrupted', { prompt_id: id, node_id: '11', node_type: 'KSampler', executed: [] }]] }, outputs: {} } });
      }
      const listed = (saved.get(id) ?? []).map((f) => ({ filename: f.filename, subfolder: f.subfolder, type: 'output' }));
      const images = options.listing === 'reversed' ? listed.reverse() : options.listing === 'shuffled' ? listed.sort((a, b) => scramble(a.filename).localeCompare(scramble(b.filename))) : listed;
      const saveNode = Object.entries(prompts.find((p) => p.id === id)?.graph ?? {}).find(([, n]) => n.class_type === 'SaveImage')?.[0] ?? '9';
      const previews: Record<string, { images: { filename: string; subfolder: string; type: string }[]; animated: boolean[] }> = {};
      if (options.loaderPreviews) {
        for (const [node, n] of Object.entries(prompts.find((p) => p.id === id)?.graph ?? {})) {
          const named = n.class_type.startsWith('Load') ? Object.values(n.inputs).find((v): v is string => typeof v === 'string' && stored.has(v)) : undefined;
          if (named === undefined) continue;
          const slash = named.lastIndexOf('/');
          previews[node] = { images: [{ filename: named.slice(slash + 1), subfolder: slash >= 0 ? named.slice(0, slash) : '', type: 'input' }], animated: [named.endsWith('.mp4')] };
        }
      }
      return sendJson(res, 200, { [id]: { status: { status_str: 'success', completed: true, messages: [] }, outputs: { ...previews, [saveNode]: { images } } } });
    }

    if (req.method === 'GET' && url.pathname === '/view') {
      const filename = url.searchParams.get('filename') ?? '';
      const subfolder = url.searchParams.get('subfolder') ?? '';
      const type = url.searchParams.get('type') ?? 'output';
      const found = type === 'output' ? [...saved.values()].flat().find((f) => f.filename === filename && f.subfolder === subfolder)?.data : stored.get(subfolder ? `${subfolder}/${filename}` : filename);
      if (!found) return send(res, 404, 'file not found', 'text/plain');
      return send(res, 200, found, filename.endsWith('.png') ? 'image/png' : 'application/octet-stream');
    }

    if (req.method === 'POST' && url.pathname === '/interrupt') {
      state.interrupts += 1;
      return send(res, 200, '', 'text/plain');
    }
    if (req.method === 'POST' && url.pathname === '/queue') {
      const body = (await textOf(req)) || '{}';
      if ((JSON.parse(body) as { clear?: boolean }).clear === true) state.queueClears += 1;
      return send(res, 200, '', 'text/plain');
    }
    return send(res, 404, `no route for ${req.method} ${url.pathname}`, 'text/plain');
  }

  const server: Server = createServer((req, res) => {
    route(req, res).catch((err: unknown) => send(res, 500, err instanceof Error ? err.message : String(err), 'text/plain'));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;

  return {
    url: `http://127.0.0.1:${port}`,
    uploads,
    prompts,
    requests,
    get interrupts() { return state.interrupts; },
    get queueClears() { return state.queueClears; },
    close: () => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }),
  };
}
