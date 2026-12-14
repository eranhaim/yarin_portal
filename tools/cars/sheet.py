"""Finds the views drawn on a blueprint sheet: python sheet.py <image> <preview.png>

Prints the box of each drawing on the sheet (in the image's pixels) and writes a small picture with the boxes and
their numbers, to tell by eye which one is the side, the front, the rear and the top view. The boxes are a start for
trace.py: end each box on the view's ground line.
"""
import sys

import cv2
import numpy as np
from PIL import Image


def main():
    src, out = sys.argv[1:3]
    im = np.array(Image.open(src).convert('RGB'))
    gray = cv2.cvtColor(im, cv2.COLOR_RGB2GRAY)
    dark = (gray < 150).astype(np.uint8)
    h, w = dark.shape
    k = max(5, int(min(h, w) * 0.012)) | 1
    blob = cv2.dilate(dark, np.ones((k, k), np.uint8))
    n, _, stats, _ = cv2.connectedComponentsWithStats(blob, 8)
    boxes = []
    for i in range(1, n):
        x, y, bw, bh, area = stats[i]
        if bw > w * 0.12 and bh > h * 0.04:
            boxes.append((int(x), int(y), int(x + bw), int(y + bh)))
    boxes.sort(key=lambda b: (b[1] // max(1, h // 8), b[0]))
    scale = min(1.0, 1100 / max(h, w))
    view = cv2.resize(im, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    print(f'{w}x{h}')
    for i, (x0, y0, x1, y1) in enumerate(boxes):
        print(f'  {i}: {x0},{y0},{x1},{y1}')
        a, b = (int(x0 * scale), int(y0 * scale)), (int(x1 * scale), int(y1 * scale))
        cv2.rectangle(view, a, b, (220, 40, 40), 2)
        cv2.putText(view, str(i), (a[0] + 6, a[1] + 26), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (220, 40, 40), 2)
    Image.fromarray(view).save(out)


if __name__ == '__main__':
    main()
