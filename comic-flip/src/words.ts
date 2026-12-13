/**
 * Word tables of the narration: `{ words: [{ text, startMs, endMs }] }`, ms from the start of the scene (the published cuts'
 * sidecars, one table per language and scene). A knob names a word; the word is found in the table, so no millisecond of a
 * word is ever typed into code or params.
 */
export interface Word {
  text: string;
  startMs: number;
  endMs: number;
}

export interface WordTable {
  lang?: string;
  words: Word[];
}

export interface MatchRule {
  /** Edits (insert, delete, substitute) a heard word may differ by, for wanted words of at least `editsFromLen` letters. */
  maxEdits: number;
  editsFromLen: number;
}

export function editDistance(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    let prev = d[0] as number;
    d[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cur = d[j] as number;
      d[j] = Math.min((d[j] as number) + 1, (d[j - 1] as number) + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
  }
  return d[b.length] as number;
}

/** Lower case, punctuation and quotes off: "texts," and "“make" are "texts" and "make". */
export const normWord = (s: string): string => s.toLocaleLowerCase().replace(/[.,:;!?«»"“”„'’…—–()-]/g, '');

export const wordMatches = (heard: string, want: string, rule: MatchRule): boolean => {
  const h = normWord(heard);
  const w = normWord(want);
  return h === w || (w.length >= rule.editsFromLen && editDistance(h, w) <= rule.maxEdits);
};

export function parseWordTable(raw: unknown, name = 'word table'): WordTable {
  const t = raw as WordTable | null;
  if (!t || !Array.isArray(t.words)) throw new Error(`${name}: no "words" array`);
  for (const [i, w] of t.words.entries()) {
    if (typeof w?.text !== 'string' || !Number.isFinite(w.startMs) || !Number.isFinite(w.endMs) || w.endMs < w.startMs) {
      throw new Error(`${name}: word ${i} is not { text, startMs, endMs }`);
    }
  }
  return t;
}

/** The `nth` match (from 1) of `want` in the table, or an error that says what was looked for. */
export function findWord(table: WordTable, want: string, nth: number, rule: MatchRule, name = 'word table'): Word & { index: number } {
  let seen = 0;
  for (const [index, w] of table.words.entries()) {
    if (wordMatches(w.text, want, rule)) {
      seen += 1;
      if (seen === nth) return { ...w, index };
    }
  }
  throw new Error(`${name}: "${want}" #${nth} is not in the narration (${seen} match${seen === 1 ? '' : 'es'})`);
}
