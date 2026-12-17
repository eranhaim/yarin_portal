"""Builds a car in Blender from its measures (shape.py) and exports it as a GLB:

    blender -b -P build.py -- <car.json> <out.glb> [--render <dir>] [--blend <file>]

The body is one smooth skin laid over the lines of the blueprint: at each place along the car, a section whose
height comes from the side view and whose width comes from the front view (and the top view, when there is one).
Every part chosen in the spec (glass, lamps, doors' lines, trim) is cut out of that skin as its own thin piece, a
few millimeters above it. The wheels, the mirrors and the small parts are built here.

Axes of the result: X forward, Y to the car's left, Z up; the origin is on the road, under the middle of the
wheelbase. The wheels are named WheelFrontL/R and WheelRearL/R; the materials carry the names the app looks for
(Paint, Glass, Headlight, Brakelight, License ...).
"""

import json
import math
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.interpolate import poly_3d_calc

sys.path.insert(0, str(Path(__file__).parent))
import parts  # noqa: E402
from materials import material, overrides  # noqa: E402


def interp(x, xs, ys):
    return float(np.interp(x, xs, ys))


class Body:
    """The body's lines, and the section of the skin at any place along the car."""

    def __init__(self, car):
        L = car['lines']
        self.s = np.array(L['s'])
        self.top = np.array(L['top'])
        self.bottom = np.array(L['bottom'])
        self.half = np.array(L['half'])
        self.length = car['length']
        self.half_max = car['width'] / 2
        b = car.get('build', {})
        # Real bodies turn their corners tight: a big round shoulder makes a soap bar, not a car.
        sharp = b.get('sharp', 0.6)
        self.round_top = b.get('roundTop', 0.07) * sharp
        self.round_bottom = b.get('roundBottom', 0.05) * sharp
        self.crown = b.get('crown', 0.03)
        self.sections = {k: (np.array(v['h']), np.array(v['w'])) for k, v in car['sections'].items()}
        # Where the section turns from the front view's into the rear view's.
        self.blend = b.get('blend', [0.45 * self.length, 0.6 * self.length])
        self.mid = (car['wheels']['front']['s'] + car['wheels']['rear']['s']) / 2

    def width_at(self, s, h):
        """Half the width of the skin at s, at the height h."""
        f = self.sections.get('front')
        r = self.sections.get('rear')
        if f is None and r is None:
            w = self.half_max
        else:
            wf = interp(h, *f) if f else None
            wr = interp(h, *r) if r else None
            if wf is None or wr is None:
                w = wf if wr is None else wr
            else:
                a, c = self.blend
                t = min(1.0, max(0.0, (s - a) / max(1e-6, c - a)))
                t = t * t * (3 - 2 * t)
                w = wf * (1 - t) + wr * t
        return w * interp(s, self.s, self.half) / self.half_max

    def section(self, s, n_side=20, n_top=8, n_bottom=4, n_corner=3):
        """Half of the section at s, from the bottom's middle, up the side, to the top's middle: (w, h) points."""
        top = interp(s, self.s, self.top)
        bottom = min(interp(s, self.s, self.bottom), top - 0.04)
        height = top - bottom
        rt = min(self.round_top, height * 0.45)
        rb = min(self.round_bottom, height * 0.3)
        crown = min(self.crown, height * 0.2)
        pts = []
        w_low = self.width_at(s, bottom + rb)
        flat = max(0.0, w_low - rb)
        for i in range(n_bottom):
            pts.append((flat * i / n_bottom, bottom))
        for i in range(n_corner):  # the bottom corner, a quarter of a circle
            a = math.pi / 2 * i / n_corner
            pts.append((flat + rb * math.sin(a), bottom + rb * (1 - math.cos(a))))
        h0, h1 = bottom + rb, top - rt
        for i in range(n_side):
            h = h0 + (h1 - h0) * i / (n_side - 1)
            pts.append((self.width_at(s, h), h))
        w_top = self.width_at(s, h1)
        rt = min(rt, w_top * 0.8)
        w_flat = w_top - rt
        for i in range(1, n_corner + 1):  # the top corner, a quarter of an ellipse into the crowned top
            a = math.pi / 2 * i / n_corner
            pts.append((w_top - rt * (1 - math.cos(a)), h1 + (top - crown - h1) * math.sin(a)))
        for i in range(1, n_top + 1):
            w = w_flat * (1 - i / n_top)
            pts.append((w, top - crown * (w / max(w_flat, 1e-6)) ** 2))
        return pts


def stations(body: Body, tolerance=0.003, longest=0.07, shortest=0.006):
    """Places along the car, close together where the lines turn fast (the nose, the wheel arches, the windshield)."""
    s = body.s
    out = [0.0]
    i = 0
    n = len(s)
    while i < n - 1:
        j = i + 1
        best = j
        while j < n and s[j] - s[i] <= longest:
            t = (s[i + 1:j] - s[i]) / (s[j] - s[i]) if j > i + 1 else np.array([])
            worst = 0.0
            for line in (body.top, body.bottom, body.half):
                if len(t):
                    worst = max(worst, float(np.abs(line[i + 1:j] - (line[i] + (line[j] - line[i]) * t)).max()))
            if worst > tolerance and s[j] - s[i] > shortest:
                break
            best = j
            j += 1
        i = best
        out.append(float(s[i]))
    return out


def skin(body: Body, name='Body', relax=3, end_round=0.04):
    """The skin as a closed mesh: a ring of points at each station, and a rounded cap at each end."""
    places = stations(body)
    rings = []
    nose = body.round_top * 0.8

    def ring(s, shrink=1.0, shift=0.0):
        half = body.section(s)
        mid_h = (half[0][1] + half[-1][1]) / 2
        pts = [(w * shrink, mid_h + (h - mid_h) * shrink) for w, h in half]
        full = [(w, h) for w, h in pts] + [(-w, h) for w, h in reversed(pts[1:-1])]
        return [(body.mid - s - shift, w, h) for w, h in full]

    # Rounded ends: three rings that shrink toward the tip.
    for k in (3, 2, 1):
        a = k / 3 * math.pi / 2
        rings.append(ring(places[0], 1 - (1 - math.cos(a)) * end_round, -nose * math.sin(a) * 0.5))
    for s in places:
        rings.append(ring(s))
    for k in (1, 2, 3):
        a = k / 3 * math.pi / 2
        rings.append(ring(places[-1], 1 - (1 - math.cos(a)) * end_round, nose * math.sin(a) * 0.5))

    # The lines come from pixels: a light smoothing takes their ripples out of the skin. Each point is averaged
    # with the same point of the rings before and after it only, so the sections keep their shoulders and creases
    # (a smoothing over all neighbors melted them, and the ends, into blobs).
    for _ in range(relax):
        rings[3:-3] = [[(p[0], (a[1] + 2 * p[1] + c[1]) / 4, (a[2] + 2 * p[2] + c[2]) / 4)
                        for a, p, c in zip(rings[i - 1], rings[i], rings[i + 1])] for i in range(3, len(rings) - 3)]

    count = len(rings[0])
    verts = [p for r in rings for p in r]
    faces = []
    for i in range(len(rings) - 1):
        for j in range(count):
            a, b = i * count + j, i * count + (j + 1) % count
            faces.append((a, b, b + count, a + count))
    # The caps: a fan around the middle point of the end rings.
    for i, flip in ((0, True), (len(rings) - 1, False)):
        r = rings[i]
        c = len(verts)
        verts.append((r[0][0], 0.0, sum(p[2] for p in r) / count))
        for j in range(count):
            a, b = i * count + j, i * count + (j + 1) % count
            faces.append((c, b, a) if flip else (c, a, b))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    # Then one light pass over all neighbors, for the pixel noise across the car (strong passes melt the shape).
    bmesh.ops.smooth_vert(bm, verts=bm.verts, factor=0.2, use_axis_x=True, use_axis_y=True, use_axis_z=True)
    bm.to_mesh(mesh)
    bm.free()
    for p in mesh.polygons:
        p.use_smooth = True
    return obj


def select_only(obj):
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def prism(poly, axis, lo, hi, name):
    """A polygon (with holes) of a view, pushed through the car along the view's axis, as a closed mesh."""
    curve = bpy.data.curves.new(name, 'CURVE')
    curve.dimensions = '2D'
    curve.fill_mode = 'BOTH'
    for ring in [poly['outer']] + poly['holes']:
        sp = curve.splines.new('POLY')
        sp.points.add(len(ring) - 1)
        for p, (a, b) in zip(sp.points, ring):
            p.co = (a, b, 0, 1)
        sp.use_cyclic_u = True
    curve.extrude = (hi - lo) / 2
    obj = bpy.data.objects.new(name, curve)
    bpy.context.collection.objects.link(obj)
    select_only(obj)
    bpy.ops.object.convert(target='MESH')
    obj = bpy.context.view_layer.objects.active
    mesh = obj.data
    mid = (hi + lo) / 2
    for v in mesh.vertices:
        a, b, c = v.co
        # The curve lies in its own XY plane and is pushed along its Z.
        if axis == 'side':  # (s, h) seen from the car's left; pushed across the car
            v.co = (a, c + mid, b)
        elif axis == 'top':  # (x, w) seen from above; pushed down through the car
            v.co = (a, b, c + mid)
        else:  # (w, h) seen from the front or the rear; pushed along the car
            v.co = (c + mid, a, b)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    return obj


# A part of a view is cut only where the skin faces that view: where the skin turns away, a projected part would
# stretch around the corner (a lamp smeared onto the side, a stripe running down the tail).
FACING = {"side": 0.55, "top": 0.55, "front": 0.3, "rear": 0.35}  # a patch skips skin that turns away from its view


class Smooth:
    """The clean skin, before any cut: the shading of every piece that lies on it is taken from here, so that the
    cuts (arches, patches) do not leave dents in the light."""

    def __init__(self, obj, crease=28.0):
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bm.normal_update()
        bm.faces.ensure_lookup_table()
        self.bm = bm
        self.tree = BVHTree.FromBMesh(bm)
        # Each face's corners average only the faces around them that turn less than the crease angle: the
        # shoulders, the hood's edge and the ends stay crisp lines in the light (the hard-surface way of games),
        # and the flat panels between them stay smooth.
        limit = math.cos(math.radians(crease))
        self.corners = []
        for f in bm.faces:
            row = []
            for v in f.verts:
                n = Vector()
                for g in v.link_faces:
                    if g.normal.dot(f.normal) >= limit:
                        n += g.normal * g.calc_area()
                row.append(n.normalized() if n.length > 1e-12 else f.normal.copy())
            self.corners.append(row)

    def normal(self, co):
        loc, _, i, d = self.tree.find_nearest(co)
        if loc is None:
            return None, None
        f = self.bm.faces[i]
        w = poly_3d_calc([v.co for v in f.verts], loc)
        n = Vector()
        for c, k in zip(self.corners[i], w):
            n += c * k
        return n.normalized(), d

    def apply(self, obj, reach=0.05):
        """Gives each corner of a face on the skin the skin's own normal; the rest keep their face's normal."""
        mesh = obj.data
        normals = [None] * len(mesh.loops)
        for p in mesh.polygons:
            mid = p.center
            for li in p.loop_indices:
                co = mesh.vertices[mesh.loops[li].vertex_index].co
                # Looked up a hair inside the face, so a corner on a crease takes the normal of its own side.
                n, d = self.normal(co + (mid - co) * 0.02)
                normals[li] = n if n is not None and d < reach and n.dot(p.normal) > 0.5 else p.normal.copy()
            p.use_smooth = True
        mesh.normals_split_custom_set(normals)


def patch(body_obj, body: Body, item, index):
    """Cuts a part of a view out of the skin, as its own piece that floats a little above it."""
    view = item['view']
    made = []
    half = body.half_max + 0.3
    for k, poly in enumerate(item['polys']):
        if view == 'side':
            # s runs back from the front bumper; in the model x = mid - s.
            flat = {'outer': [(body.mid - a, b) for a, b in poly['outer']], 'holes': [[(body.mid - a, b) for a, b in h] for h in poly['holes']]}
            cutter = prism(flat, 'side', -half, half, f'cut{index}_{k}')
        elif view == 'top':
            flat = {'outer': [(body.mid - a, b) for a, b in poly['outer']], 'holes': [[(body.mid - a, b) for a, b in h] for h in poly['holes']]}
            cutter = prism(flat, 'top', -0.5, 4.0, f'cut{index}_{k}')
        else:
            reach = item.get('reach', 0.5)
            front = body.mid + 0.3
            rear = body.mid - body.length - 0.3
            split = body.mid - body.length * reach
            lo, hi = (split, front) if view == 'front' else (rear, split)
            cutter = prism(poly, view, lo, hi, f'cut{index}_{k}')
        cutter.data.materials.append(material('__cut'))
        piece = body_obj.copy()
        piece.data = body_obj.data.copy()
        piece.name = f"{item['mat']}_{index}_{k}"
        bpy.context.collection.objects.link(piece)
        piece.data.materials.clear()
        piece.data.polygons.foreach_set('material_index', [0] * len(piece.data.polygons))
        piece.data.materials.append(material(item['mat']))
        mod = piece.modifiers.new('cut', 'BOOLEAN')
        mod.operation = 'INTERSECT'
        mod.solver = 'EXACT'
        mod.object = cutter
        if hasattr(mod, 'material_mode'):
            mod.material_mode = 'TRANSFER'
        select_only(piece)
        bpy.ops.object.modifier_apply(modifier='cut')
        bpy.data.objects.remove(cutter, do_unlink=True)

        mesh = piece.data
        cut_slot = next((i for i, m in enumerate(mesh.materials) if m and m.name == '__cut'), -1)
        direction = {'side': Vector((0, 1, 0)), 'front': Vector((1, 0, 0)), 'rear': Vector((-1, 0, 0)), 'top': Vector((0, 0, 1))}[view]
        bm = bmesh.new()
        bm.from_mesh(mesh)
        doomed = []
        sides = item.get('sides', 'both')
        for f in bm.faces:
            facing = f.normal.dot(direction)
            if view == 'side':
                keep = abs(facing) > item.get('facing', FACING[view])
                if sides == 'left':
                    keep = keep and facing > 0
                if sides == 'right':
                    keep = keep and facing < 0
            else:
                keep = facing > item.get('facing', FACING[view])
            if f.material_index == cut_slot or not keep:
                doomed.append(f)
        if '--debug' in sys.argv:
            print(f"    debug {index}.{k} {view}: faces {len(bm.faces)}, doomed {len(doomed)}, cut-slot {sum(1 for f in bm.faces if f.material_index == cut_slot)}, poly points {len(poly['outer'])}")
        bmesh.ops.delete(bm, geom=doomed, context='FACES')
        # Only what the view sees first: a lamp of the tailgate is not also on the cab's wall behind it.
        hidden = []
        for f in bm.faces:
            toward = direction if view != 'side' else direction * (1 if f.normal.dot(direction) > 0 else -1)
            hit, *_ = body_obj.ray_cast(f.calc_center_median() + toward * 0.006, toward)
            if hit:
                hidden.append(f)
        if '--debug' in sys.argv:
            print(f"    debug {index}.{k}: hidden {len(hidden)} of {len(bm.faces)}")
        bmesh.ops.delete(bm, geom=hidden, context='FACES')
        for f in bm.faces:
            f.material_index = 0
            f.smooth = True
        bm.to_mesh(mesh)
        bm.free()
        while len(mesh.materials) > 1:
            mesh.materials.pop(index=len(mesh.materials) - 1)
        print(f"  patch {index} {view} {item['mat']}: {len(mesh.polygons)} faces")
        if len(mesh.polygons) == 0:
            bpy.data.objects.remove(piece, do_unlink=True)
            continue
        piece['layer'] = item.get('layer', 1)
        made.append((piece, item))
    return made


# A part that is a hole in the body in a real car: (depth in meters, material of the pocket's walls). It is cut into
# the skin as a pocket with walls, so it has depth and its own shadow, and is not paint laid on the surface.
RECESS = {
    'Glass': (0.012, 'Trim'),
    'Trim': (0.012, 'Trim'),
    'Gap': (0.007, 'Gap'),
    'Housing': (0.02, 'Housing'),
    'Headlight': (0.016, 'Housing'),
    'Brakelight': (0.016, 'Trim'),
    'Signallight': (0.012, 'Trim'),
    'Lens': (0.012, 'Housing'),
    'Hardware': (0.012, 'Hardware'),
}
LAMPS = ('Headlight', 'Brakelight', 'Signallight', 'Lens')


class Placed:
    """A piece already placed, as its surface on the skin, and how far above (+) or below (-) the skin it sits."""

    def __init__(self, obj, offset, layer):
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        self.tree = BVHTree.FromBMesh(bm)
        bm.free()
        self.offset = offset
        self.layer = layer


def parent_of(piece, placed):
    """The piece of a lower layer that this one lies on (most of its area on that piece's surface), if any."""
    mesh = piece.data
    total = sum(p.area for p in mesh.polygons) or 1.0
    for other in sorted(placed, key=lambda o: -o.layer):
        if other.layer >= piece['layer']:
            continue
        on = 0.0
        for p in mesh.polygons:
            _, _, _, d = other.tree.find_nearest(p.center)
            if d is not None and d < 0.002:
                on += p.area
        if on / total > 0.5:
            return other
    return None


def hole(hull, piece):
    """Cuts the piece's outline out of the skin: the piece made into a thin shell around the skin is taken away.
    The shell's inner face stays in the skin (material __cut), so that the skin is still closed for the next cuts;
    it is deleted at the end (open_holes)."""
    cutter = piece.copy()
    cutter.data = piece.data.copy()
    bpy.context.collection.objects.link(cutter)
    cutter.data.materials.clear()
    cutter.data.materials.append(material('__cut'))
    cutter.data.polygons.foreach_set('material_index', [0] * len(cutter.data.polygons))
    shell = cutter.modifiers.new('shell', 'SOLIDIFY')
    shell.thickness = 0.01
    shell.offset = 0.0
    shell.use_rim = True
    shell.use_even_offset = True
    select_only(cutter)
    bpy.ops.object.modifier_apply(modifier='shell')
    mod = hull.modifiers.new('hole', 'BOOLEAN')
    mod.operation = 'DIFFERENCE'
    mod.solver = 'EXACT'
    mod.object = cutter
    if hasattr(mod, 'material_mode'):
        mod.material_mode = 'TRANSFER'
    select_only(hull)
    bpy.ops.object.modifier_apply(modifier='hole')
    bpy.data.objects.remove(cutter, do_unlink=True)


def open_holes(hull):
    """Deletes the inner faces of the shells (see hole): the pockets' openings."""
    mesh = hull.data
    slot = next((i for i, m in enumerate(mesh.materials) if m and m.name == '__cut'), -1)
    if slot < 0:
        return
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index == slot], context='FACES')
    bm.to_mesh(mesh)
    bm.free()


def place(hull, piece, item, placed):
    """Puts a piece cut from the skin in its place. A part that is a hole in a real car (glass, lamps, grilles, the
    lines between the panels) becomes a pocket in the skin with walls; one that lies in such a pocket sits in it;
    the rest (paint, chrome, the plate) lies a little above the skin, as before."""
    mat = item['mat']
    layer = piece['layer']
    parent = parent_of(piece, placed)
    depth, wall = RECESS.get(mat, (0.0, None))
    depth = item.get('depth', depth)
    lift = item.get('lift', 0.003)
    walls = False
    if parent is None and depth > 0 and '--norecess' not in sys.argv:
        hole(hull, piece)
        offset, walls = -depth, True
    elif parent is None:
        offset = lift * layer
    elif mat in LAMPS and parent.offset < -0.015:
        offset = parent.offset * 0.5  # a lamp halfway down its housing
    else:
        offset = parent.offset + lift
    placed.append(Placed(piece, offset, layer))

    cover = None
    if walls and (mat in LAMPS or mat == 'Housing'):
        # A clear glass over the lamp's pocket, where the skin was: the lamp is seen under glass, as on a real car.
        cover = piece.copy()
        cover.data = piece.data.copy()
        cover.name = f'Cover_{piece.name}'
        bpy.context.collection.objects.link(cover)
        cover.data.materials.clear()
        cover.data.materials.append(material('Cover'))
        for v in cover.data.vertices:
            v.co += v.normal * 0.0008

    mesh = piece.data
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.normal_update()
    moves = {v: v.normal.copy() * offset for v in bm.verts}
    if walls:
        if wall != mat:
            mesh.materials.append(material(wall))
        side = 1 if wall != mat else 0
        rim = [e for e in bm.edges if e.is_boundary]
        made = bmesh.ops.extrude_edge_only(bm, edges=rim)['geom']
        for f in made:
            if isinstance(f, bmesh.types.BMFace):
                f.material_index = side
                f.smooth = False
    for v, move in moves.items():
        v.co += move
    bm.to_mesh(mesh)
    bm.free()
    return cover


def crease(obj, angle=35.0):
    """Keeps the hard edges of a boxy piece hard when the whole car is shaded smooth."""
    bm = bmesh.new()
    bm.from_mesh(obj.data)
    limit = math.radians(angle)
    for e in bm.edges:
        if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > limit:
            e.smooth = False
    for f in bm.faces:
        f.smooth = True
    bm.to_mesh(obj.data)
    bm.free()


def solid_prisms(body: Body, item, name):
    """The prisms of a solid piece: its shape pushed across the car (side view: `y`, on both sides with `both`),
    along it (front and rear view: `s`) or up (top view: `z`)."""
    view = item['view']
    out = []
    for poly in item['polys']:
        if view in ('side', 'top'):
            flat = {'outer': [(body.mid - a, b) for a, b in poly['outer']], 'holes': []}
            if view == 'side':
                lo, hi = item['y']
                spans = [(lo, hi)] + ([(-hi, -lo)] if item.get('both', lo > 0) else [])
            else:
                spans = [tuple(item['z'])]
        else:
            flat = poly
            s0, s1 = item['s']
            spans = [(body.mid - s1, body.mid - s0)]
        for lo, hi in spans:
            out.append(prism(flat, view, lo, hi, name))
    return out


def solid(body: Body, item, index):
    """A shape of a view as a solid piece (a bumper, a fender, a wing, a tank's turret)."""
    made = []
    for k, obj in enumerate(solid_prisms(body, item, f"{item.get('name', 'solid')}_{index}")):
        if 'and' in item:  # only what is also inside the other view's shape
            for other in solid_prisms(body, item['and'], 'and'):
                mod = obj.modifiers.new('and', 'BOOLEAN')
                mod.operation = 'INTERSECT'
                mod.solver = 'EXACT'
                mod.object = other
                select_only(obj)
                bpy.ops.object.modifier_apply(modifier='and')
                bpy.data.objects.remove(other, do_unlink=True)
        obj.data.materials.clear()
        obj.data.materials.append(material(item['mat']))
        obj.data.polygons.foreach_set('material_index', [0] * len(obj.data.polygons))
        if item.get('bevel'):
            bm = bmesh.new()
            bm.from_mesh(obj.data)
            sharp = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0.0) > math.radians(30)]
            bmesh.ops.bevel(bm, geom=sharp, offset=item['bevel'], segments=2, profile=0.5, affect='EDGES')
            bm.to_mesh(obj.data)
            bm.free()
        crease(obj)
        made.append(obj)
    return made


def paint_body(body_obj, body: Body, car):
    """The skin's own materials: the paint, and the dark underside."""
    mesh = body_obj.data
    for name in ('Paint', 'Hardware'):
        mesh.materials.append(material(name))
    for p in mesh.polygons:
        p.material_index = 1 if p.normal.z < -0.85 else 0


def cut_arches(hull, body: Body, car):
    """Cuts the wheel arches out of the smooth skin: on each side a pocket in the shape the side view shows, deep
    enough for the tire, dark inside."""
    b = car.get('build', {})
    depth = b.get('tire', 0.225) + b.get('wheelInset', 0.03) + 0.07
    for end, outline in car.get('arches', {}).items():
        flat = {'outer': [(body.mid - a, h) for a, h in outline], 'holes': []}
        for sign in (1, -1):
            lo, hi = body.half_max - depth, body.half_max + 0.4
            cutter = prism(flat, 'side', min(sign * lo, sign * hi), max(sign * lo, sign * hi), f'arch_{end}')
            cutter.data.materials.append(material('Interior'))
            mod = hull.modifiers.new('arch', 'BOOLEAN')
            mod.operation = 'DIFFERENCE'
            mod.solver = 'EXACT'
            mod.object = cutter
            if hasattr(mod, 'material_mode'):
                mod.material_mode = 'TRANSFER'
            select_only(hull)
            bpy.ops.object.modifier_apply(modifier='arch')
            bpy.data.objects.remove(cutter, do_unlink=True)


def join(objects, name):
    objects = [o for o in objects if o]
    if not objects:
        return None
    select_only(objects[0])
    for o in objects:
        o.select_set(True)
    bpy.ops.object.join()
    out = bpy.context.view_layer.objects.active
    out.name = name
    return out


def build(car):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    body = Body(car)
    b = car.get('build', {})
    overrides.clear()
    if b.get('paint'):
        overrides['Paint'] = {'color': b['paint'], **b.get('paintLook', {})}
    for name, look in b.get('looks', {}).items():
        overrides[name] = look
    hull = skin(body, relax=b.get('relax', 3), end_round=b.get('endRound', 0.04))
    clean = Smooth(hull)
    paint_body(hull, body, car)
    cut_arches(hull, body, car)
    parts.cuts(car, body, hull)
    pieces = []
    bpy.context.view_layer.update()
    # The patches are cut from a copy of the skin as it is now; the pockets are cut into the skin itself.
    base = hull.copy()
    base.data = hull.data.copy()
    bpy.context.collection.objects.link(base)
    bpy.context.view_layer.update()
    items = [] if '--nopatch' in sys.argv else car['patches']
    order = sorted(range(len(items)), key=lambda i: items[i].get('layer', 1))
    placed = []
    covers = []
    for i in order:
        for piece, item in patch(base, body, items[i], i):
            cover = place(hull, piece, item, placed)
            pieces.append(piece)
            if cover:
                covers.append(cover)
    open_holes(hull)
    bpy.data.objects.remove(base, do_unlink=True)
    on_skin = list(pieces) + covers
    pieces += covers

    for i, item in enumerate(car.get('solids', [])):
        pieces += solid(body, item, i)

    extras = parts.extras(car, body, hull)
    wheels = parts.wheels(car, body)

    root = bpy.data.objects.new(car['id'], None)
    bpy.context.collection.objects.link(root)
    for obj in extras:
        select_only(obj)
        bpy.ops.object.shade_smooth()
    if '--nosmooth' not in sys.argv:
        for obj in [hull] + on_skin:
            clean.apply(obj)
    shell = join([hull] + pieces + extras, 'Shell')
    shell.parent = root
    for w in wheels:
        w.parent = root
    return root


def export(path):
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(filepath=str(path), export_format='GLB', use_selection=True, export_apply=True, export_yup=True, export_tangents=False, export_animations=False)


def main():
    args = sys.argv[sys.argv.index('--') + 1:]
    car = json.loads(Path(args[0]).read_text())
    out = Path(args[1])
    build(car)
    out.parent.mkdir(parents=True, exist_ok=True)
    if '--blend' in args:
        bpy.ops.wm.save_as_mainfile(filepath=str(Path(args[args.index('--blend') + 1]).resolve()))
    export(out)
    if '--render' in args:
        import render
        only = args[args.index('--views') + 1].split(',') if '--views' in args else None
        size = (960, 540) if '--small' in args else (1280, 720)
        if '--clay' in args:
            render.clay()
        render.shots(Path(args[args.index('--render') + 1]), car, size=size, samples=24 if '--small' in args else 48, only=only)
    print('built', out)


if __name__ == '__main__':
    main()
