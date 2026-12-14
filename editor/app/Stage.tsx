/**
 * The preview: the film's own renderer (the player package) drawing the draft into a canvas at the playhead.
 *
 * One player per spec version and language: it loads the pictures the spec names, so an edit that adds or swaps media needs a
 * fresh one, and so does another language (a comic-flip layer flips on the words of the language the preview plays).
 * When the footage a scene points at cannot be opened (offline, blocked), the film is drawn from the stills on the scenes'
 * shelves instead, and the stage says so.
 * Drawing is asynchronous only when a clip frame has to be decoded; a procedural film draws in the same tick.
 */
import { FilmPlayer } from '@masia-media-lab/player';
import { loadCityWorld } from '@masia-media-lab/player/city';
import { ENGINE_LOADERS } from '@masia-media-lab/player/engines';
import type { FilmSpec } from '@masia-media-lab/spec';
import { useCallback, useEffect, useRef, useState } from 'react';
import { withStills } from '../src/footage';
import { activeLayers, momentAt, topFirst } from './model';

const MAX_PREVIEW_WIDTH = 960;

interface Props {
  spec: FilmSpec;
  tMs: number;
  /** The language the preview plays (the timeline's pick): the captions and a comic-flip layer's words follow it. */
  lang?: string;
  onReady?: () => void;
  /** The media the player could not open, each time a player is made: the artifacts panel marks them. */
  onMissing?: (srcs: string[]) => void;
}

export function Stage({ spec, tMs, lang, onReady, onMissing }: Props): React.ReactElement {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [player, setPlayer] = useState<FilmPlayer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const [stillsOnly, setStillsOnly] = useState(false);
  const ready = useRef(onReady);
  ready.current = onReady;
  const missed = useRef(onMissing);
  missed.current = onMissing;
  const wanted = useRef<number | null>(null);
  const busy = useRef(false);
  const played = spec.scenes.some((s) => !s.parked);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !played) return;
    let cancelled = false;
    let made: FilmPlayer | null = null;
    const create = (film: FilmSpec): Promise<FilmPlayer> =>
      FilmPlayer.create({
        spec: film,
        // media paths in the spec resolve against the folder the film file lives in, which the server serves under /media/
        specUrl: new URL('/media/film.json', window.location.href).href,
        canvas,
        scale: Math.min(1, MAX_PREVIEW_WIDTH / spec.size.w),
        captions: 'sentence',
        ...(lang !== undefined ? { lang } : {}),
        // fetched only when the film has a city layer, and each engine only when the film has its layer
        city: loadCityWorld,
        engines: ENGINE_LOADERS,
      });
    create(spec)
      .then(async (first) => {
        const footageMissing = new Set(
          spec.scenes.flatMap((s) => s.layers.filter((l) => l.kind === 'video' && l.src && first.assets.missing.has(l.src)).map((l) => l.src as string)),
        );
        if (footageMissing.size === 0 || cancelled) return { p: first, stills: false };
        first.dispose();
        return { p: await create(withStills(spec, footageMissing)), stills: true };
      })
      .then(({ p, stills }) => {
        if (cancelled) {
          p.dispose();
          return;
        }
        made = p;
        setMissing([...p.assets.missing]);
        missed.current?.([...p.assets.missing]);
        setStillsOnly(stills);
        setProblem(null);
        setPlayer(p);
      })
      .catch((err: unknown) => {
        if (!cancelled) setProblem(err instanceof Error ? err.message : String(err));
      });
    return () => {
      cancelled = true;
      made?.dispose();
    };
  }, [spec, played, lang]);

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
  const top = moment ? topFirst(activeLayers(moment.scene, moment.localMs))[0] : undefined;
  return (
    <div className="pic stage" style={box} data-testid="stage">
      <canvas ref={canvasRef} className="film" />
      {moment ? (
        <span className="hud at-l">
          {moment.scene.id}
          {moment.inPause ? ' · pause' : top ? ` · ${top.id}` : ''}
        </span>
      ) : null}
      <span className="hud at-r num">
        {spec.size.w} × {spec.size.h} · {spec.fps} fps
      </span>
      {moment && moment.scene.layers.length === 0 ? (
        <div className="pic-empty">
          <b>Nothing to draw yet</b>
          <span>{moment.scene.id} has no layers. Add one in the inspector, or ask the prompt to build it.</span>
        </div>
      ) : null}
      {problem ? <div className="stage-note bad">{problem}</div> : null}
      {stillsOnly ? <div className="stage-note">The footage could not be opened (offline?): the stills are shown. Sound is off.</div> : null}
      {!problem && !stillsOnly && missing.length > 0 ? <div className="stage-note">Not drawn (media not found or an engine that could not start): {missing.join(', ')}</div> : null}
    </div>
  );
}
