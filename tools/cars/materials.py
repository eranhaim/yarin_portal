"""The materials of the cars. The names are the ones the app looks for (PlayerCar.tsx): Paint, Glass, Headlight,
Brakelight, Signallight, License, Interior, Hardware, Rim2, Disc, Mirror, Dashboard."""

import bpy


def rgb(code: str):
    code = code.lstrip('#')
    r, g, b = (int(code[i:i + 2], 16) / 255 for i in (0, 2, 4))
    lin = lambda c: c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4
    return (lin(r), lin(g), lin(b), 1.0)


# name: color, metallic, roughness, then options (coat, emission)
LOOKS = {
    'Paint': ('#b3161c', 0.55, 0.32, {'coat': 1.0}),
    'Paint2': ('#16181c', 0.5, 0.35, {'coat': 1.0}),
    'Glass': ('#0a0e13', 0.85, 0.06, {}),
    'Trim': ('#141518', 0.0, 0.55, {}),
    'Gap': ('#060607', 0.0, 0.85, {}),
    'Chrome': ('#e2e6ea', 1.0, 0.12, {}),
    'Headlight': ('#f4f6f8', 0.2, 0.08, {'emission': ('#eef5ff', 0.25)}),
    'Brakelight': ('#a3150f', 0.0, 0.2, {'emission': ('#ff1a14', 0.35)}),
    'Signallight': ('#e8922a', 0.0, 0.25, {}),
    'Housing': ('#c9ced4', 0.55, 0.32, {}),
    'Lens': ('#dde3e9', 0.4, 0.06, {}),
    'Cover': ('#ffffff', 0.0, 0.02, {'alpha': 0.14}),  # the clear glass over a lamp
    'License': ('#f2c230', 0.0, 0.5, {}),
    'Interior': ('#09090a', 0.0, 1.0, {}),
    'Hardware': ('#0d0d0f', 0.0, 0.8, {}),
    'Tire': ('#1b1b1d', 0.0, 0.9, {}),
    'Rim': ('#c9ced3', 1.0, 0.25, {}),
    'Rim2': ('#1a1b1d', 0.6, 0.5, {}),
    'Disc': ('#6d7074', 0.8, 0.45, {}),
    'Caliper': ('#c1121c', 0.3, 0.4, {}),
    'Mirror': ('#cfd8e0', 1.0, 0.04, {}),
    'Steel': ('#8d9196', 0.9, 0.4, {}),
    'Canvas': ('#3b3a33', 0.0, 0.95, {}),
    'Army': ('#4c5338', 0.0, 0.8, {}),
    'Track': ('#232322', 0.3, 0.75, {}),
}

overrides: dict[str, dict] = {}


def material(name: str):
    found = bpy.data.materials.get(name)
    if found:
        return found
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    color, metallic, roughness, options = LOOKS.get(name, ('#ff00ff', 0.0, 0.5, {}))
    extra = overrides.get(name, {})
    color = extra.get('color', color)
    bsdf.inputs['Base Color'].default_value = rgb(color)
    bsdf.inputs['Metallic'].default_value = extra.get('metallic', metallic)
    bsdf.inputs['Roughness'].default_value = extra.get('roughness', roughness)
    coat = extra.get('coat', options.get('coat'))
    if coat:
        bsdf.inputs['Coat Weight'].default_value = coat * 0.8  # a full coat washes the color out in a bright room
        bsdf.inputs['Coat Roughness'].default_value = 0.05
    if 'emission' in options:
        glow, strength = options['emission']
        bsdf.inputs['Emission Color'].default_value = rgb(glow)
        bsdf.inputs['Emission Strength'].default_value = strength
    if 'alpha' in options:
        bsdf.inputs['Alpha'].default_value = options['alpha']
        if hasattr(m, 'surface_render_method'):
            m.surface_render_method = 'BLENDED'
        else:
            m.blend_method = 'BLEND'
    m.diffuse_color = rgb(color)
    return m
