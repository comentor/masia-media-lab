import { beforeAll, describe, expect, it } from 'vitest';
import { buildCity } from '../src/city';
import { flightPath, MINI_FLIGHT, type FlightPath } from '../src/flight';
import { planRungs } from '../src/rungs';
import { frameAtTime, rungAtDistance, rungName, timelineMarkers, type Marker } from '../src/timeline';

let path: FlightPath;
let markers: Marker[];
beforeAll(() => {
  const city = buildCity(1);
  path = flightPath(planRungs(city, MINI_FLIGHT).rungs, MINI_FLIGHT);
  markers = timelineMarkers(path);
});

describe('timeline: one marker per beat of the flight', () => {
  it('the markers are the beats of flightPath, in order: sphere, grono, node, city', () => {
    expect(markers.map((m) => m.id)).toEqual(path.beats.map((b) => b.id));
    expect(markers.map((m) => m.id)).toEqual(['sphere', 'grono', 'node', 'city']);
  });

  it('a marker sits at its beat time, and its window is the beat window', () => {
    markers.forEach((m, k) => {
      const b = path.beats[k]!;
      expect(m.at).toBe(b.at);
      expect(m.start).toBe(b.start);
      expect(m.end).toBe(b.end);
    });
  });

  it('a marker jumps to the frame the bake renders for the beat (beats.json frameAt), and its window frames', () => {
    markers.forEach((m, k) => {
      const b = path.beats[k]!;
      expect(m.frame).toBe(b.frameAt);
      expect(m.frameStart).toBe(b.frameStart);
      expect(m.frameEnd).toBe(b.frameEnd);
    });
  });

  it('on the track a marker is at its time over the flight length, inside 0..1 and in order', () => {
    for (const m of markers) expect(m.x).toBe(m.at / MINI_FLIGHT.seconds);
    for (const m of markers) { expect(m.x).toBeGreaterThanOrEqual(0); expect(m.x).toBeLessThanOrEqual(1); }
    for (let k = 1; k < markers.length; k += 1) expect(markers[k]!.x).toBeGreaterThan(markers[k - 1]!.x);
  });
});

describe('timeline: time, frames and rungs', () => {
  it('a frame time maps back to its frame, and times past the end stop on the last frame', () => {
    for (let i = 0; i < path.frames; i += 1) expect(frameAtTime(path, path.frameTime(i))).toBe(i);
    expect(frameAtTime(path, MINI_FLIGHT.seconds)).toBe(path.frames - 1);
    expect(frameAtTime(path, -1)).toBe(0);
  });

  it('a rung distance is that rung exactly; in between, the index the flight itself reports', () => {
    path.rungs.forEach((r, k) => expect(rungAtDistance(path.rungs, r.distance)).toBe(k));
    for (let i = 0; i < path.frames; i += 7) {
      const cam = path.cameraAt(path.frameTime(i));
      expect(rungAtDistance(path.rungs, cam.distance)).toBeCloseTo(cam.rung, 6);
    }
    expect(rungAtDistance(path.rungs, 1)).toBe(0);
    expect(rungAtDistance(path.rungs, 1e9)).toBe(path.rungs.length - 1);
  });

  it('a fractional rung index is named after the nearest rung', () => {
    expect(rungName(path, 0)).toBe('sphere');
    expect(rungName(path, 1.49)).toBe('grono');
    expect(rungName(path, 1.51)).toBe('node');
    expect(rungName(path, 3)).toBe('city');
    expect(rungName(path, 9)).toBe('city');
  });
});
