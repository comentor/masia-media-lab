"""The island of scene 7 in Blender (Cycles), flown by a flight path. Runs inside the lab's Blender container:

    blender -b --factory-startup --python-exit-code 1 --python island.py -- \
        --path flight.json --world island-world.glb --out <dir> [--from N --to N | --only 0,100] [--size 1280x720] [--samples 64]
        [--device CPU|CUDA|OPTIX] [--threads N] [--pack]

The world is ONE glTF (island-world.glb, see blender/README.md): glTF axes +X east, +Y up, -Z north, 1 unit = 1 km, Earth
curvature baked in. Blender's importer turns it Z-up, so the scene is the film's own frame: x east, y north, z up, km.
The flight path's frames are in the glTF frame; a point (x, y, z) of the path is (x, -z, y) here.

Light, sky, air and the render settings are the film's, from island.json beside this script (every number says where it came
from). Writes <out>/frame_NNNN.png (NNNN = the frame's index in the path) and <out>/render.json; prints one line
`MML_FRAME {"i":..,"s":..}` per frame for the CLI.

With --pack it renders the same frames for a control pack: each mesh gets its legend id (island.json pack) as its pass index,
and Cycles writes its Z, Normal and Object Index passes beside the frame. The frame goes to <out>/beauty/fNNNN.png, and the
three passes, as Cycles gives them, to <out>/.raw/fNNNN.{depth,normal,index}.f32 (float32, little-endian, top row first:
depth in km along the view axis, the normal in Blender's world frame, the pass index) with fNNNN.json holding the camera
Blender used. The CLI (src/pack.ts) turns them into the pack and removes .raw.
"""
import argparse
import json
import math
import os
import sys
import time

import bpy
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))


def args():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
    ap = argparse.ArgumentParser(prog='island.py')
    ap.add_argument('--path', required=True)
    ap.add_argument('--world', required=True)
    ap.add_argument('--out', required=True)
    ap.add_argument('--from', dest='first', type=int, default=None)
    ap.add_argument('--to', dest='last', type=int, default=None)
    ap.add_argument('--only', default=None, help='comma-separated frame indices')
    ap.add_argument('--size', default='1280x720')
    ap.add_argument('--samples', type=int, default=64)
    ap.add_argument('--device', default='CPU', choices=['CPU', 'CUDA', 'OPTIX'])
    ap.add_argument('--threads', type=int, default=0)
    ap.add_argument('--pack', action='store_true', help='also write the Z, Normal and Object Index passes for a control pack')
    return ap.parse_args(argv)


def frames_of(a, n):
    if a.only:
        idx = sorted({int(s) for s in a.only.split(',') if s.strip()})
    else:
        first = 0 if a.first is None else a.first
        last = n - 1 if a.last is None else a.last
        idx = list(range(first, last + 1))
    bad = [i for i in idx if i < 0 or i >= n]
    if bad or not idx:
        raise SystemExit('island.py: frames %s are outside the path (0..%d)' % (bad or idx, n - 1))
    return idx


def gl_to_bl(v):
    return Vector((v[0], -v[2], v[1]))


# ------------------------------------------------------------------------------------------------ air (the film's island_air)
def air_group(p):
    """tau = beta * L * exp(-h1/H) * g(x), x = u.z * L / H, g(x) = (1 - e^-x) / x; f = 1 - e^-tau. Outputs Fraction, Transmittance,
    Colour = mix(haze, tint, tint_mix) * (dim0 + dim1 f). The haze colour is one colour here (the film samples its haze picture)."""
    ng = bpy.data.node_groups.new('island_air', 'ShaderNodeTree')
    for name, kind in (('Fraction', 'NodeSocketFloat'), ('Transmittance', 'NodeSocketFloat'), ('Colour', 'NodeSocketColor')):
        ng.interface.new_socket(name, in_out='OUTPUT', socket_type=kind)
    N, L = ng.nodes, ng.links

    def math_(op, a, b=None):
        n = N.new('ShaderNodeMath')
        n.operation = op
        n.use_clamp = False
        for k, v in ((0, a), (1, b)):
            if v is None:
                continue
            if isinstance(v, (int, float)):
                n.inputs[k].default_value = float(v)
            else:
                L.new(v, n.inputs[k])
        return n.outputs[0]

    def mixf(fac, a, b):
        n = N.new('ShaderNodeMix')
        n.data_type = 'FLOAT'
        n.clamp_factor = False
        L.new(fac, n.inputs['Factor'])
        for sock, v in ((n.inputs['A'], a), (n.inputs['B'], b)):
            if isinstance(v, (int, float)):
                sock.default_value = float(v)
            else:
                L.new(v, sock)
        return n.outputs['Result']

    out = N.new('NodeGroupOutput')
    geo = N.new('ShaderNodeNewGeometry')
    lp = N.new('ShaderNodeLightPath')
    cd = N.new('ShaderNodeCameraData')
    pos = N.new('ShaderNodeSeparateXYZ')
    inc = N.new('ShaderNodeSeparateXYZ')
    L.new(geo.outputs['Position'], pos.inputs[0])
    L.new(geo.outputs['Incoming'], inc.inputs[0])
    Ln = mixf(lp.outputs['Is Camera Ray'], lp.outputs['Ray Length'], cd.outputs['View Distance'])
    H, beta = float(p['H']), float(p['beta'])
    x = math_('DIVIDE', math_('MULTIPLY', inc.outputs['Z'], Ln), H)
    near0 = math_('COMPARE', x, 0.0)
    near0.node.inputs[2].default_value = 0.02
    xs = mixf(near0, x, 0.5)
    g_exact = math_('DIVIDE', math_('SUBTRACT', 1.0, math_('EXPONENT', math_('MULTIPLY', xs, -1.0))), xs)
    g_ser = math_('ADD', math_('SUBTRACT', 1.0, math_('MULTIPLY', x, 0.5)),
                  math_('MULTIPLY', math_('MULTIPLY', x, x), math_('SUBTRACT', 1.0 / 6.0, math_('MULTIPLY', x, 1.0 / 24.0))))
    gx = mixf(near0, g_exact, g_ser)
    rho1 = math_('EXPONENT', math_('DIVIDE', math_('MULTIPLY', pos.outputs['Z'], -1.0), H))
    tau = math_('MULTIPLY', math_('MULTIPLY', math_('MULTIPLY', Ln, rho1), gx), beta)
    T = math_('EXPONENT', math_('MULTIPLY', tau, -1.0))
    f = math_('SUBTRACT', 1.0, T)
    hz, tint, tm = p['haze'], p['tint'], float(p['tint_mix'])
    base = [hz[i] * (1 - tm) + tint[i] * tm for i in range(3)]
    k = math_('ADD', float(p['dim'][0]), math_('MULTIPLY', f, float(p['dim'][1])))
    comb = N.new('ShaderNodeCombineColor')
    for i, ch in enumerate(('Red', 'Green', 'Blue')):
        L.new(math_('MULTIPLY', k, base[i]), comb.inputs[ch])
    L.new(f, out.inputs['Fraction'])
    L.new(T, out.inputs['Transmittance'])
    L.new(comb.outputs[0], out.inputs['Colour'])
    return ng


def wrap_air(mat, bsdf_out, air, kappa):
    """surface = mix(bsdf, emission(haze colour), 1 - T^kappa)"""
    N, L = mat.node_tree.nodes, mat.node_tree.links
    g = N.new('ShaderNodeGroup')
    g.node_tree = air
    pw = N.new('ShaderNodeMath')
    pw.operation = 'POWER'
    L.new(g.outputs['Transmittance'], pw.inputs[0])
    pw.inputs[1].default_value = float(kappa)
    fac = N.new('ShaderNodeMath')
    fac.operation = 'SUBTRACT'
    fac.inputs[0].default_value = 1.0
    L.new(pw.outputs[0], fac.inputs[1])
    em = N.new('ShaderNodeEmission')
    em.inputs['Strength'].default_value = 1.0
    L.new(g.outputs['Colour'], em.inputs['Color'])
    mix = N.new('ShaderNodeMixShader')
    L.new(fac.outputs[0], mix.inputs['Fac'])
    L.new(bsdf_out, mix.inputs[1])
    L.new(em.outputs[0], mix.inputs[2])
    return mix.outputs[0]


def new_material(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.node_tree.nodes.clear()
    out = m.node_tree.nodes.new('ShaderNodeOutputMaterial')
    bsdf = m.node_tree.nodes.new('ShaderNodeBsdfPrincipled')
    return m, out, bsdf


def scaled(mat, colour, k):
    """colour * k (the land's albedo scale, island.json land)"""
    n = mat.node_tree.nodes.new('ShaderNodeVectorMath')
    n.operation = 'SCALE'
    n.inputs['Scale'].default_value = k
    mat.node_tree.links.new(colour, n.inputs[0])
    return n.outputs['Vector']


def build_materials(cfg, air):
    """the GLB's own colours (albedo texture on terrain_n, vertex colours on T1 / T2), water for sea and lakes; all in the one air"""
    land_kappa = float(cfg['air']['land_kappa'])
    albedo = float(cfg['land']['albedo_scale'])
    image = None
    for m in bpy.data.materials:
        if m.node_tree:
            for n in m.node_tree.nodes:
                if n.bl_idname == 'ShaderNodeTexImage' and n.image is not None:
                    image = n.image
    for ob in [o for o in bpy.data.objects if o.type == 'MESH']:
        kind = ob.name.split('.')[0]
        if kind == 'terrain_n':
            m, out, bsdf = new_material('land_n')
            tx = m.node_tree.nodes.new('ShaderNodeTexImage')
            tx.image = image
            tx.interpolation = 'Cubic'
            tx.extension = 'EXTEND'
            m.node_tree.links.new(scaled(m, tx.outputs['Color'], albedo), bsdf.inputs['Base Color'])
            bsdf.inputs['Roughness'].default_value = 0.92
            surf = wrap_air(m, bsdf.outputs[0], air, land_kappa)
        elif kind in ('terrain_t1', 'terrain_t2'):
            m, out, bsdf = new_material('land_far')
            ca = m.node_tree.nodes.new('ShaderNodeVertexColor')
            ca.layer_name = ob.data.color_attributes[0].name if len(ob.data.color_attributes) else ''
            m.node_tree.links.new(scaled(m, ca.outputs['Color'], albedo), bsdf.inputs['Base Color'])
            bsdf.inputs['Roughness'].default_value = 0.92
            surf = wrap_air(m, bsdf.outputs[0], air, land_kappa)
        elif kind in ('sea', 'lakes'):
            w = cfg['water']
            m, out, bsdf = new_material('water_' + kind)
            bsdf.inputs['Base Color'].default_value = tuple(w['colour']) + (1.0,)
            bsdf.inputs['Roughness'].default_value = float(w['roughness_' + kind])
            bsdf.inputs['IOR'].default_value = 1.333
            surf = wrap_air(m, bsdf.outputs[0], air, 1.0)
        else:
            continue
        m.node_tree.links.new(surf, out.inputs['Surface'])
        ob.data.materials.clear()
        ob.data.materials.append(m)
        if kind != 'terrain_n':
            for poly in ob.data.polygons:
                poly.use_smooth = True


def build_world(cfg):
    """the film's land light dome as a smooth elevation profile (fitted to its HDR, see island.json), strength env_strength"""
    sky = cfg['sky']
    w = bpy.data.worlds.new('island_sky')
    bpy.context.scene.world = w
    w.use_nodes = True
    N, L = w.node_tree.nodes, w.node_tree.links
    N.clear()
    out = N.new('ShaderNodeOutputWorld')
    bg = N.new('ShaderNodeBackground')
    lp = N.new('ShaderNodeLightPath')                  # light: the film's dome strength; camera and glossy rays: the dimmer sky the camera sees
    seen = N.new('ShaderNodeMath')
    seen.operation = 'MAXIMUM'
    L.new(lp.outputs['Is Camera Ray'], seen.inputs[0])
    L.new(lp.outputs['Is Glossy Ray'], seen.inputs[1])
    st = N.new('ShaderNodeMix')
    st.data_type = 'FLOAT'
    L.new(seen.outputs[0], st.inputs['Factor'])
    st.inputs['A'].default_value = float(sky['strength'])
    st.inputs['B'].default_value = float(sky['camera_strength'])
    L.new(st.outputs['Result'], bg.inputs['Strength'])
    tc = N.new('ShaderNodeTexCoord')
    sep = N.new('ShaderNodeSeparateXYZ')
    norm = N.new('ShaderNodeVectorMath')
    norm.operation = 'NORMALIZE'
    L.new(tc.outputs['Generated'], norm.inputs[0])
    L.new(norm.outputs[0], sep.inputs[0])
    asin = N.new('ShaderNodeMath')
    asin.operation = 'ARCSINE'
    L.new(sep.outputs['Z'], asin.inputs[0])
    deg = N.new('ShaderNodeMath')
    deg.operation = 'DIVIDE'
    L.new(asin.outputs[0], deg.inputs[0])
    deg.inputs[1].default_value = math.pi / 2          # 0 at the horizon, 1 at the zenith, < 0 below
    ramp = N.new('ShaderNodeValToRGB')
    L.new(deg.outputs[0], ramp.inputs['Fac'])
    els = ramp.color_ramp.elements
    prof = sky['profile']
    while len(els) < len(prof):
        els.new(0.5)
    for e, pt in zip(els, prof):
        e.position = pt['elDeg'] / 90.0
        e.color = tuple(pt['rgb']) + (1.0,)
    below = N.new('ShaderNodeMix')
    below.data_type = 'RGBA'
    below.clamp_factor = True
    lt = N.new('ShaderNodeMath')
    lt.operation = 'LESS_THAN'
    L.new(sep.outputs['Z'], lt.inputs[0])
    lt.inputs[1].default_value = math.sin(math.radians(float(sky.get('below_el_deg', 0.0))))   # the curved sea dips under the level
    L.new(lt.outputs[0], below.inputs['Factor'])
    L.new(ramp.outputs['Color'], below.inputs['A'])
    below.inputs['B'].default_value = tuple(sky['below']) + (1.0,)
    L.new(below.outputs['Result'], bg.inputs['Color'])
    L.new(bg.outputs[0], out.inputs['Surface'])


def sun(name, d, cfg):
    lt = bpy.data.lights.new(name, 'SUN')
    lt.energy = float(cfg['energy'])
    lt.color = tuple(cfg['colour'])
    lt.angle = math.radians(float(cfg['angle_deg']))
    lt.use_shadow = bool(cfg.get('shadow', True))
    ob = bpy.data.objects.new(name, lt)
    bpy.context.scene.collection.objects.link(ob)
    ob.rotation_euler = (-Vector(d).normalized()).to_track_quat('-Z', 'Y').to_euler()
    return ob


def build_lights(cfg):
    m = cfg['moon']
    az, el = math.radians(m['az_deg']), math.radians(m['el_deg'])
    sun('moon', (math.sin(az) * math.cos(el), math.cos(az) * math.cos(el), math.sin(el)), m)
    f = cfg['cam_fill']
    sun('cam_fill', f['dir_from'], f)


def setup_render(cfg, a, w, h):
    sc = bpy.context.scene
    r = cfg['render']
    sc.render.engine = 'CYCLES'
    cy = sc.cycles
    cy.device = 'CPU' if a.device == 'CPU' else 'GPU'
    if a.device != 'CPU':
        prefs = bpy.context.preferences.addons['cycles'].preferences
        prefs.compute_device_type = a.device
        prefs.get_devices()
        for d in prefs.devices:
            d.use = d.type == a.device
    cy.samples = a.samples
    cy.use_adaptive_sampling = False
    cy.use_denoising = True
    cy.denoiser = 'OPENIMAGEDENOISE'
    cy.seed = 0
    cy.use_animated_seed = False
    cy.sample_clamp_indirect = float(r['clamp_indirect'])
    cy.max_bounces = int(r['max_bounces'])
    cy.filter_width = float(r['filter_width'])
    sc.render.use_persistent_data = True
    sc.render.resolution_x, sc.render.resolution_y = w, h
    sc.render.resolution_percentage = 100
    sc.render.film_transparent = False
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGB'
    sc.render.image_settings.color_depth = '8'
    for p in sc.render.bl_rna.properties:                 # no metadata stamp (date, render time) in the PNGs: the same render, the same bytes
        if p.identifier.startswith('use_stamp_') and p.identifier != 'use_stamp_labels' and not p.is_readonly:
            setattr(sc.render, p.identifier, False)
    sc.view_settings.view_transform = r['view_transform']
    sc.view_settings.look = 'None'
    sc.view_settings.exposure = float(r['exposure'])
    sc.view_settings.gamma = 1.0
    if a.threads > 0:
        sc.render.threads_mode = 'FIXED'
        sc.render.threads = a.threads


# ------------------------------------------------------------------------------------------------ the control pack's passes
def assign_ids(cfg):
    """pass_index = the legend id of every mesh (island.json pack), for the object index pass; a mesh without one is an error"""
    by_kind = {o: int(e['id']) for e in cfg['pack']['legend'] for o in e['objects']}
    classified = {}
    for ob in sorted((o for o in bpy.data.objects if o.type == 'MESH'), key=lambda o: o.name):
        kind = ob.name.split('.')[0]
        if kind not in by_kind:
            raise SystemExit('island.py: the mesh %r has no id in island.json pack.legend' % ob.name)
        ob.pass_index = by_kind[kind]
        classified[ob.name] = by_kind[kind]
    vl = bpy.context.view_layer
    vl.use_pass_z = True
    vl.use_pass_normal = True
    vl.use_pass_object_index = True
    return classified


def as_png(im):
    im.media_type = 'IMAGE'
    im.file_format = 'PNG'
    im.color_mode = 'RGB'
    im.color_depth = '8'


def as_exr(im):
    im.media_type = 'MULTI_LAYER_IMAGE'
    im.file_format = 'OPEN_EXR_MULTILAYER'
    im.color_depth = '32'
    im.exr_codec = 'ZIP'


def drop_png_text(p):
    """save_render writes Cycles' own fields (samples and render times) as PNG text chunks even with the stamp off; dropped, so
    the same render is the same bytes (the pixels are not touched: every other chunk is copied as it is)"""
    with open(p, 'rb') as f:
        b = f.read()
    keep, at = [b[:8]], 8
    while at < len(b):
        n = int.from_bytes(b[at:at + 4], 'big')
        if b[at + 4:at + 8] not in (b'tEXt', b'zTXt', b'iTXt'):
            keep.append(b[at:at + 12 + n])
        at += 12 + n
    with open(p, 'wb') as f:
        f.write(b''.join(keep))


def render_pack_frame(sc, out, i, cam, cd, w, h):
    """One frame for the pack: the passes into a multilayer EXR, the frame (the same render, saved as a PNG through the same view
    transform as write_still) into beauty/, then the EXR's passes into raw float32 files, and the EXR removed."""
    import numpy as np
    import OpenImageIO as oiio
    raw = os.path.join(out, '.raw')
    os.makedirs(raw, exist_ok=True)
    os.makedirs(os.path.join(out, 'beauty'), exist_ok=True)
    im = sc.render.image_settings
    exr = os.path.join(raw, 'f%04d.exr' % i)
    as_exr(im)
    sc.render.filepath = exr
    bpy.ops.render.render(write_still=True)
    as_png(im)
    beauty = os.path.join(out, 'beauty', 'f%04d.png' % i)
    bpy.data.images['Render Result'].save_render(beauty)
    drop_png_text(beauty)

    inp = oiio.ImageInput.open(exr)
    if inp is None:
        raise SystemExit('island.py: could not read %s: %s' % (exr, oiio.geterror()))
    planes = {}
    part = 0
    while inp.seek_subimage(part, 0):                    # Blender 5 writes one EXR part a pass
        spec = inp.spec()
        px = np.asarray(inp.read_image(oiio.FLOAT), dtype=np.float32).reshape(spec.height, spec.width, spec.nchannels)
        for k, name in enumerate(spec.channelnames):     # 'ViewLayer.Depth.Z' -> 'Depth.Z'
            planes[name.split('.', 1)[1] if '.' in name else name] = px[:, :, k]
        part += 1
    inp.close()
    need = ('Depth.Z', 'Normal.X', 'Normal.Y', 'Normal.Z', 'Object Index.X')
    missing = [n for n in need if n not in planes]
    if missing:
        raise SystemExit('island.py: the EXR of frame %d has no %s (it has %s)' % (i, missing, sorted(planes)))
    if planes['Depth.Z'].shape != (h, w):
        raise SystemExit('island.py: the passes of frame %d are %s, not %dx%d' % (i, planes['Depth.Z'].shape, w, h))
    base = os.path.join(raw, 'f%04d' % i)
    planes['Depth.Z'].astype('<f4').tofile(base + '.depth.f32')
    np.stack([planes['Normal.X'], planes['Normal.Y'], planes['Normal.Z']], axis=2).astype('<f4').tofile(base + '.normal.f32')
    planes['Object Index.X'].astype('<f4').tofile(base + '.index.f32')
    with open(base + '.json', 'w', encoding='utf-8') as f:
        json.dump({'i': i, 'width': w, 'height': h, 'matrix_world': [list(r) for r in cam.matrix_world],
                   'clip_km': [cd.clip_start, cd.clip_end], 'angle_y': cd.angle_y, 'shift_y': cd.shift_y,
                   'sensor_fit': cd.sensor_fit}, f)
    os.remove(exr)


def main():
    a = args()
    t0 = time.time()
    with open(os.path.join(HERE, 'island.json'), encoding='utf-8') as f:
        cfg = json.load(f)
    with open(a.path, encoding='utf-8') as f:
        path = json.load(f)
    if path.get('version') != 1 or path.get('scene') != 'island' or not path.get('frames'):
        raise SystemExit('island.py: %s is not a version-1 flight path of the scene "island"' % a.path)
    frames = path['frames']
    idx = frames_of(a, len(frames))
    w, h = (int(v) for v in a.size.lower().split('x'))
    os.makedirs(a.out, exist_ok=True)

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=a.world)
    air = air_group(cfg['air'])
    build_materials(cfg, air)
    build_world(cfg)
    build_lights(cfg)
    cd = bpy.data.cameras.new('fly')
    cd.sensor_fit = 'VERTICAL'
    cd.clip_start, cd.clip_end = float(cfg['camera']['clip_km'][0]), float(cfg['camera']['clip_km'][1])
    cam = bpy.data.objects.new('fly', cd)
    bpy.context.scene.collection.objects.link(cam)
    bpy.context.scene.camera = cam
    setup_render(cfg, a, w, h)
    classified = assign_ids(cfg) if a.pack else None
    t_setup = time.time() - t0
    setup = {'s': round(t_setup, 2), 'blender': bpy.app.version_string}
    if classified is not None:
        setup['classified'] = classified
    print('MML_SETUP %s' % json.dumps(setup), flush=True)

    times = []
    for i in idx:
        fr = frames[i]
        eye, look = gl_to_bl(fr['eye']), gl_to_bl(fr['look'])
        cam.location = eye
        cam.rotation_euler = (look - eye).to_track_quat('-Z', 'Y').to_euler()
        cd.angle_y = math.radians(float(fr['fovDeg']))
        cd.shift_y = float(fr.get('shiftY', 0.0))          # VERTICAL fit: the shift is in frame heights, as in the path
        t1 = time.time()
        if a.pack:
            bpy.context.view_layer.update()                # matrix_world, written beside the passes, of this frame's camera
            render_pack_frame(bpy.context.scene, a.out, i, cam, cd, w, h)
        else:
            bpy.context.scene.render.filepath = os.path.join(a.out, 'frame_%04d.png' % i)
            bpy.ops.render.render(write_still=True)
        s = time.time() - t1
        times.append({'i': i, 's': round(s, 2)})
        print('MML_FRAME %s' % json.dumps({'i': i, 's': round(s, 2)}), flush=True)

    rec = {'blender': bpy.app.version_string, 'size': [w, h], 'samples': a.samples, 'device': a.device, 'threads': a.threads, 'pack': a.pack,
           'setup_s': round(t_setup, 2), 'frames': times, 'total_s': round(time.time() - t0, 2)}
    with open(os.path.join(a.out, 'render.json'), 'w', encoding='utf-8') as f:
        json.dump(rec, f, indent=1)


if __name__ == '__main__':
    main()
