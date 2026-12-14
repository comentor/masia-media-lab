/**
 * The preview: the film's own renderer (the player package) drawing the draft into a canvas at the playhead.
 *
 * One player per spec version and language: it loads the pictures the spec names, so an edit that adds or swaps media needs a
 * fresh one, and so does another language (a comic-flip layer flips on the words of the language the preview plays).
 * The published cut is drawn at the rung the quality setting picks (auto: the rung as tall as the picture on the screen that the
 * network carries, src/footage.ts) and the canvas is made that tall; the film file keeps the rung it names. When that rung cannot
 * be opened the smallest one is tried, and when the footage cannot be opened at all (offline, blocked) the film is drawn from the
 * stills on the scenes' shelves instead; the stage says which.
 * Drawing is asynchronous only when a clip frame has to be decoded; a procedural film draws in the same tick.
 */
import { FilmPlayer } from '@masia-media-lab/player';
import { loadCityWorld } from '@masia-media-lab/player/city';
import { ENGINE_LOADERS } from '@masia-media-lab/player/engines';
import type { FilmSpec } from '@masia-media-lab/spec';
import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_RUNG, RUNG_INFO, atRung, playsCut, rungFor, withRung, withStills, type FootageRung, type PictureQuality } from '../src/footage';
import { captionFallback, langName, momentAt, stageLabel } from './model';

/** What the browser says of its network (Chromium's Network Information API; other browsers say nothing). */
interface Connection {
  downlink?: number;
  saveData?: boolean;
  effectiveType?: string;
}
/** How long the stage keeps its size before the rung for it is picked. */
const SETTLE_MS = 200;
/** A player that takes longer than this to make is shown as loading; a quicker one (most edits) does not flash the note. */
const LOADING_AFTER_MS = 250;

interface Props {
  spec: FilmSpec;
  tMs: number;
  /** The language the preview plays (the timeline's pick): the captions and a comic-flip layer's words follow it. */
  lang?: string;
  onReady?: () => void;
  /** The media the player could not open, each time a player is made: the artifacts panel marks them. */
  onMissing?: (srcs: string[]) => void;
  /** The picture quality setting (default auto). */
  quality?: PictureQuality;
  /** The rung drawn now, each time it changes: what an auto setting came to. */
  onRung?: (rung: FootageRung) => void;
}

export function Stage({ spec, tMs, lang, onReady, onMissing, quality = 'auto', onRung }: Props): React.ReactElement {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [player, setPlayer] = useState<FilmPlayer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const [stillsOnly, setStillsOnly] = useState(false);
  // the engines and media of this version are still being fetched: the canvas holds the last picture drawn, or none
  const [loading, setLoading] = useState(false);
  const ready = useRef(onReady);
  ready.current = onReady;
  const missed = useRef(onMissing);
  missed.current = onMissing;
  const wanted = useRef<number | null>(null);
  const busy = useRef(false);
  const played = spec.scenes.some((s) => !s.parked);
  const boxRef = useRef<HTMLDivElement>(null);
  /** The rung an auto setting comes to for this screen and network; null until the stage is measured. */
  const [autoRung, setAutoRung] = useState<FootageRung | null>(null);
  /** The rung the picture is drawn at now: the one picked, or the smallest when the one picked could not be opened. */
  const [drawn, setDrawn] = useState<FootageRung | null>(null);
  /** The rungs that could not be opened while the smallest could: not tried again on the next edit. */
  const failed = useRef(new Set<FootageRung>());
  const rung = quality === 'auto' ? autoRung : quality;
  const rungReported = useRef(onRung);
  rungReported.current = onRung;

  // measured once the stage has kept its size for a moment, so the first player is made for the laid-out page (the panels around
  // the stage settle after it mounts), and again when it is resized for good (a drag of the window ends)
  useEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const measure = (): void => {
      const net = (navigator as Navigator & { connection?: Connection }).connection;
      setAutoRung(rungFor('auto', { pixelHeight: box.clientHeight * (window.devicePixelRatio || 1), downlinkMbps: net?.downlink, saveData: net?.saveData, effectiveType: net?.effectiveType }));
    };
    const watch = new ResizeObserver(() => {
      clearTimeout(settle);
      settle = setTimeout(measure, SETTLE_MS);
    });
    watch.observe(box);
    return () => {
      watch.disconnect();
      clearTimeout(settle);
    };
  }, [played]);
  useEffect(() => {
    if (drawn !== null) rungReported.current?.(drawn);
  }, [drawn]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !played || rung === null) return;
    let cancelled = false;
    let made: FilmPlayer | null = null;
    const slow = setTimeout(() => setLoading(true), LOADING_AFTER_MS);
    // the canvas is as tall as the rung drawn: a 1080p picture is not drawn into a 540 px canvas
    const scale = Math.min(1, RUNG_INFO[rung].height / spec.size.h);
    const create = (film: FilmSpec): Promise<FilmPlayer> =>
      FilmPlayer.create({
        spec: film,
        // media paths in the spec resolve against the folder the film file lives in, which the server serves under /media/
        specUrl: new URL('/media/film.json', window.location.href).href,
        canvas,
        scale,
        captions: 'sentence',
        ...(lang !== undefined ? { lang } : {}),
        // fetched only when the film has a city layer, and each engine only when the film has its layer
        city: loadCityWorld,
        engines: ENGINE_LOADERS,
      });
    /** The film's own video sources the player `p` drawing `at` could not open (named as the film file names them). */
    const footageMissing = (p: FilmPlayer, at: FootageRung): Set<string> =>
      new Set(spec.scenes.flatMap((s) => s.layers.filter((l) => l.kind === 'video' && l.src && p.assets.missing.has(atRung(l.src, at))).map((l) => l.src as string)));
    /** What the player missed, named as the film file names it: the panels mark the film's own sources. */
    const asNamed = (p: FilmPlayer, at: FootageRung): string[] => {
      const named = new Set<string>();
      for (const src of p.assets.missing) {
        const own = spec.scenes.flatMap((s) => s.layers.filter((l) => l.kind === 'video' && l.src && atRung(l.src, at) === src).map((l) => l.src as string));
        for (const o of own.length > 0 ? own : [src]) named.add(o);
      }
      return [...named];
    };
    const want = failed.current.has(rung) ? DEFAULT_RUNG : rung;
    create(withRung(spec, want))
      .then(async (first) => {
        if (cancelled || footageMissing(first, want).size === 0) return { p: first, stills: false, at: want };
        first.dispose();
        // the rung picked could not be opened: the smallest, then the stills
        if (want !== DEFAULT_RUNG && playsCut(spec)) {
          const small = await create(withRung(spec, DEFAULT_RUNG));
          if (cancelled || footageMissing(small, DEFAULT_RUNG).size === 0) {
            failed.current.add(want);
            return { p: small, stills: false, at: DEFAULT_RUNG };
          }
          small.dispose();
        }
        const own = footageMissing(first, want);
        return { p: await create(withStills(withRung(spec, DEFAULT_RUNG), new Set([...own].map((src) => atRung(src, DEFAULT_RUNG))))), stills: true, at: DEFAULT_RUNG };
      })
      .then(({ p, stills, at }) => {
        if (cancelled) {
          p.dispose();
          return;
        }
        made = p;
        clearTimeout(slow);
        setLoading(false);
        setMissing(asNamed(p, at));
        missed.current?.(asNamed(p, at));
        setDrawn(at);
        setStillsOnly(stills);
        setProblem(null);
        setPlayer(p);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        clearTimeout(slow);
        setLoading(false);
        setProblem(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
      clearTimeout(slow);
      made?.dispose();
    };
  }, [spec, played, lang, rung]);

  const pump = useCallback(async (p: FilmPlayer): Promise<void> => {
    if (busy.current) return;
    busy.current = true;
    try {
      while (wanted.current !== null) {
        const at = wanted.current;
        wanted.current = null;
        await p.show(at);
        ready.current?.();
      }
    } catch (err) {
      setProblem(err instanceof Error ? err.message : String(err));
    } finally {
      busy.current = false;
    }
  }, []);

  useEffect(() => {
    if (!player) return;
    wanted.current = Math.max(0, Math.min(tMs, player.totalMs - 1));
    void pump(player);
  }, [player, tMs, pump]);

  const box = { aspectRatio: `${spec.size.w} / ${spec.size.h}`, ['--ar' as string]: String(spec.size.w / spec.size.h) } as React.CSSProperties;
  if (!played) {
    return (
      <div className="pic stage empty" style={box}>
        <div className="pic-empty">
          <b>No scene is played</b>
          <span>Every scene is parked. Unpark one in the scene list, or add a scene.</span>
        </div>
      </div>
    );
  }

  const moment = momentAt(spec, tMs);
  const shownLang = lang ?? spec.languages[0] ?? 'en';
  const fell = moment && !loading ? captionFallback(moment, shownLang) : null;
  return (
    <div className="pic stage" style={box} data-testid="stage" aria-busy={loading} ref={boxRef}>
      <canvas ref={canvasRef} className="film" />
      {moment ? <span className={`hud at-l${loading ? ' wait' : ''}`}>{stageLabel(moment, loading)}</span> : null}
      {fell ? (
        <span className="hud at-l2" title={`${fell.sentenceId} has no ${langName(shownLang)} text: the caption falls back to ${langName(fell.shown)}`}>
          Caption in {langName(fell.shown)} · no {langName(shownLang)} text
        </span>
      ) : null}
      <span className="hud at-r num" data-testid="stage-size">
        {spec.size.w} × {spec.size.h} · {spec.fps} fps{drawn !== null && playsCut(spec) && !stillsOnly ? ` · footage ${drawn}` : ''}
      </span>
      {moment && moment.scene.layers.length === 0 ? (
        <div className="pic-empty">
          <b>Nothing to draw yet</b>
          <span>{moment.scene.id} has no layers. Add one in the inspector, or ask the prompt to build it.</span>
        </div>
      ) : null}
      {loading && !problem ? <div className="stage-note">Loading the preview: the engines and media of this version.{player ? ' The picture is the last one drawn.' : ''}</div> : null}
      {problem ? <div className="stage-note bad">{problem}</div> : null}
      {loading ? null : stillsOnly ? <div className="stage-note">The footage could not be opened (offline?): the stills are shown. Sound is off.</div> : null}
      {loading || stillsOnly || drawn === null || rung === null || drawn === rung || !playsCut(spec) ? null : (
        <div className="stage-note">The {rung} picture could not be opened: the {drawn} one is shown.</div>
      )}
      {!loading && !problem && !stillsOnly && missing.length > 0 ? <div className="stage-note">Not drawn (media not found or an engine that could not start): {missing.join(', ')}</div> : null}
    </div>
  );
}
