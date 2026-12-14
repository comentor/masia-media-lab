import { useEffect, useRef, useState } from 'react';
import type { FilmSpec, Scene } from '@masia-media-lab/spec';
import { Icon, kindIcon } from './icons';
import { Menu } from './Menu';
import { clock, mediaUrl, moveId, sceneThumb, secText, totalDurationMs } from './model';

interface Props {
  spec: FilmSpec;
  selected: string | null;
  onSelect: (id: string) => void;
  onReorder: (order: string[]) => void;
  onPark: (id: string, parked: boolean) => void;
  onAdd: () => void;
  /** Marks a scene row carries besides «Parked»: a neural pass, an out-of-date one. */
  flags?: (scene: Scene) => React.ReactNode;
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * The film's scenes in order, one list the keyboard walks: ↑ ↓ select, Alt + ↑ ↓ move the selected scene (the same new order of
 * ALL ids a drag sends), the ⋯ menu parks. Parked scenes stay in the list, dimmed; the film skips them.
 */
export function SceneList({ spec, selected, onSelect, onReorder, onPark, onAdd, flags }: Props): React.ReactElement {
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const rows = useRef(new Map<string, HTMLLIElement>());
  const keyed = useRef(false);
  const ids = spec.scenes.map((s) => s.id);
  const parked = spec.scenes.filter((s) => s.parked).length;

  // a scene chosen from the keyboard takes the focus with it, so the next arrow goes on from there
  useEffect(() => {
    if (!keyed.current || !selected) return;
    keyed.current = false;
    const row = rows.current.get(selected);
    row?.focus();
    row?.scrollIntoView({ block: 'nearest' });
  }, [selected, spec]);

  const move = (index: number, by: number): void => {
    const to = index + by;
    if (to < 0 || to >= ids.length) return;
    keyed.current = true;
    onReorder(moveId(ids, index, to));
  };

  const onKey = (e: React.KeyboardEvent<HTMLLIElement>, index: number): void => {
    if (e.target !== e.currentTarget) return;
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0;
    if (step !== 0) {
      e.preventDefault();
      if (e.altKey) return move(index, step);
      const next = spec.scenes[index + step];
      if (next) {
        keyed.current = true;
        onSelect(next.id);
      }
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      const next = e.key === 'Home' ? spec.scenes[0] : spec.scenes[spec.scenes.length - 1];
      if (next) {
        keyed.current = true;
        onSelect(next.id);
      }
    }
  };

  return (
    <aside className="lib" aria-label="Scenes">
      <div className="lib-head">
        <h2>Scenes</h2>
        <span className="sub num">
          {spec.scenes.length - parked} · {clock(totalDurationMs(spec))}
        </span>
        <button type="button" className="ibtn" aria-label="Add scene" title="Add a 5 s scene after the selected one" onClick={onAdd}>
          <Icon name="plus" />
        </button>
      </div>
      <ul className="lib-list" role="listbox" aria-label="Scenes in film order" data-testid="scene-list">
        {spec.scenes.map((scene, index) => {
          const thumb = sceneThumb(scene);
          const isSel = scene.id === selected;
          return (
            <li
              key={scene.id}
              ref={(el) => {
                if (el) rows.current.set(scene.id, el);
                else rows.current.delete(scene.id);
              }}
              role="option"
              aria-selected={isSel}
              tabIndex={isSel || (selected === null && index === 0) ? 0 : -1}
              title={`${scene.id} · ${scene.title}`}
              draggable
              className={['scn', scene.parked ? 'parked' : '', over === index && dragFrom !== null && dragFrom !== index ? 'over' : ''].filter(Boolean).join(' ')}
              onClick={() => onSelect(scene.id)}
              onKeyDown={(e) => onKey(e, index)}
              onDragStart={(e) => {
                setDragFrom(index);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData('text/plain', scene.id);
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setOver(index);
              }}
              onDragEnd={() => {
                setDragFrom(null);
                setOver(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragFrom !== null && dragFrom !== index) onReorder(moveId(ids, dragFrom, index));
                setDragFrom(null);
                setOver(null);
              }}
            >
              {thumb ? (
                <img className="scn-th" src={mediaUrl(thumb)} alt="" loading="lazy" draggable={false} onError={(e) => (e.currentTarget.style.visibility = 'hidden')} />
              ) : (
                <span className="scn-th">
                  <Icon name={kindIcon(scene.layers[scene.layers.length - 1]?.kind ?? 'data')} />
                </span>
              )}
              <span className="scn-tt">
                <span className="no">{scene.id}</span>
                <span className="title">{scene.title}</span>
              </span>
              <span className="scn-meta">
                {secText(scene.durMs)} s · {plural(scene.layers.length, 'layer')}
              </span>
              <span className="scn-flags">
                {scene.parked ? <span className="tag">Parked</span> : null}
                {flags?.(scene)}
                <span className="scn-more">
                  <Menu
                    label="Scene actions"
                    className="ibtn sm"
                    items={[
                      { label: scene.parked ? 'Unpark' : 'Park', onPick: () => onPark(scene.id, !scene.parked) },
                      { label: 'Move up', disabled: index === 0, onPick: () => move(index, -1) },
                      { label: 'Move down', disabled: index === ids.length - 1, onPick: () => move(index, 1) },
                    ]}
                  />
                </span>
              </span>
            </li>
          );
        })}
      </ul>
      <div className="lib-foot">
        <span className="num">Parked · {parked}</span>
        <span>Alt + ↑↓ moves</span>
      </div>
    </aside>
  );
}
