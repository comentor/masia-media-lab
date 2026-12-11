import { clamp01 } from '../time/easing.ts';
import { hash2 } from '../gen/prng.ts';
import type { MasiaOverlay } from '../types.ts';

const FADE_MS = 300;

/**
 * Masia as a placeholder glyph: a warm glowing orb with two eyes and a mouth. The production character is a rendered
 * sphere with her own animation; this stand-in keeps the same contract (a seat on the frame, a span on the scene's
 * clock, an optional porthole) so the film's timing and composition can be judged without her assets.
 *
 * seat.x, seat.y: the orb's center as a fraction of the frame; seat.scale: its diameter as a fraction of the frame
 * height; seat.tiltDeg: roll. She blinks about every 3.4 s (phase from the span's start, no random calls) and her mouth
 * moves while `speaking`.
 */
export function drawMasia(
  ctx: CanvasRenderingContext2D,
  overlay: MasiaOverlay,
  localMs: number,
  frame: { w: number; h: number },
  speaking: boolean,
): void {
  if (localMs < overlay.startMs || localMs >= overlay.endMs) return;
  const fade = clamp01(Math.min(localMs - overlay.startMs, overlay.endMs - localMs) / FADE_MS);
  const t = (localMs - overlay.startMs) / 1000;
  const r = (overlay.seat.scale * frame.h) / 2;
  const cx = overlay.seat.x * frame.w;
  const cy = overlay.seat.y * frame.h + Math.sin(t * Math.PI * 0.7) * r * 0.04;

  ctx.save();
  ctx.globalAlpha *= fade;
  ctx.translate(cx, cy);
  ctx.rotate((overlay.seat.tiltDeg * Math.PI) / 180);

  if (overlay.porthole) {
    const pr = r * 1.32;
    const dark = ctx.createRadialGradient(0, 0, pr * 0.2, 0, 0, pr);
    dark.addColorStop(0, '#1a1f3c');
    dark.addColorStop(1, '#05070f');
    ctx.fillStyle = dark;
    ctx.beginPath();
    ctx.arc(0, 0, pr, 0, Math.PI * 2);
    ctx.fill();
    ctx.lineWidth = r * 0.12;
    ctx.strokeStyle = '#8b93a8';
    ctx.stroke();
    ctx.lineWidth = r * 0.03;
    ctx.strokeStyle = '#d6dbea';
    ctx.beginPath();
    ctx.arc(0, 0, pr + r * 0.05, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, 0, pr, 0, Math.PI * 2);
    ctx.clip();
  }

  const glow = ctx.createRadialGradient(0, 0, r * 0.8, 0, 0, r * 1.7);
  glow.addColorStop(0, 'rgba(255,190,140,0.35)');
  glow.addColorStop(1, 'rgba(255,190,140,0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, 0, r * 1.7, 0, Math.PI * 2);
  ctx.fill();

  const body = ctx.createRadialGradient(-r * 0.3, -r * 0.35, r * 0.1, 0, 0, r);
  body.addColorStop(0, '#fff1c9');
  body.addColorStop(0.55, '#ffb48a');
  body.addColorStop(1, '#d1607a');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.fill();

  // blink: closed for 130 ms every ~3.4 s; each span has its own phase
  const period = 3.4;
  const phase = hash2(Math.round(overlay.startMs), 7) * period;
  const inCycle = (t + phase) % period;
  const eyeOpen = inCycle > period - 0.13 ? 0.12 : 1;
  ctx.fillStyle = '#3a1d2e';
  for (const sx of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(sx * r * 0.32, -r * 0.1, r * 0.075, r * 0.11 * eyeOpen, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.strokeStyle = '#3a1d2e';
  ctx.lineWidth = r * 0.045;
  ctx.lineCap = 'round';
  ctx.beginPath();
  const open = speaking ? 0.5 + 0.5 * Math.sin(t * 15) : 0;
  if (speaking) {
    ctx.ellipse(0, r * 0.3, r * 0.14, r * (0.03 + 0.07 * open), 0, 0, Math.PI * 2);
    ctx.fillStyle = '#7a2740';
    ctx.fill();
  } else {
    ctx.arc(0, r * 0.18, r * 0.2, 0.2 * Math.PI, 0.8 * Math.PI);
    ctx.stroke();
  }
  ctx.restore();
}
