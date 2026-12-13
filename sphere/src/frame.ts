/**
 * One frame, drawn the way the bake draws it. The bake page (`page.ts`), the viewer's exact-frame mode and the film world
 * (`world.ts`) all call this file, so a layer second gives the same pixels in each: the rig from the params, the pose from
 * `poseAt`, a renderer at pixel ratio 1 and exactly width x height. Nothing here reads a clock.
 */
import * as THREE from 'three';
import type { SphereParams } from './params';
import { poseAt, type SpherePose } from './pose';
import { buildSphere, clearOf, TONE, type SphereRig } from './scene';

/** sRGB output, ACES tone mapping, the shadow map. */
export function applyTone(renderer: THREE.WebGLRenderer): void {
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = TONE.mapping;
  renderer.toneMappingExposure = TONE.exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
}

export interface FrameTarget {
  readonly renderer: THREE.WebGLRenderer;
  readonly width: number;
  readonly height: number;
}

/** A renderer as the bake's: pixel ratio 1, a canvas of exactly width x height, alpha, the buffer kept for the read-back. */
export function frameTarget(canvas: HTMLCanvasElement | OffscreenCanvas, width: number, height: number): FrameTarget {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true, premultipliedAlpha: false });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  applyTone(renderer);
  return { renderer, width, height };
}

export function glRendererName(renderer: THREE.WebGLRenderer): string {
  const gl = renderer.getContext();
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  return dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : 'unknown';
}

/** A texture of a skin image as the scene wants it: sRGB, repeating (the home sphere wears the atlas 2 x 2), mipmapped. */
export function skinTexture(image: TexImageSource): THREE.Texture {
  const tex = new THREE.Texture(image as THREE.Texture['image']);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** A rig with its params: what a frame needs besides the second. */
export interface Stage {
  readonly params: SphereParams;
  readonly rig: SphereRig;
}

export function buildStage(params: SphereParams, skin: THREE.Texture | null): Stage {
  const rig = buildSphere(params);
  rig.setSkin(skin);
  return { params, rig };
}

/** Draw layer second t. */
export function drawAt(target: FrameTarget, stage: Stage, t: number): SpherePose {
  const pose = poseAt(stage.params, t);
  stage.rig.apply(pose, target.width / target.height);
  const { color, alpha } = clearOf(stage.params.bg);
  target.renderer.setClearColor(color, alpha);
  target.renderer.render(stage.rig.scene, stage.rig.camera);
  return pose;
}

export interface RenderedFrame {
  /** The frame as a PNG data URL. */
  readonly png: string;
  readonly t: number;
  readonly geometryHash: string;
  readonly drawCalls: number;
  readonly triangles: number;
}

/** Draw layer second t and read it back as a PNG. */
export function renderAt(target: FrameTarget, stage: Stage, t: number): RenderedFrame {
  drawAt(target, stage, t);
  const { renderer } = target;
  return {
    png: (renderer.domElement as HTMLCanvasElement).toDataURL('image/png'),
    t, geometryHash: stage.rig.geometryHash(),
    drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles,
  };
}

/** Frame i of a layer at fps: t = i / fps. */
export const frameTime = (i: number, fps: number): number => i / fps;
