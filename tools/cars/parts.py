"""The parts of a car that are not cut from the body's skin: the wheels, the mirrors, the license plates, the dark
block under the car, and the cuts into the body (a pickup's bed)."""

import math

import bmesh
import bpy
from mathutils import Matrix, Vector

from materials import material


def new_object(name, verts, faces, mat=None, smooth=True):
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(verts, [], faces)
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.collection.objects.link(obj)
    if mat:
        mesh.materials.append(material(mat))
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()
    for p in mesh.polygons:
        p.use_smooth = smooth
    return obj


def box(name, lo, hi, mat, bevel=0.0, smooth=False):
    (x0, y0, z0), (x1, y1, z1) = lo, hi
    verts = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
    faces = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    obj = new_object(name, verts, faces, mat, smooth)
    if bevel:
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bmesh.ops.bevel(bm, geom=list(bm.edges), offset=bevel, segments=3, profile=0.5, affect='EDGES')
        for f in bm.faces:
            f.smooth = True
        bm.to_mesh(obj.data)
        bm.free()
    return obj


def lathe(name, profile, steps, mat, closed=True, axis_y=0.0):
    """Turns a profile of (radius, y) points around the wheel's axle (the Y axis)."""
    verts, faces = [], []
    n = len(profile)
    for k in range(steps):
        a = 2 * math.pi * k / steps
        for r, y in profile:
            verts.append((r * math.cos(a), y + axis_y, r * math.sin(a)))
    last = n if closed else n - 1
    for k in range(steps):
        k2 = (k + 1) % steps
        for i in range(last):
            j = (i + 1) % n
            faces.append((k * n + i, k * n + j, k2 * n + j, k2 * n + i))
    return new_object(name, verts, faces, mat)


def join(objects, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objects[0]
    bpy.ops.object.join()
    out = bpy.context.view_layer.objects.active
    out.name = name
    return out


def tire_profile(R, rim, width, grooves=3):
    """The tire's cut: a flat tread with grooves, round shoulders, and bulging side walls down to the rim."""
    h = width / 2
    pts = []
    shoulder = min(0.035, (R - rim) * 0.4)
    # outer side wall, from the rim up
    for i in range(6):
        t = i / 5
        pts.append((rim + (R - shoulder - rim) * t, h - 0.012 + 0.012 * math.sin(math.pi * t)))
    for i in range(1, 5):
        a = math.pi / 2 * i / 4
        pts.append((R - shoulder + shoulder * math.sin(a), h - shoulder * (1 - math.cos(a))))
    tread = h - shoulder
    if grooves:
        g = 0.006
        step = 2 * tread / (grooves + 1)
        for i in range(grooves):
            y = tread - step * (i + 1)
            pts += [(R, y + g * 1.4), (R - 0.008, y + g), (R - 0.008, y - g), (R, y - g * 1.4)]
    for i in range(4, 0, -1):
        a = math.pi / 2 * i / 4
        pts.append((R - shoulder + shoulder * math.sin(a), -h + shoulder * (1 - math.cos(a))))
    for i in range(5, -1, -1):
        t = i / 5
        pts.append((rim + (R - shoulder - rim) * t, -h + 0.012 - 0.012 * math.sin(math.pi * t)))
    return pts


def spoke(r0, r1, w0, w1, y0, y1, thick, angle):
    """One spoke, from the hub (r0) out to the rim (r1), leaning from y0 to y1."""
    verts = []
    for r, w, y in ((r0, w0, y0), (r1, w1, y1)):
        for dy in (0, -thick):
            for side in (-1, 1):
                verts.append(Vector((side * w / 2, y + dy, r)))
    rot = Matrix.Rotation(angle, 4, 'Y')
    verts = [tuple(rot @ v) for v in verts]
    faces = [(0, 1, 5, 4), (2, 6, 7, 3), (0, 4, 6, 2), (1, 3, 7, 5), (0, 2, 3, 1), (4, 5, 7, 6)]
    return verts, faces


def wheel(name, R, width, style, left):
    """A wheel around the origin, its axle along Y; the outside face looks to +Y (the left side) or -Y."""
    rim_part = style.get('rim', 0.64)
    rim = R * rim_part
    pieces = [lathe('tire', tire_profile(R, rim, width, style.get('grooves', 3)), 40, 'Tire')]
    h = width / 2
    face = h - style.get('inset', 0.03)
    metal = style.get('metal', 'Rim')
    # The rim: a lip at the outside, the barrel, and a dark dish behind the spokes.
    barrel = [(rim + 0.004, h - 0.004), (rim - 0.012, h - 0.008), (rim - 0.02, face - 0.01), (rim - 0.03, -h + 0.02), (rim + 0.004, -h + 0.004)]
    pieces.append(lathe('barrel', barrel, 40, metal, closed=False))
    pieces.append(lathe('dish', [(rim - 0.02, face - 0.075), (0.0, face - 0.075)], 24, 'Rim2', closed=False))
    pieces.append(lathe('disc', [(rim * 0.82, face - 0.06), (rim * 0.3, face - 0.06)], 32, 'Disc', closed=False))
    pieces.append(lathe('back', [(rim - 0.03, -h + 0.03), (0.0, -h + 0.03)], 16, 'Hardware', closed=False))
    count = style.get('spokes', 5)
    kind = style.get('kind', 'star')
    verts, faces = [], []
    hub = rim * style.get('hub', 0.26)

    def add(v, f):
        base = len(verts)
        verts.extend(v)
        faces.extend(tuple(i + base for i in q) for q in f)

    for i in range(count):
        a = 2 * math.pi * i / count
        if kind == 'twin':  # pairs of thin spokes
            for d in (-0.16, 0.16):
                add(*spoke(hub * 0.8, rim - 0.012, rim * 0.09, rim * 0.07, face + 0.004, face - 0.012, 0.03, a + d * 2 * math.pi / count * 1.2))
        elif kind == 'steel':  # a pressed steel wheel: wide flat arms
            add(*spoke(hub * 0.9, rim - 0.012, rim * 0.5, rim * 0.62, face - 0.03, face - 0.02, 0.02, a))
        else:
            add(*spoke(hub * 0.8, rim - 0.012, rim * style.get('spokeIn', 0.2), rim * style.get('spokeOut', 0.3), face + 0.004, face - 0.014, 0.035, a))
    spokes = new_object('spokes', verts, faces, 'Rim2' if kind == 'steel' and style.get('dark') else metal, smooth=False)
    bm = bmesh.new()
    bm.from_mesh(spokes.data)
    bmesh.ops.bevel(bm, geom=list(bm.edges), offset=0.006, segments=2, profile=0.5, affect='EDGES')
    for f in bm.faces:
        f.smooth = True
    bm.to_mesh(spokes.data)
    bm.free()
    pieces.append(spokes)
    cap = [(hub, face - 0.02), (hub, face + 0.006), (hub * 0.82, face + 0.016), (hub * 0.4, face + 0.02), (0.0, face + 0.02)]
    pieces.append(lathe('hub', cap, 24, metal, closed=False))
    nuts = style.get('nuts', 5)
    for i in range(nuts):
        a = 2 * math.pi * (i + 0.5) / nuts
        nut = lathe('nut', [(0.011, face + 0.012), (0.011, face + 0.028), (0.0, face + 0.028)], 6, 'Chrome', closed=False)
        nut.location = (hub * 0.62 * math.cos(a), 0, hub * 0.62 * math.sin(a))
        pieces.append(nut)
    if style.get('caliper'):
        c = box('caliper', (-rim * 0.3, face - 0.085, rim * 0.5), (rim * 0.3, face - 0.045, rim * 0.84), 'Caliper', bevel=0.01)
        pieces.append(c)
    obj = join(pieces, name)
    if not left:
        obj.scale = (1, -1, 1)
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    if not left:
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
        bm.to_mesh(obj.data)
        bm.free()
    return obj


def wheels(car, body):
    b = car.get('build', {})
    style = b.get('wheel', {})
    width = b.get('tire', 0.225)
    out = []
    for end, label in (('front', 'Front'), ('rear', 'Rear')):
        w = car['wheels'][end]
        R = w['r']
        track = b.get('track', {}).get(end) if isinstance(b.get('track'), dict) else b.get('track')
        half = (track / 2) if track else body.half_max - width / 2 - b.get('wheelInset', 0.03)
        for left in (True, False):
            obj = wheel(f"Wheel{label}{'L' if left else 'R'}", R, width, style, left)
            obj.location = (body.mid - w['s'], half if left else -half, R + b.get('wheelLift', 0.0))  # lifted: on a track
            out.append(obj)
    return out


def cuts(car, body, hull):
    """Cuts into the body before the patches: a pickup's bed."""
    for c in car.get('build', {}).get('cuts', []):
        if c['type'] == 'bed':
            s0, s1 = c['s']
            wall = c.get('wall', 0.07)
            half = c.get('half', body.half_max - wall)
            cutter = box('bedcut', (body.mid - s1, -half, c['floor']), (body.mid - s0, half, c.get('top', 3.0)), c.get('mat', 'Trim'), bevel=c.get('bevel', 0.03))
        elif c['type'] == 'box':
            cutter = box('cut', tuple(c['lo']), tuple(c['hi']), c.get('mat', 'Trim'), bevel=c.get('bevel', 0.0))
        else:
            continue
        mod = hull.modifiers.new('cut', 'BOOLEAN')
        mod.operation = 'DIFFERENCE'
        mod.solver = 'EXACT'
        mod.object = cutter
        if hasattr(mod, 'material_mode'):
            mod.material_mode = 'TRANSFER'
        bpy.ops.object.select_all(action='DESELECT')
        hull.select_set(True)
        bpy.context.view_layer.objects.active = hull
        bpy.ops.object.modifier_apply(modifier='cut')
        bpy.data.objects.remove(cutter, do_unlink=True)


def surface_x(hull, y, z, from_front, body):
    """Where a ray along the car meets the skin at (y, z): the x of the nose or the tail there."""
    far = body.mid + 1.0 if from_front else body.mid - body.length - 1.0
    hit, loc, normal, _ = hull.ray_cast(Vector((far, y, z)), Vector((-1 if from_front else 1, 0, 0)))
    return (loc, normal) if hit else (None, None)


def plate(name, hull, body, place, from_front):
    (w0, h0), (w1, h1) = place['min'], place['max']
    y, z = (w0 + w1) / 2, (h0 + h1) / 2
    sign = 1 if from_front else -1
    if 'x' in place:  # on a piece that is not the skin (a bumper): the place along the car is given
        x = place['x']
    else:
        loc, normal = surface_x(hull, y, z, from_front, body)
        if loc is None:
            return None
        x = loc.x + sign * 0.012
    hw, hh = (w1 - w0) / 2, (h1 - h0) / 2
    # Seen from outside the car, the plate reads from left to right.
    verts = [(x, y + sign * hw, z - hh), (x, y - sign * hw, z - hh), (x, y - sign * hw, z + hh), (x, y + sign * hw, z + hh)]
    obj = new_object(name, verts, [(0, 1, 2, 3)], 'License', smooth=False)
    uv = obj.data.uv_layers.new(name='UVMap')
    for loop, co in zip(obj.data.loops, [(0, 0), (1, 0), (1, 1), (0, 1)]):
        uv.data[loop.index].uv = co
    frame = box(name + 'Frame', (x - sign * 0.011, y - hw - 0.012, z - hh - 0.012), (x - sign * 0.002, y + hw + 0.012, z + hh + 0.012), 'Trim')
    return [obj, frame]


def mirror(body, side_place, front_place, left, paint='Paint'):
    """A door mirror: a rounded housing where the views show it, a glass on its back, and a short arm to the door."""
    (s0, h0), (s1, h1) = side_place['min'], side_place['max']
    w_in = min(abs(front_place['min'][0]), abs(front_place['max'][0]))
    w_out = max(abs(front_place['min'][0]), abs(front_place['max'][0]))
    fh0, fh1 = front_place['min'][1], front_place['max'][1]
    sign = 1 if left else -1
    x0, x1 = body.mid - s1, body.mid - s0
    depth = max(0.09, min(0.16, x1 - x0))
    xc = (x0 + x1) / 2
    lo = (xc - depth / 2, min(sign * w_in, sign * w_out), fh0)
    hi = (xc + depth / 2, max(sign * w_in, sign * w_out), fh1)
    housing = box('mirror', lo, hi, paint, bevel=min(0.045, (fh1 - fh0) * 0.42, depth * 0.42), smooth=True)
    # The front of the housing is rounder than its back: pull the front face's points in.
    for v in housing.data.vertices:
        t = (v.co.x - lo[0]) / depth
        if t > 0.5:
            k = 1 - 0.35 * ((t - 0.5) * 2) ** 2
            v.co.y = (lo[1] + hi[1]) / 2 + (v.co.y - (lo[1] + hi[1]) / 2) * k
            v.co.z = (lo[2] + hi[2]) / 2 + (v.co.z - (lo[2] + hi[2]) / 2) * k
    glass = box('mirrorGlass', (lo[0] - 0.004, lo[1] + 0.015, lo[2] + 0.015), (lo[0] + 0.004, hi[1] - 0.015, hi[2] - 0.015), 'Mirror')
    door = body.width_at((s0 + s1) / 2, (fh0 + fh1) / 2 - 0.02)
    arm = box('mirrorArm', (xc - 0.03, min(sign * (door - 0.03), sign * w_in), fh0 + 0.01), (xc + 0.03, max(sign * (door - 0.03), sign * w_in), fh0 + 0.05), 'Trim', bevel=0.008)
    return [housing, glass, arm]


def extras(car, body, hull):
    b = car.get('build', {})
    places = car.get('places', {})
    out = []
    wheels_ = car['wheels']
    tire = b.get('tire', 0.225)
    # The axles, seen in the gap behind the wheels.
    front_x = body.mid - wheels_['front']['s']
    rear_x = body.mid - wheels_['rear']['s']
    R = max(wheels_['front']['r'], wheels_['rear']['r'])
    inner = body.half_max - tire - b.get('wheelInset', 0.03)
    for x in (front_x, rear_x):
        axle = lathe('axle', [(0.05, -inner), (0.05, inner)], 10, 'Hardware', closed=False)
        axle.location = (x, 0, R)
        out.append(axle)
    if 'plateFront' in places:
        out += plate('PlateFront', hull, body, places['plateFront'], True) or []
    if 'plateRear' in places:
        out += plate('PlateRear', hull, body, places['plateRear'], False) or []
    if 'mirrorSide' in places and 'mirrorFront' in places:
        for left in (True, False):
            out += mirror(body, places['mirrorSide'], places['mirrorFront'], left, b.get('mirrorMat', 'Paint'))
    for e in b.get('extras', []):
        if e['type'] == 'box':
            lo, hi = e['lo'], e['hi']
            sides = (1, -1) if e.get('both') else (1,)
            for sgn in sides:
                a = (lo[0], min(sgn * lo[1], sgn * hi[1]), lo[2])
                c = (hi[0], max(sgn * lo[1], sgn * hi[1]), hi[2])
                out.append(box(e.get('name', 'extra'), a, c, e['mat'], bevel=e.get('bevel', 0.0), smooth=bool(e.get('bevel'))))
        elif e['type'] == 'wheel':  # a spare wheel: it looks to the rear (or up), and does not turn
            looks = e.get('looks', 'rear')
            if looks == 'side':  # on both sides of the car, like the road wheels of a tank
                x, y, z = e['at']
                for left in (True, False):
                    w = wheel(e.get('name', 'Road'), e['r'], e.get('width', b.get('tire', 0.225)), b.get('wheel', {}), left)
                    w.location = (x, y if left else -y, z)
                    out.append(w)
                continue
            w = wheel(e.get('name', 'Spare'), e['r'], e.get('width', b.get('tire', 0.225)), b.get('wheel', {}), True)
            w.rotation_euler = (0, 0, math.pi / 2) if looks == 'rear' else (math.pi / 2, 0, 0)
            w.location = tuple(e['at'])
            out.append(w)
        elif e['type'] == 'tube':  # along Y (a bar across the car) or X
            r = e['r']
            h = e['len'] / 2
            line = [(0.0, -h), (r, -h), (r, h), (0.0, h)] if e.get('cap') else [(r, -h), (r, h)]
            t = lathe(e.get('name', 'tube'), line, e.get('sides', 12), e['mat'], closed=False)
            if e.get('along') == 'x':
                t.rotation_euler = (0, 0, math.pi / 2)
            elif e.get('along') == 'z':
                t.rotation_euler = (math.pi / 2, 0, 0)
            t.location = tuple(e['at'])
            out.append(t)
    return out
