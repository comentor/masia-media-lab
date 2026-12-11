// Small builders shared by the example generators. Not part of the package API.
import { validate, hasErrors } from '../src/index.ts';

/** Estimated narration pacing: the published English cut speaks about 14 characters per second. */
export const CPS = 14;

/**
 * Lay sentences out one after another. `texts` are English sentences; timing is an estimate from text length
 * (the real film uses word-aligned voice timing). Returns sentences and the time the last one ends.
 */
export function narrate(sceneId, texts, { lead = 500, gap = 350, cps = CPS } = {}) {
  let at = lead;
  const sentences = texts.map((text, i) => {
    const len = Math.round((text.length / cps) * 1000);
    const s = { id: `${sceneId}.${i + 1}`, text: { en: text }, startMs: at, endMs: at + len };
    at += len + gap;
    return s;
  });
  return { sentences, endMs: sentences.length ? sentences[sentences.length - 1].endMs : 0 };
}

export const roundUp = (ms, step = 100) => Math.ceil(ms / step) * step;

export function layer(partial) {
  return { z: 0, opacity: 1, ...partial };
}

export function assertValid(spec, { allowWarnings = true } = {}) {
  const problems = validate(spec);
  const errors = problems.filter((p) => p.severity === 'error');
  const warnings = problems.filter((p) => p.severity === 'warning');
  if (errors.length || (!allowWarnings && warnings.length)) {
    const lines = problems.map((p) => '  ' + p.severity + ' ' + p.kind + ' ' + p.path + ' - ' + p.message);
    throw new Error(['generated film is not valid'].concat(lines).join(String.fromCharCode(10)));
  }
  return { errors, warnings };
}
