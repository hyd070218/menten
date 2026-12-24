"""Blender Cycles 离线预览：python3 preview.py out.png cam=x,y,z tgt=x,y,z fov=30 res=1000 spp=24 file1.npz ..."""
import sys, numpy as np, bpy, math
a = sys.argv[1:]; out = a[0]; kw = dict(x.split('=') for x in a[1:] if '=' in x); files = [x for x in a[1:] if '=' not in x]
g = lambda k, d: [float(t) for t in kw[k].split(',')] if k in kw else d
bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene
mat = bpy.data.materials.new('b'); mat.use_nodes = True; nt = mat.node_tree; bs = nt.nodes['Principled BSDF']
at = nt.nodes.new('ShaderNodeVertexColor'); at.layer_name = 'mask'; sep = nt.nodes.new('ShaderNodeSeparateColor'); nt.links.new(at.outputs[0], sep.inputs[0])
rp = nt.nodes.new('ShaderNodeValToRGB'); rp.color_ramp.elements[0].color = (.012, .03, .025, 1); rp.color_ramp.elements[1].color = (.13, .10, .06, 1); rp.color_ramp.elements[0].position = .25; rp.color_ramp.elements[1].position = .9
mu = nt.nodes.new('ShaderNodeMath'); mu.operation = 'MULTIPLY'; nt.links.new(sep.outputs[0], mu.inputs[0]); nt.links.new(sep.outputs[1], mu.inputs[1]); nt.links.new(mu.outputs[0], rp.inputs[0])
mx = nt.nodes.new('ShaderNodeMix'); mx.data_type = 'RGBA'; nt.links.new(sep.outputs[2], mx.inputs[0]); nt.links.new(rp.outputs[0], mx.inputs[6]); mx.inputs[7].default_value = (.42, .30, .15, 1)
if kw.get('clay'): bs.inputs['Base Color'].default_value = (.32, .30, .27, 1); bs.inputs['Roughness'].default_value = .55
else: nt.links.new(mx.outputs[2], bs.inputs['Base Color']); bs.inputs['Metallic'].default_value = .85; bs.inputs['Roughness'].default_value = .42
C = lambda v: np.column_stack([v[:, 0], -v[:, 2], v[:, 1]])     # Y 上 -> Z 上
for fn in files:
    d = np.load(fn); v, n, f = d['v'], d['n'], d['f']
    if str(d['frame']) == 'polar':
        ph = math.radians(32.07); R3 = np.array([[1, 0, 0], [0, math.sin(ph), math.cos(ph)], [0, -math.cos(ph), math.sin(ph)]]); v, n = v@R3.T, n@R3.T
    if str(d['frame']) in ('polar', 'world'): v = v+[0, 2.3615, 0]
    v, n = C(v), C(n)
    me = bpy.data.meshes.new(fn); me.vertices.add(len(v)); me.vertices.foreach_set('co', v.astype('f').ravel()); me.loops.add(f.size); me.loops.foreach_set('vertex_index', f.astype('i').ravel())
    me.polygons.add(len(f)); me.polygons.foreach_set('loop_start', np.arange(0, f.size, 3, dtype='i')); me.update(calc_edges=True)
    me.normals_split_custom_set_from_vertices(n.astype('f'))
    if 'm' in d:
        ca = me.color_attributes.new('mask', 'FLOAT_COLOR', 'POINT'); ca.data.foreach_set('color', (d['m']/255.).astype('f').ravel())
    me.materials.append(mat); o = bpy.data.objects.new(fn, me); sc.collection.objects.link(o)
cam = bpy.data.cameras.new('c'); co = bpy.data.objects.new('c', cam); sc.collection.objects.link(co); sc.camera = co
from mathutils import Vector
p = g('cam', [2.8, 2.6, 4.2]); t = g('tgt', [0, 1.6, 0]); P = Vector((p[0], -p[2], p[1])); T = Vector((t[0], -t[2], t[1]))
co.location = P; co.rotation_euler = (T-P).to_track_quat('-Z', 'Y').to_euler(); cam.angle = math.radians(g('fov', [35])[0]); cam.clip_start = .005
R = (P-T).length
def area(d, s, e, c):
    l = bpy.data.lights.new('l', 'AREA'); l.energy = e*R*R; l.size = s*R; l.color = c; o = bpy.data.objects.new('l', l); sc.collection.objects.link(o)
    rt = (T-P).normalized().cross(Vector((0, 0, 1))).normalized(); up = rt.cross((T-P).normalized()); q = T+(rt*d[0]+up*d[1]-(T-P).normalized()*d[2])*R; o.location = q; o.rotation_euler = (T-q).to_track_quat('-Z', 'Y').to_euler()
area((-.9, .9, .7), .5, 14, (1, .9, .75)); area((1.1, .3, -.5), .5, 12, (.7, .85, 1)); area((.6, .2, .9), 1, 3, (1, 1, 1))
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[0].default_value = (.18, .2, .22, 1); w.node_tree.nodes['Background'].inputs[1].default_value = .7
sc.render.engine = 'CYCLES'; sc.cycles.samples = int(g('spp', [24])[0]); sc.cycles.use_denoising = True; sc.cycles.max_bounces = 3
rs = g('res', [1000]); sc.render.resolution_x = int(rs[0]); sc.render.resolution_y = int(rs[-1] if len(rs) > 1 else rs[0]*.75); sc.view_settings.view_transform = 'AgX'; sc.view_settings.look = 'AgX - Medium High Contrast'
sc.render.filepath = out; bpy.ops.render.render(write_still=True)
