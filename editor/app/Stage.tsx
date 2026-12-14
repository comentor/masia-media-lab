/**
 * The preview: the film's own renderer (the player package) drawing the draft into a canvas at the playhead.
 *
 * One player per spec version: it loads the pictures the spec names, so an edit that adds or swaps media needs a fresh one.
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
import { momentAt } from './model';

const MAX_PREVIEW_WIDTH = 960;

export function Stage({ spec, tMs, onReady }: { spec: FilmSpec; tMs: number; onReady?: () => void }): React.ReactElement {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [player, setPlayer] = useState<FilmPlayer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const [stillsOnly, setStillsOnly] = useState(false);
  const ready = useRef(onReady);
  ready.current = onReady;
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
  }, [spec, played]);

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

  const aspect = `${spec.size.w} / ${spec.size.h}`;
  if (!played) return <div className="stage empty" style={{ aspectRatio: aspect }}>The film has no played scenes.</div>;

  const moment = momentAt(spec, tMs);
  return (
    <div className="stage" style={{ aspectRatio: aspect }} data-testid="stage">
      <canvas ref={canvasRef} className="film" />
      {moment ? (
        <div className="hud">
          <span>
            {moment.scene.id} · {moment.scene.title}
          </span>
          <span>
            {(moment.localMs / 1000).toFixed(1)} s{moment.inPause ? ' (pause)' : ''}
          </span>
        </div>
      ) : null}
      {problem ? <div className="stage-note bad">{problem}</div> : null}
      {stillsOnly ? <div className="stage-note">The footage could not be opened (offline?): the stills are shown. Sound is off.</div> : null}
      {!problem && !stillsOnly && missing.length > 0 ? <div className="stage-note">Not drawn (media not found or an engine that could not start): {missing.join(', ')}</div> : null}
    </div>
  );
}
