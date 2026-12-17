"""Makes the light copy of a built car, for the street's traffic:

    blender -b -P lod.py -- <car.glb> <out-lod.glb> [--tris 5000]

The copy is five meshes named by what the app colors on each traffic car: `paint` (each car gets its own color),
`glass`, `dark` (trim, tires, the underside), `tail` and `head` (the lamps: on, off, braking). The wheels become
plain drums. pack.mjs --layers then compresses it.
"""

import math
import sys
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector

ORDER = ['paint', 'glass', 'dark', 'tail', 'head']


def layer(material: str) -> str:
    name = material.split('.')[0]
    if name.startswith('Paint') or name in ('Army', 'Gap'):  # the seams are grooves in the paint now
        return 'paint'
    if name == 'Cover':
        return None  # the clear glass over the lamps: not in a far car
    return {'Glass': 'glass', 'Brakelight': 'tail', 'Headlight': 'head'}.get(name, 'dark')


def only(obj):
    bpy.ops.object.select_all(action='DESELECT')
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj


def main():
    args = sys.argv[sys.argv.index('--') + 1:]
    src, out = args[0], Path(args[1])
    target = int(args[args.index('--tris') + 1]) if '--tris' in args else 5000
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=src)
    meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
    bpy.ops.object.select_all(action='DESELECT')
    for o in meshes:
        o.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.parent_clear(type='CLEAR_KEEP_TRANSFORM')
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
    materials = {name: bpy.data.materials.new(name) for name in ORDER}

    # The wheels: plain drums in their places.
    body = []
    for o in meshes:
        if not o.name.startswith('Wheel'):
            body.append(o)
            continue
        corners = [Vector(c) for c in o.bound_box]
        lo = Vector((min(c.x for c in corners), min(c.y for c in corners), min(c.z for c in corners)))
        hi = Vector((max(c.x for c in corners), max(c.y for c in corners), max(c.z for c in corners)))
        bpy.ops.mesh.primitive_cylinder_add(vertices=18, radius=(hi.z - lo.z) / 2, depth=hi.y - lo.y, location=(lo + hi) / 2, rotation=(math.pi / 2, 0, 0))
        drum = bpy.context.active_object
        drum.data.materials.append(materials['dark'])
        bpy.data.objects.remove(o, do_unlink=True)
        body.append(drum)

    shell = max((o for o in body if o.data.materials and len(o.data.polygons) > 200), key=lambda o: len(o.data.polygons))
    mesh = shell.data
    slots = [ORDER.index(layer(m.name)) if layer(m.name) else -1 for m in mesh.materials]
    bm = bmesh.new()
    bm.from_mesh(mesh)
    # (The thin lines around doors and lids were deleted here; they are grooves in the paint now, see layer.)
    seams = set()  # the seams are grooves painted like the body now (see layer): none are deleted
    seen = set()
    thin = []
    for start in bm.faces:
        if start in seen or start.material_index not in seams:
            continue
        island, queue = [], [start]
        seen.add(start)
        while queue:
            f = queue.pop()
            island.append(f)
            for e in f.edges:
                for g in e.link_faces:
                    if g not in seen:
                        seen.add(g)
                        queue.append(g)
        points = [v.co for f in island for v in f.verts]
        size = Vector((max(p.x for p in points) - min(p.x for p in points), max(p.y for p in points) - min(p.y for p in points), max(p.z for p in points) - min(p.z for p in points))).length
        if sum(f.calc_area() for f in island) < 0.05 * size * size:
            thin += island
    thin += [f for f in bm.faces if slots[f.material_index] < 0]
    bmesh.ops.delete(bm, geom=list(set(thin)), context='FACES')
    for f in bm.faces:
        f.material_index = slots[f.material_index]
    # The small pieces that lie over the paint: a little farther out, so the trimmed paint does not come through.
    # (Glass, lamps and grilles sit in pockets now: they only come a little closer to the surface.)
    bm.normal_update()
    for v in bm.verts:
        if v.link_faces and all(f.material_index != 0 for f in v.link_faces):
            v.co += v.normal * 0.004
    bm.to_mesh(mesh)
    bm.free()
    # Clearing the slots resets the faces' slots: keep them, and give them back.
    index = [p.material_index for p in mesh.polygons]
    mesh.materials.clear()
    for name in ORDER:
        mesh.materials.append(materials[name])
    mesh.polygons.foreach_set('material_index', index)
    mesh.update()
    triangles = sum(len(p.vertices) - 2 for p in mesh.polygons)
    only(shell)
    mod = shell.modifiers.new('light', 'DECIMATE')
    mod.ratio = min(1.0, target / max(1, triangles))
    bpy.ops.object.modifier_apply(modifier='light')

    bpy.ops.object.select_all(action='DESELECT')
    for o in body:
        o.select_set(True)
    bpy.context.view_layer.objects.active = shell
    bpy.ops.object.join()
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.separate(type='MATERIAL')
    bpy.ops.object.mode_set(mode='OBJECT')
    kept = []
    for o in [o for o in bpy.context.scene.objects]:
        if o.type != 'MESH' or not o.data.polygons:
            bpy.data.objects.remove(o, do_unlink=True)
            continue
        name = o.material_slots[o.data.polygons[0].material_index].material.name
        o.name = o.data.name = name
        for p in o.data.polygons:
            p.use_smooth = True
        kept.append(o)
    bpy.ops.object.select_all(action='DESELECT')
    for o in kept:
        o.select_set(True)
    out.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=str(out), export_format='GLB', use_selection=True, export_apply=True, export_yup=True, export_tangents=False, export_animations=False, export_materials='NONE')
    print('lod', out, {o.name: sum(len(p.vertices) - 2 for p in o.data.polygons) for o in kept})


if __name__ == '__main__':
    main()
