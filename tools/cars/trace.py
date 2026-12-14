"""Reads a car blueprint (a line drawing with a side, front, rear and sometimes top view) and breaks each view into
its outline and its closed parts (windows, doors, lamps, wheels).

    python trace.py <image> <out dir> name:x0,y0,x1,y1 [name:x0,y0,x1,y1 ...] [--dark 150] [--open 7]

For each view (a box in the image's pixels, cut just above the ground line) it writes:
  <name>.json         the outline and every part: id, area, box, middle, and its border as points (pixels of the box)
  <name>-parts.png    the view with each part in its own color and its id, to choose the parts by eye

The blueprint pictures themselves are not part of this repository (they belong to their publishers); only the numbers
read from them go into the car's spec.
"""

import json
import sys
from pathlib import Path

import cv2
import numpy as np


def trace(gray: np.ndarray, dark: int, open_px: int, min_area: int, dense_px: int = 13):
    lines = (gray < dark).astype(np.uint8)
    # A pixel of padding, so the flood from the corner goes around the whole drawing.
    walls = cv2.copyMakeBorder(cv2.dilate(lines, np.ones((3, 3), np.uint8)), 1, 1, 1, 1, cv2.BORDER_CONSTANT, value=0)
    free = (1 - walls).astype(np.uint8)
    flood = free.copy()
    cv2.floodFill(flood, None, (0, 0), 2)
    # A box that ends on the ground line: the tires stay closed by it, and the air under the car (closed in by the
    # line and the two tires) is reached from the row just above the line.
    ground = None
    for y in range(lines.shape[0] - 1, max(0, lines.shape[0] - 12), -1):
        if lines[y].mean() > 0.6:
            ground = y
    if ground is not None:
        row = ground  # in the padded picture this is the row above the thickened line, less one
        for x in np.nonzero(flood[row - 1] == 1)[0]:
            if flood[row - 1, x] == 1:
                cv2.floodFill(flood, None, (int(x), row - 1), 2)
    outside = (flood == 2)[1:-1, 1:-1]
    solid = (~outside).astype(np.uint8)
    if ground is not None:
        solid[ground - 1:] = 0
    # Thin lines that stick out of the car (dimension lines, an aerial) go away.
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (open_px, open_px))
    solid = cv2.morphologyEx(solid, cv2.MORPH_OPEN, kernel)
    count, labels, stats, _ = cv2.connectedComponentsWithStats(solid, connectivity=8)
    if count < 2:
        raise SystemExit('no drawing in this box')
    biggest = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    solid = (labels == biggest).astype(np.uint8)

    inside = ((free[1:-1, 1:-1] == 1) & (solid == 1)).astype(np.uint8)
    count, labels, stats, centers = cv2.connectedComponentsWithStats(inside, connectivity=4)
    parts = []
    for i in range(1, count):
        area = int(stats[i, cv2.CC_STAT_AREA])
        if area < min_area:
            continue
        mask = (labels == i).astype(np.uint8)
        # The lines were made thicker by a pixel; give that pixel back to the part.
        mask = cv2.dilate(mask, np.ones((3, 3), np.uint8))
        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        contour = max(contours, key=cv2.contourArea)
        x, y, w, h = (int(v) for v in stats[i, :4])
        parts.append({
            'id': len(parts),
            'area': area,
            'box': [x, y, x + w, y + h],
            'middle': [round(float(centers[i][0]), 1), round(float(centers[i][1]), 1)],
            'points': simplify(contour, 0.6),
            'label': i,
        })
    # Areas drawn almost black (a mesh grille, a hatched intake) are parts too: what is left of the lines after the
    # thin ones are worn away.
    thick = cv2.morphologyEx(cv2.dilate(lines, np.ones((5, 5), np.uint8)), cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (dense_px, dense_px)))
    thick[solid == 0] = 0
    count, dense_labels, stats, centers = cv2.connectedComponentsWithStats(thick, connectivity=8)
    for i in range(1, count):
        area = int(stats[i, cv2.CC_STAT_AREA])
        if area < min_area * 6:
            continue
        mask = (dense_labels == i).astype(np.uint8)
        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
        contour = max(contours, key=cv2.contourArea)
        x, y, w, h = (int(v) for v in stats[i, :4])
        labels[(mask == 1) & (labels == 0)] = 100000 + i
        parts.append({
            'id': len(parts),
            'dense': True,
            'area': area,
            'box': [x, y, x + w, y + h],
            'middle': [round(float(centers[i][0]), 1), round(float(centers[i][1]), 1)],
            'points': simplify(contour, 0.6),
            'label': 100000 + i,
        })
    contours, _ = cv2.findContours(solid, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    outline = simplify(max(contours, key=cv2.contourArea), 0.5)
    return solid, labels, parts, outline, ground


def simplify(contour, tolerance: float):
    return [[int(p[0][0]), int(p[0][1])] for p in cv2.approxPolyDP(contour, tolerance, True)]


def picture(gray, solid, labels, parts, scale: int):
    rng = np.random.default_rng(7)
    h, w = gray.shape
    out = np.full((h, w, 3), 255, np.uint8)
    out[solid == 0] = (235, 235, 235)
    for p in parts:
        color = rng.integers(70, 235, 3).tolist()
        if not p.get('dense'):
            out[labels == p['label']] = color
    out[gray < 150] = (0, 0, 0)
    for p in parts:
        if p.get('dense'):
            out[labels == p['label']] = (40, 40, 200)
    out = cv2.resize(out, (w * scale, h * scale), interpolation=cv2.INTER_NEAREST)
    for p in parts:
        x, y = p['middle']
        # The middle of a ring (a tire) is not on the ring: write at a point that is on the part.
        ys, xs = np.nonzero(labels == p['label'])
        if not len(xs):
            continue
        k = int(np.argmin((xs - x) ** 2 + (ys - y) ** 2))
        at = (int(xs[k] * scale) - 8, int(ys[k] * scale) + 5)
        cv2.putText(out, str(p['id']), at, cv2.FONT_HERSHEY_SIMPLEX, 0.5, (255, 255, 255), 3, cv2.LINE_AA)
        cv2.putText(out, str(p['id']), at, cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 0, 200) if p.get('dense') else (0, 0, 0), 1, cv2.LINE_AA)
    return out


def main():
    args = sys.argv[1:]
    options = {'--dark': 150, '--open': 7, '--min': 40, '--scale': 1}
    for name in list(options):
        if name in args:
            i = args.index(name)
            options[name] = int(args[i + 1])
            del args[i:i + 2]
    image, out_dir, *views = args
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    from PIL import Image
    gray = np.array(Image.open(image).convert('L'))
    for view in views:
        name, box = view.split(':')
        x0, y0, x1, y1 = (int(v) for v in box.split(','))
        crop = gray[y0:y1, x0:x1]
        solid, labels, parts, outline, ground = trace(crop, options['--dark'], options['--open'], options['--min'])
        cv2.imencode('.png', picture(crop, solid, labels, parts, options['--scale']))[1].tofile(str(out / f'{name}-parts.png'))
        ys, xs = np.nonzero(solid)
        data = {
            'image': Path(image).name,
            'box': [x0, y0, x1, y1],
            'size': [x1 - x0, y1 - y0],
            'ground': ground,
            'extent': [int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1],
            'outline': outline,
            'parts': [{k: v for k, v in p.items() if k != 'label'} for p in parts],
        }
        (out / f'{name}.json').write_text(json.dumps(data))
        print(f"{name}: {len(parts)} parts, extent {data['extent']}")


if __name__ == '__main__':
    main()
