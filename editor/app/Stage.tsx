/**
 * The preview. Until the player package is wired in this is a stand-in: it draws the layers that are on at the playhead as
 * labelled cards (generators as their CSS look), moved by the same camera maths the player uses, so a camera edit, a layer
 * shelved or a scene reordered is visible. It is NOT the film's renderer.
 */
import { layerView, sampleCamera, type FilmSpec, type Layer } from '@mml/spec';
import { activeLayers, activeSentence, basenameOf, momentAt, pickLang } from './model';

function Visual({ layer }: { layer: Layer }): React.ReactElement {
  const p = layer.params ?? {};
  if (layer.kind === 'procedural') {
    if (layer.generator === 'gradient') {
      const background = `linear-gradient(${Number(p['angleDeg'] ?? 180)}deg, ${String(p['from'] ?? '#0b1030')}, ${String(p['to'] ?? '#5b7fb5')})`;
      return <div className="visual fill" style={{ background }} />;
    }
    if (layer.generator === 'solid') return <div className="visual fill" style={{ background: String(p['color'] ?? '#111') }} />;
    if (layer.generator === 'starfield') {
      return (
        <div
          className="visual fill stars"
          style={{ backgroundImage: 'radial-gradient(1.5px 1.5px at 20% 30%, #fff, transparent), radial-gradient(1px 1px at 70% 20%, #fff, transparent), radial-gradient(1.5px 1.5px at 45% 75%, #fff, transparent), radial-gradient(1px 1px at 85% 60%, #fff, transparent), radial-gradient(1px 1px at 10% 80%, #fff, transparent)', backgroundSize: '210px 160px' }}
        />
      );
    }
    return <div className="visual card">{layer.generator ?? 'procedural'}</div>;
  }
  if (layer.kind === 'text') {
    const value = layer.text ? Object.values(layer.text.value)[0] : '';
    return <div className={`visual text ${layer.text?.style ?? 'caption'}`}>{value}</div>;
  }
  return (
    <div className="visual card">
      <span className="tag">{layer.kind}</span> {basenameOf(layer.src)}
    </div>
  );
}

export function Stage({ spec, tMs }: { spec: FilmSpec; tMs: number }): React.ReactElement {
  const moment = momentAt(spec, tMs);
  const aspect = `${spec.size.w} / ${spec.size.h}`;
  if (!moment) return <div className="stage empty" style={{ aspectRatio: aspect }}>The film has no played scenes.</div>;

  const { scene, localMs } = moment;
  const camera = sampleCamera(scene.camera, localMs);
  const layers = activeLayers(scene, localMs);
  const sentence = activeSentence(scene, localMs);
  const masiaOn = scene.masia !== undefined && localMs >= scene.masia.startMs && localMs < scene.masia.endMs;

  return (
    <div className="stage" style={{ aspectRatio: aspect }} data-testid="stage">
      {layers.map((layer) => {
        const v = layerView(camera, layer);
        return (
          <div
            key={layer.id}
            className="layer"
            style={{
              opacity: layer.opacity,
              mixBlendMode: layer.blend === 'screen' || layer.blend === 'multiply' ? layer.blend : 'normal',
              transform: `translate(${v.dx * 100}%, ${v.dy * 100}%) scale(${v.scale}) rotate(${v.rotDeg}deg)`,
            }}
          >
            <Visual layer={layer} />
          </div>
        );
      })}
      {masiaOn && scene.masia ? (
        <div
          className="masia-seat"
          title="Masia (character overlay)"
          style={{ left: `${scene.masia.seat.x * 100}%`, top: `${scene.masia.seat.y * 100}%`, height: `${scene.masia.seat.scale * 100}%`, transform: `translate(-50%, -50%) rotate(${scene.masia.seat.tiltDeg}deg)` }}
        >
          {scene.masia.porthole ? 'porthole' : 'M'}
        </div>
      ) : null}
      <div className="hud">
        <span>{scene.id} · {scene.title}</span>
        <span>{(localMs / 1000).toFixed(1)} s{moment.inPause ? ' (pause)' : ''}</span>
      </div>
      {sentence ? <div className="caption">{pickLang(sentence.text, spec.languages)}</div> : null}
      <div className="stand-in">stand-in preview</div>
    </div>
  );
}
