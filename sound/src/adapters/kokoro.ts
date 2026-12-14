/**
 * Kokoro-82M, an open text-to-speech model (Apache-2.0 weights), run on this machine through ONNX Runtime by `py/kokoro_say.py`
 * (the `kokoro-onnx` package, MIT; it reads words with espeak-ng). No key, no network once the two model files are on disk.
 *
 *   python   the Python that has kokoro-onnx and soundfile installed   (`python` setting, or KOKORO_PYTHON, else `python3`)
 *   model    kokoro-v1.0.onnx or kokoro-v1.0.int8.onnx                (`model` setting, or KOKORO_MODEL)
 *   voices   voices-v1.0.bin, the stock voices                         (`voices` setting, or KOKORO_VOICES)
 *   voice    a stock English voice by name (default af_heart); a* voices read American English, b* British
 *   speed    0.5..2 (default 1)
 *
 * Only the stock voices the model ships, by name: a path to a voice file, or a blend, is refused. The same text, voice and speed
 * give the same samples on the same machine (the model does not sample).
 */
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AdapterConfig, VoiceAdapter } from '../adapter.ts';
import { decodeWav } from '../wav.ts';

/** The English stock voices of Kokoro v1.0 (voices-v1.0.bin). */
export const KOKORO_EN_VOICES = [
  'af_alloy', 'af_aoede', 'af_bella', 'af_heart', 'af_jessica', 'af_kore', 'af_nicole', 'af_nova', 'af_river', 'af_sarah', 'af_sky',
  'am_adam', 'am_echo', 'am_eric', 'am_fenrir', 'am_liam', 'am_michael', 'am_onyx', 'am_puck', 'am_santa',
  'bf_alice', 'bf_emma', 'bf_isabella', 'bf_lily', 'bm_daniel', 'bm_fable', 'bm_george', 'bm_lewis',
] as const;

const SCRIPT = fileURLToPath(new URL('../../py/kokoro_say.py', import.meta.url));

const str = (config: AdapterConfig, key: string, envName: string): string | undefined => {
  const v = config[key] ?? process.env[envName];
  return v === undefined || v === '' ? undefined : String(v);
};

function settingsOf(config: AdapterConfig): { voice: string; speed: number } {
  const voice = String(config['voice'] ?? 'af_heart');
  if (!(KOKORO_EN_VOICES as readonly string[]).includes(voice)) {
    throw new Error(`kokoro: "${voice}" is not one of its stock English voices (${KOKORO_EN_VOICES.join(', ')}); only stock voices, by name`);
  }
  const speed = config['speed'] === undefined ? 1 : Number(config['speed']);
  if (!(speed >= 0.5 && speed <= 2)) throw new Error(`kokoro: speed is 0.5..2, got ${String(config['speed'])}`);
  return { voice, speed };
}

const kokoro: VoiceAdapter = {
  id: 'kokoro',
  needsEnv: [],
  describe(config) {
    const { voice, speed } = settingsOf(config);
    return {
      model: 'kokoro-82m-v1.0',
      voice,
      langs: ['en'],
      settings: { speed },
      deterministic: true,
      needs: 'local-model',
      what: 'Kokoro-82M through ONNX Runtime on this machine; stock voices only',
    };
  },
  async say({ text, config }) {
    const { voice, speed } = settingsOf(config);
    const model = str(config, 'model', 'KOKORO_MODEL');
    const voices = str(config, 'voices', 'KOKORO_VOICES');
    if (!model || !voices) throw new Error('kokoro: name the model files: KOKORO_MODEL (kokoro-v1.0.onnx) and KOKORO_VOICES (voices-v1.0.bin), or --set model=... --set voices=...; see sound/README.md');
    const python = str(config, 'python', 'KOKORO_PYTHON') ?? 'python3';
    const dir = await mkdtemp(join(tmpdir(), 'mml-kokoro-'));
    const out = join(dir, 'say.wav');
    try {
      await runPython(python, { text, voice, speed, lang: voice.startsWith('b') ? 'en-gb' : 'en-us', model, voices, out });
      return decodeWav(new Uint8Array(await readFile(out)));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
};

function runPython(python: string, request: Record<string, unknown>): Promise<void> {
  return new Promise((resolve, reject) => {
    // -I: an isolated interpreter (no user site, no script folder on the path), so nothing next to the films is imported
    const child = spawn(python, ['-I', SCRIPT], { stdio: ['pipe', 'pipe', 'pipe'] });
    let err = '';
    child.stderr.on('data', (d: Buffer) => {
      err += d.toString('utf8');
    });
    child.on('error', (e: NodeJS.ErrnoException) => reject(new Error(e.code === 'ENOENT' ? `kokoro: no Python at "${python}"; set KOKORO_PYTHON to the one with kokoro-onnx installed` : e.message)));
    child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`kokoro: ${err.trim().split('\n').slice(-3).join(' | ') || `exit ${code}`}`))));
    child.stdin.end(JSON.stringify(request));
  });
}

export default kokoro;
