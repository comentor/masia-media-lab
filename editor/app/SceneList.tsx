import { useState } from 'react';
import type { FilmSpec } from '@masia-media-lab/spec';
import { moveId, seconds } from './model';

interface Props {
  spec: FilmSpec;
  selected: string | null;
  onSelect: (id: string) => void;
  onReorder: (order: string[]) => void;
  onPark: (id: string, parked: boolean) => void;
}

/** Every scene in list order, parked ones dimmed. Dragging a row sends the new order of ALL ids, like the production tool. */
export function SceneList({ spec, selected, onSelect, onReorder, onPark }: Props): React.ReactElement {
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const ids = spec.scenes.map((s) => s.id);

  return (
    <ol className="scenes" data-testid="scene-list">
      {spec.scenes.map((scene, index) => (
        <li
          key={scene.id}
          draggable
          className={[scene.id === selected ? 'sel' : '', scene.parked ? 'parked' : '', over === index && dragFrom !== null && dragFrom !== index ? 'over' : ''].join(' ')}
          onClick={() => onSelect(scene.id)}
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
          <span className="grip" aria-hidden>⋮⋮</span>
          <span className="sid">{scene.id}</span>
          <span className="title">{scene.title}</span>
          <span className="dur">{seconds(scene.durMs)}</span>
          <button
            type="button"
            className="mini"
            title={scene.parked ? 'Unpark: the film plays it again' : 'Park: the film skips it'}
            onClick={(e) => {
              e.stopPropagation();
              onPark(scene.id, !scene.parked);
            }}
          >
            {scene.parked ? 'unpark' : 'park'}
          </button>
        </li>
      ))}
    </ol>
  );
}
