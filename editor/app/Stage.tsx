/**
 * The preview: the film's own renderer (the player package) drawing the draft into a canvas at the playhead.
 *
 * One player per spec version: it loads the pictures the spec names, so an edit that adds or swaps media needs a fresh one.
 * Drawing is asynchronous only when a clip frame has to be decoded; a procedural film draws in the same tick.
 */
import { FilmPlayer } from '@mml/player';
import type { FilmSpec } from '@mml/spec';
import { useCallback, useEffect, useRef, useState } from 'react';
import { momentAt } from './model';

/** The player carries its own copy of the spec types until the packages share one; the data is the same. */
type PlayerSpec = Parameters<typeof FilmPlayer.create>[0]['spec'];

const MAX_PREVIEW_WIDTH = 960;

export function Stage({ spec, tMs }: { spec: FilmSpec; tMs: number }): React.ReactElement {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [player, setPlayer] = useState<FilmPlayer | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [missing, setMissing] = useState<string[]>([]);
  const wanted = useRef<number | null>(null);
  const busy = useRef(false);
  const played = spec.scenes.some((s) => !s.parked);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !played) return;
    let cancelled = false;
    let made: FilmPlayer | null = null;
    FilmPlayer.create({
      spec: spec as unknown as PlayerSpec,
      // media paths in the spec resolve against the folder the film file lives in, which the server serves under /media/
      specUrl: new URL('/media/film.json', window.location.href).href,
      canvas,
      scale: Math.min(1, MAX_PREVIEW_WIDTH / spec.size.w),
      captions: 'sentence',
    })
      .then((p) => {
        if (cancelled) {
          p.dispose();
          return;
        }
        made = p;
        setMissing([...p.assets.missing]);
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
      {!problem && missing.length > 0 ? <div className="stage-note">Media not found, placeholders drawn: {missing.join(', ')}</div> : null}
    </div>
  );
}
