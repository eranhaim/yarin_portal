"""Turns the traced views of a blueprint (trace.py) and a car's spec into the car's measures in meters:

    python shape.py <spec.json> <work dir> <out.car.json>

The spec names the traced folder, the real length, and which parts of each view are what (glass, lamps, doors ...).
The result holds the body's lines along the car (top, bottom, half width), the body's section (from the front and the
rear view), the wheels, and every patch (a part of a view that becomes its own piece of the surface) as polygons.

Coordinates of the result: s runs from the front bumper (0) to the rear, h up from the road, w across from the middle
(+w = the car's left side).
"""

import json
import math
import sys
from pathlib import Path

import cv2
import numpy as np
from scipy.ndimage import gaussian_filter1d, median_filter
from shapely.geometry import MultiPolygon, Polygon
from shapely.ops import unary_union


def load(work: Path, name: str):
    path = work / f'{name}.json'
    return json.loads(path.read_text()) if path.exists() else None


def mask_of(size, polygons):
    m = np.zeros((size[1], size[0]), np.uint8)
    for pts in polygons:
        cv2.fillPoly(m, [np.array(pts, np.int32)], 1)
    return m


def body_mask(view, drop, discs=()):
    """The view's outline as a mask, without the dropped parts (mirrors, flaps) and the wheels."""
    m = mask_of(view['size'], [view['outline']])
    parts = {p['id']: p for p in view['parts']}
    for i in drop:
        cut = mask_of(view['size'], [parts[i]['points']])
        m[cv2.dilate(cut, np.ones((7, 7), np.uint8)) == 1] = 0
    for cx, cy, r in discs:
        cv2.circle(m, (int(round(cx)), int(round(cy))), int(round(r)), 0, -1)
    for x0, y0, x1, y1 in view.get('erase', []):  # what is drawn there is not the body (a spare wheel, a bumper)
        m[int(y0):int(y1), int(x0):int(x1)] = 0
    m = cv2.morphologyEx(m, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))
    count, labels, stats, _ = cv2.connectedComponentsWithStats(m, connectivity=8)
    if count > 2:
        m = (labels == 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))).astype(np.uint8)
    return m


def smooth(values, sigma):
    return gaussian_filter1d(median_filter(np.asarray(values, float), size=5, mode='nearest'), sigma, mode='nearest')


def fill_notches(values, window):
    """A line without its short dips (a mirror that was dropped, a gap between two parts): closed over `window`
    samples, so a rise or a fall of the line itself stays as it is."""
    v = np.asarray(values, dtype=float)
    k = max(1, int(window) // 2)
    pad = np.pad(v, k, constant_values=-np.inf)
    up = np.array([pad[i:i + 2 * k + 1].max() for i in range(len(v))])
    pad = np.pad(up, k, constant_values=np.inf)
    return np.array([pad[i:i + 2 * k + 1].min() for i in range(len(v))])


def one_hill(values):
    """A section's widths with one widest place: wider and wider up to it, narrower and narrower above it."""
    v = np.asarray(values, dtype=float)
    return np.minimum(np.maximum.accumulate(v), np.maximum.accumulate(v[::-1])[::-1])


def ground_of(view):
    return view.get('ground') or view['extent'][3]


class Side:
    def __init__(self, view, spec, length):
        self.view = view
        cfg = spec.get('side', {})
        x0, _, x1, _ = view['extent']
        # The ends of the car: the outline's, unless the spec gives them (a spare wheel or a tow bar that sticks out).
        x0, x1 = cfg.get('ends', [x0, x1])
        self.scale = length / (x1 - x0)
        self.ground = ground_of(view)
        self.front_left = spec.get('frontIs', 'left') == 'left'
        self.x_front = x0 if self.front_left else x1
        self.x0, self.x1 = x0, x1
        self.cfg = cfg

    def s(self, px):
        return (px - self.x_front) * self.scale * (1 if self.front_left else -1)

    def h(self, py):
        return (self.ground - py) * self.scale

    def to_m(self, pts):
        return [[self.s(x), self.h(y)] for x, y in pts]


def wheels_of(side: Side, spec):
    """Each axle: where it is along the car, and the wheel's radius. From a tire's part, or a given circle."""
    parts = {p['id']: p for p in side.view['parts']}
    cfg = side.cfg.get('wheels', {})
    found = {}
    for end in ('front', 'rear'):
        v = cfg.get(end)
        if isinstance(v, int):
            bx0, by0, bx1, by1 = parts[v]['box']
            r = (side.ground - by0) / 2
            found[end] = [(bx0 + bx1) / 2, side.ground - r, r]
        elif isinstance(v, list):
            found[end] = v
    if not found and not cfg:
        # The tires: big, as wide as high, and standing on the road.
        height = side.ground - side.view['extent'][1]
        rings = []
        for p in side.view['parts']:
            bx0, by0, bx1, by1 = p['box']
            w, h = bx1 - bx0, by1 - by0
            if h > height * 0.3 and abs(w - h) < h * 0.12 and side.ground - by1 < 8 and not p.get('dense'):
                rings.append((w * h, (bx0 + bx1) / 2, h / 2))
        rings.sort(reverse=True)
        picked = []
        for _, cx, r in rings:
            if all(abs(cx - c) > r for c, _ in picked):
                picked.append((cx, r))
            if len(picked) == 2:
                break
        if len(picked) == 2:
            picked.sort()
            r = max(picked[0][1], picked[1][1])
            first, second = ('front', 'rear') if side.front_left else ('rear', 'front')
            found[first] = [picked[0][0], side.ground - r, r]
            found[second] = [picked[1][0], side.ground - r, r]
    base = spec.get('wheelbase')
    if base and len(found) == 1:
        (end, (cx, cy, r)), = found.items()
        sign = 1 if side.front_left else -1
        shift = base / side.scale * sign * (1 if end == 'front' else -1)
        found['rear' if end == 'front' else 'front'] = [cx + shift, cy, r]
    if len(found) != 2:
        raise SystemExit('the spec needs both wheels (or one and the wheelbase)')
    return found


def lines_along(side: Side, wheels, step=0.005):
    """The body's top and bottom line along the car. The bottom runs straight over the wheel arches: they are cut out
    of the finished skin later (arches_of), so the skin itself stays smooth."""
    cfg = side.cfg
    arch = cfg.get('archGap', 1.08)
    parts = {p['id']: p for p in side.view['parts']}
    m = body_mask(side.view, cfg.get('void', []) + cfg.get('drop', []), [(cx, cy, r * arch) for cx, cy, r in wheels.values()])
    cols = np.arange(side.x0, side.x1)
    top = np.full(len(cols), np.nan)
    bottom = np.full(len(cols), np.nan)
    for k, x in enumerate(cols):
        ys = np.nonzero(m[:, x])[0]
        if len(ys):
            top[k], bottom[k] = ys[0], ys[-1] + 1
    # Over the arches (the wheel and the gaps drawn around it) the bottom is not known: bridge it.
    for cx, cy, r in wheels.values():
        lo, hi = cx - r * arch - 3, cx + r * arch + 3
        for i in cfg.get('void', []):
            bx0, _, bx1, _ = parts[i]['box']
            if bx0 < cx < bx1:
                lo, hi = min(lo, bx0 - 3), max(hi, bx1 + 3)
        bottom[(cols >= lo) & (cols <= hi)] = np.nan
    ok = ~np.isnan(top)
    top = np.interp(cols, cols[ok], top[ok])
    ok = ~np.isnan(bottom)
    bottom = np.interp(cols, cols[ok], bottom[ok])
    sig = cfg.get('smooth', 4.0)
    top_m = side.h(smooth(top, sig))
    bottom_m = side.h(smooth(bottom, sig))
    s_px = np.array([side.s(x + 0.5) for x in cols])
    order = np.argsort(s_px)
    length = (side.x1 - side.x0) * side.scale
    s = np.arange(0, length + step / 2, step)
    return s, np.interp(s, s_px[order], top_m[order]), np.maximum(0.02, np.interp(s, s_px[order], bottom_m[order]))


def arches_of(side: Side, wheels):
    """The opening of each wheel arch in the side view: the round gap around the tire, the gaps the drawing shows
    around it, and all that is under them down to the road."""
    from shapely.geometry import Point, box
    cfg = side.cfg
    arch = cfg.get('archGap', 1.08)
    parts = {p['id']: p for p in side.view['parts']}
    out = {}
    for end, (cx, cy, r) in wheels.items():
        shapes = [Point(cx, cy).buffer(r * arch, 48), box(cx - r * arch, cy, cx + r * arch, side.ground + 20)]
        for i in cfg.get('void', []):
            bx0, _, bx1, _ = parts[i]['box']
            if bx0 < cx < bx1:
                shapes.append(Polygon(parts[i]['points']).buffer(2.5))
        geom = unary_union(shapes).buffer(4, join_style=1).buffer(-4, join_style=1).simplify(0.8)
        geom = max(geom.geoms, key=lambda g: g.area) if isinstance(geom, MultiPolygon) else geom
        out[end] = [[round(a, 4), round(b, 4)] for a, b in chaikin(side.to_m(list(geom.exterior.coords)[:-1]), 1)]
    return out


def section_of(view, drop, scale, flip):
    """The half width of the body at each height, from a front or a rear view."""
    m = body_mask(view, drop)
    ground = ground_of(view)
    ys, xs = np.nonzero(m)
    center = (xs.min() + xs.max() + 1) / 2
    rows = np.arange(ys.min(), ys.max() + 1)
    half = np.zeros(len(rows))
    for k, y in enumerate(rows):
        x = np.nonzero(m[y])[0]
        half[k] = (x.max() + 1 - x.min()) / 2 if len(x) else 0
    h = (ground - rows - 0.5) * scale
    order = np.argsort(h)
    half = smooth(one_hill(half[order]), 2.5) * scale
    return {'h': h[order].round(4).tolist(), 'w': half.round(4).tolist()}, center


def plan_of(view, spec, side_len):
    """The half width along the car, from a top view."""
    cfg = spec.get('top', {})
    m = body_mask(view, cfg.get('drop', []))
    ys, xs = np.nonzero(m)
    if cfg.get('turned'):  # the car stands upright in the picture
        m = m.T
        ys, xs = np.nonzero(m)
    x0, x1 = xs.min(), xs.max() + 1
    scale = side_len / (x1 - x0)
    cols = np.arange(x0, x1)
    half = np.array([(np.nonzero(m[:, x])[0].max() + 1 - np.nonzero(m[:, x])[0].min()) / 2 for x in cols])
    half = smooth(half, 1.5) * scale
    front_left = cfg.get('frontIs', spec.get('frontIs', 'left')) == 'left'
    s = (cols - x0 + 0.5) * scale if front_left else (x1 - cols - 0.5) * scale
    order = np.argsort(s)
    center = (ys.min() + ys.max() + 1) / 2
    # px -> (s, w): +w is the car's left side (the top of the picture when the front looks left).
    to_m = lambda pts: [[(x - x0) * scale if front_left else (x1 - x) * scale, (center - y) * scale * (1 if front_left else -1)] for x, y in pts]
    return s[order], half[order], to_m


def default_plan(s, length, half, corners):
    """A plan without a top view: full width, with the corners pulled in over `corners` = [front, rear] (m) to the
    given part of the width."""
    (fd, fw), (rd, rw) = corners
    out = np.full(len(s), half)
    for k, v in enumerate(s):
        if v < fd:
            t = v / fd
            out[k] = half * (fw + (1 - fw) * np.sqrt(max(0.0, 1 - (1 - t) ** 2)))
        elif v > length - rd:
            t = (length - v) / rd
            out[k] = half * (rw + (1 - rw) * np.sqrt(max(0.0, 1 - (1 - t) ** 2)))
    return out


def chaikin(points, rounds=2):
    """Cuts the corners of a closed line, so the steps of the pixels turn into smooth curves."""
    pts = np.asarray(points, float)
    for _ in range(rounds):
        nxt = np.roll(pts, -1, axis=0)
        pts = np.stack([pts * 0.75 + nxt * 0.25, pts * 0.25 + nxt * 0.75], axis=1).reshape(-1, 2)
    return pts


def without_holes(poly):
    """A polygon with holes as pieces without any: cut along a line through each hole. (Blender's filled curves do
    not always keep a hole, so a ring, a seam around a door, goes to it as two open halves.)"""
    from shapely.geometry import LineString
    from shapely.ops import split
    if not poly.interiors:
        return [poly]
    x = Polygon(poly.interiors[0]).representative_point().x
    _, lo, _, hi = poly.bounds
    out = []
    for g in split(poly, LineString([(x, lo - 1), (x, hi + 1)])).geoms:
        out += without_holes(g)
    return out


def tidy(geom, strength=1.0):
    """Makes a traced shape clean. The border of a traced part follows the pixels of the drawing: it wobbles, and has
    slivers and notches, and on the car that reads as a line drawn by an unsteady hand. Each piece is closed and
    opened by a radius that fits its own thickness (a thin strip stays, a bump on it goes), then its border is made
    of few straight runs; the corners are rounded later (chaikin)."""
    out = []
    for g in (geom.geoms if isinstance(geom, MultiPolygon) else [geom]):
        if g.is_empty or g.area < 1e-6:
            continue
        thick = 2 * g.area / g.length
        r = min(max(0.22 * thick, 0.003), 0.018) * strength
        t = min(max(0.15 * thick, 0.004), 0.012) * strength
        h = g.buffer(r, join_style=1).buffer(-2 * r, join_style=1).buffer(r, join_style=1)
        if h.is_empty:
            h = g
        out.append(h.simplify(t))
    return unary_union(out).buffer(0) if out else geom


def capsule(geom, thick=None):
    """Each piece as a straight bar with round ends, in the place and the direction of the piece: a door handle, a
    moulding strip. A traced one is a blot; the real one is a bar."""
    from shapely.geometry import LineString
    out = []
    for g in (geom.geoms if isinstance(geom, MultiPolygon) else [geom]):
        if g.is_empty or g.area < 1e-6:
            continue
        a, b, c, d = list(g.minimum_rotated_rectangle.exterior.coords)[:4]
        if math.dist(a, b) < math.dist(b, c):
            a, b, c, d = b, c, d, a
        half = (thick or min(math.dist(b, c), 2.2 * g.area / max(math.dist(a, b), 1e-6))) / 2
        m1, m2 = ((b[0] + c[0]) / 2, (b[1] + c[1]) / 2), ((d[0] + a[0]) / 2, (d[1] + a[1]) / 2)
        length = math.dist(m1, m2)
        if length > 2 * half:  # the round ends stay inside the piece
            k = half / length
            m1, m2 = (m1[0] + (m2[0] - m1[0]) * k, m1[1] + (m2[1] - m1[1]) * k), (m2[0] + (m1[0] - m2[0]) * k, m2[1] + (m1[1] - m2[1]) * k)
        out.append(LineString([m1, m2]).buffer(half, resolution=5))
    return unary_union(out) if out else geom


def polygons_of(geom):
    if geom.is_empty:
        return []
    geoms = geom.geoms if isinstance(geom, MultiPolygon) else [geom]
    out = []
    for g in geoms:
        if g.area < 1e-6:
            continue
        soft = Polygon(chaikin(list(g.exterior.coords)[:-1]), [chaikin(list(r.coords)[:-1]) for r in g.interiors]).buffer(0)
        for part in (soft.geoms if isinstance(soft, MultiPolygon) else [soft]):
            for piece in without_holes(part):
                if piece.area > 1e-6:
                    out.append({'outer': [[round(x, 4), round(y, 4)] for x, y in list(piece.exterior.coords)[:-1]], 'holes': []})
    return out


def main():
    spec_path, work_dir, out_path = sys.argv[1:4]
    spec = json.loads(Path(spec_path).read_text(encoding='utf-8'))
    work = Path(work_dir) / spec.get('trace', '-')
    length = spec['length']
    views = {name: load(work, name) for name in ('side', 'front', 'rear', 'top')}
    for name, view in views.items():
        if view:
            view['erase'] = spec.get(name, {}).get('erase', [])
    drawn = spec.get('profile')  # a body drawn by hand in meters (a tank): no traced side view
    if drawn:
        side = wheels = scale = None
        s = np.arange(0, length + 0.0025, 0.005)
        top = np.interp(s, *zip(*drawn['top']))
        bottom = np.interp(s, *zip(*drawn['bottom']))
    else:
        side = Side(views['side'], spec, length)
        wheels = wheels_of(side, spec)
        s, top, bottom = lines_along(side, wheels)
        scale = side.scale

    out = {'id': spec['id'], 'name': spec.get('name', spec['id']), 'length': length}
    sections = {}
    centers = {}
    for name in ('front', 'rear'):
        if views[name]:
            cfg = spec.get(name, {})
            view_scale = scale * cfg.get('scale', 1.0)
            sections[name], centers[name] = section_of(views[name], cfg.get('drop', []), view_scale, name == 'rear')
    half_max = max(sections['front']['w']) if 'front' in sections else spec['width'] / 2
    # Many sheets draw the front and the rear view wider than the side view: a given width sets each view's own
    # scale across the car (the heights keep the side view's scale).
    across = {name: 1.0 for name in sections}
    if 'width' in spec:
        for name, sec in sections.items():
            fix = (spec.get(name, {}).get('width', spec['width']) / 2) / max(sec['w'])
            if abs(fix - 1) > 0.02:
                across[name] = fix
                sec['w'] = [round(w * fix, 4) for w in sec['w']]
        half_max = spec['width'] / 2
    top_to_m = None
    if views['top']:
        ps, ph, top_to_m = plan_of(views['top'], spec, length)
        half = np.interp(s, ps, ph)
        top_raw_half = float(half.max())
        # A dropped mirror leaves a dip in the plan: close the dips shorter than about 0.4 m.
        step = float(s[1] - s[0])
        half = smooth(fill_notches(half, spec.get('top', {}).get('fill', 0.4) / step), 0.03 / step)
        half *= half_max / half.max()
    elif 'plan' in spec:  # given by hand: [place along the car, part of the half width]
        ps, pw = zip(*spec['plan'])
        half = smooth(np.interp(s, ps, pw), 0.04 / float(s[1] - s[0])) * half_max
    else:
        half = default_plan(s, length, half_max, spec.get('corners', [[0.35, 0.72], [0.25, 0.82]]))

    out['height'] = round(float(top.max()), 3)
    out['width'] = round(float(half_max * 2), 3)
    out['lines'] = {'s': s.round(4).tolist(), 'top': top.round(4).tolist(), 'bottom': bottom.round(4).tolist(), 'half': half.round(4).tolist()}
    out['sections'] = sections
    if drawn:
        out['wheels'] = spec['wheels']
        out['arches'] = {}
    else:
        out['wheels'] = {end: {'s': round(side.s(cx), 4), 'r': round(r * scale, 4)} for end, (cx, cy, r) in wheels.items()}
        out['arches'] = arches_of(side, wheels)

    def to_m(view_name, pts):
        if view_name == 'side':
            return side.to_m(pts)
        if view_name == 'top':
            k = (spec['width'] / 2) / top_raw_half if 'width' in spec else 1.0
            return [[a, b * k] for a, b in top_to_m(pts)]
        view = views[view_name]
        k = scale * spec.get(view_name, {}).get('scale', 1.0)
        fix = across.get(view_name, 1.0)
        ground = ground_of(view)
        sign = 1 if view_name == 'front' else -1
        return [[sign * (x - centers[view_name]) * k * fix, (ground - y) * k] for x, y in pts]

    def shape_of(p):
        view = views[p['view']]
        parts = {q['id']: q for q in view['parts']} if view else {}
        shapes = []
        for i in p.get('parts', []):
            shapes.append(Polygon(to_m(p['view'], parts[i]['points'])).buffer(0))
        for pts in p.get('polygons', []):  # given by hand, already in meters
            shapes.append(Polygon(pts).buffer(0))
        for pts in p.get('pixels', []):  # given by hand, in the pixels of the traced view
            shapes.append(Polygon(to_m(p['view'], pts)).buffer(0))
        geom = unary_union(shapes) if shapes else Polygon()
        if p.get('join'):  # close the thin lines between the parts
            geom = geom.buffer(p['join'], join_style=1).buffer(-p['join'], join_style=1)
        if p.get('grow'):
            geom = geom.buffer(p['grow'], join_style=1)
        if p.get('fill'):  # without its holes
            geom = unary_union([Polygon(g.exterior) for g in (geom.geoms if isinstance(geom, MultiPolygon) else [geom])])
        if p.get('hull'):  # the smallest outline with no dents (the window opening of a side, drawn as several panes)
            geom = geom.convex_hull
        tolerance = p.get('simplify', 0.007)
        # Traced parts are made clean (see tidy); shapes given by hand are left as drawn.
        if p.get('as') == 'bar':
            geom = capsule(geom, p.get('thick'))
        elif p.get('parts') and p.get('tidy', 1) and not geom.is_empty:
            geom = tidy(geom, p.get('tidy', 1))
        if p.get('seam'):  # only the border, as a thin line (the border is made simple first: a thin ring cannot be)
            if p.get('parts') and p.get('tidy', 1):
                # A traced door has a notch where the mirror or a hinge is drawn over its border: the line would curl there.
                close = p.get('close', 0.05)
                geom = geom.buffer(close, join_style=1).buffer(-close, join_style=1)
            geom = geom.simplify(max(tolerance, 0.012) if p.get('parts') and p.get('tidy', 1) else tolerance)
            # The corners of the border are rounded before the line is drawn along it.
            geom = unary_union([Polygon(chaikin(list(g.exterior.coords)[:-1])).buffer(0) for g in (geom.geoms if isinstance(geom, MultiPolygon) else [geom]) if not g.is_empty])
            geom = unary_union([g.exterior.buffer(p['seam'] / 2, join_style=1, resolution=2) for g in (geom.geoms if isinstance(geom, MultiPolygon) else [geom]) if not g.is_empty])
            tolerance = min(tolerance, p['seam'] / 8)
        if p.get('mirror'):  # a part drawn on one side of a front or rear view, on both sides
            from shapely.affinity import scale as flip
            geom = unary_union([geom, flip(geom, yfact=-1, origin=(0, 0)) if p['view'] == 'top' else flip(geom, xfact=-1, origin=(0, 0))])
        geom = geom.simplify(tolerance).buffer(0)
        item = {k: v for k, v in p.items() if k not in ('parts', 'polygons', 'pixels', 'join', 'grow', 'seam', 'simplify', 'mirror', 'fill', 'and', 'as', 'thick', 'tidy', 'close', 'hull')}
        item['polys'] = polygons_of(geom)
        if 'and' in p:  # a solid piece that is the common part of two views' shapes (a turret: its side and its plan)
            item['and'] = shape_of(p['and'])
        return item

    patches = [shape_of(p) for p in spec.get('patches', [])]
    out['patches'] = patches
    # Solid pieces: a shape of a view, pushed through a given depth (a bumper, a fender, a wing).
    out['solids'] = [shape_of(p) for p in spec.get('solids', [])]

    # Places read from parts: "side:8" is the box of part 8 of the side view, in meters.
    places = {}
    for name, ref in spec.get('places', {}).items():
        if isinstance(ref, dict) and 'px' in ref:  # a box given by hand, in the pixels of the traced view
            x0, y0, x1, y1 = ref['px']
            a = np.array(to_m(ref['view'], [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]))
            places[name] = {'view': ref['view'], 'min': a.min(0).round(4).tolist(), 'max': a.max(0).round(4).tolist(), 'points': a.round(4).tolist()}
            continue
        if isinstance(ref, dict):  # given by hand, in meters
            (a0, b0), (a1, b1) = ref['min'], ref['max']
            places[name] = {'view': ref['view'], 'min': [a0, b0], 'max': [a1, b1], 'points': [[a0, b0], [a1, b0], [a1, b1], [a0, b1]]}
            if 'x' in ref:
                places[name]['x'] = ref['x']
            continue
        view_name, i = ref.split(':')
        pts = to_m(view_name, {q['id']: q for q in views[view_name]['parts']}[int(i)]['points'])
        a = np.array(pts)
        places[name] = {'view': view_name, 'min': a.min(0).round(4).tolist(), 'max': a.max(0).round(4).tolist(), 'points': [[round(x, 4), round(y, 4)] for x, y in pts]}
    out['places'] = places
    out['build'] = spec.get('build', {})
    Path(out_path).parent.mkdir(parents=True, exist_ok=True)
    Path(out_path).write_text(json.dumps(out))
    print(f"{spec['id']}: {out['length']} x {out['width']} x {out['height']} m, wheels {out['wheels']}, {len(patches)} patches")


if __name__ == '__main__':
    main()
