"""Test pictures of a built car (called by build.py --render): three quarters from the front and the rear, the side,
and the front, on a plain floor under the street's sky."""

import math
from pathlib import Path

import bpy
from mathutils import Vector

SKY = Path(__file__).resolve().parents[2] / 'client' / 'src' / 'assets' / 'city' / 'sky.hdr'


def clay():
    """One plain glossy material on everything, to judge the surfaces alone."""
    m = bpy.data.materials.new('Clay')
    m.use_nodes = True
    bsdf = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = (0.55, 0.57, 0.6, 1)
    bsdf.inputs['Roughness'].default_value = 0.25
    bsdf.inputs['Metallic'].default_value = 0.4
    for o in bpy.data.objects:
        if o.type == 'MESH':
            for i in range(len(o.data.materials)):
                o.data.materials[i] = m


def look_at(cam, target):
    cam.rotation_euler = (Vector(target) - cam.location).to_track_quat('-Z', 'Y').to_euler()


def shots(out: Path, car, size=(1280, 720), samples=48, only=None):
    out.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    world = bpy.data.worlds.new('World')
    scene.world = world
    world.use_nodes = True
    nodes, links = world.node_tree.nodes, world.node_tree.links
    bg = nodes['Background']
    if SKY.exists():
        env = nodes.new('ShaderNodeTexEnvironment')
        env.image = bpy.data.images.load(str(SKY))
        links.new(env.outputs['Color'], bg.inputs['Color'])
        bg.inputs['Strength'].default_value = 1.0
    else:
        bg.inputs['Color'].default_value = (0.6, 0.75, 1.0, 1)

    bpy.ops.mesh.primitive_plane_add(size=80)
    floor = bpy.context.object
    m = bpy.data.materials.new('Floor')
    m.use_nodes = True
    bsdf = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Base Color'].default_value = (0.16, 0.16, 0.17, 1)
    bsdf.inputs['Roughness'].default_value = 0.7
    floor.data.materials.append(m)

    sun = bpy.data.objects.new('Sun', bpy.data.lights.new('Sun', 'SUN'))
    sun.data.energy = 3.0
    sun.data.angle = math.radians(3)
    sun.rotation_euler = (math.radians(50), 0, math.radians(35))
    scene.collection.objects.link(sun)

    cam = bpy.data.objects.new('Cam', bpy.data.cameras.new('Cam'))
    cam.data.lens = 60
    scene.collection.objects.link(cam)
    scene.camera = cam

    scene.render.engine = 'CYCLES'
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.cycles.device = 'CPU'
    scene.render.resolution_x, scene.render.resolution_y = size
    scene.view_settings.view_transform = 'AgX'

    L = car['length']
    target = (0, 0, car['height'] * 0.42)
    d = L * 1.75
    views = {
        'front34': (d * 0.82, d * 0.62, car['height'] * 1.0),
        'rear34': (-d * 0.82, -d * 0.62, car['height'] * 1.05),
        'side': (0, d * 1.45, car['height'] * 0.55),
        'front': (d * 1.0, 0, car['height'] * 0.6),
        'rear': (-d * 1.0, 0, car['height'] * 0.6),
        'top34': (d * 0.5, d * 0.45, L * 0.95),
    }
    for name, at in views.items():
        if only and name not in only:
            continue
        cam.location = at
        look_at(cam, target)
        scene.render.filepath = str(out / f"{car['id']}-{name}.png")
        bpy.ops.render.render(write_still=True)
