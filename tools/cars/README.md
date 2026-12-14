# Car builder

Builds the player's cars of the 3D street from blueprints of real cars, with Blender. The blueprint pictures are not
in this repository (they belong to their publishers); they are kept outside it, with a catalog of their sources. Only
the numbers read from them (the specs here) are part of the project. The cars carry no maker's name or logo.

## Steps

1. **Find a blueprint**: a clean line drawing with a side view and a front and rear view (a top view helps). Dotted or
   shaded drawings trace badly.
2. **Find its views** (`sheet.py`): prints the box of each drawing on the sheet and writes a small picture of them.
   `python sheet.py <image> <preview.png>`
3. **Trace it** (`trace.py`, Python with OpenCV): each view is cut into its outline and its closed parts (windows, doors,
   lamps, wheels). It writes a picture of the parts with their numbers, to choose them by eye.
   `python trace.py <image> <work>/<name> side:x0,y0,x1,y1 front:... rear:... [top:...]`
   (boxes in the image's pixels; when the drawing has a ground line, end each box on it).
4. **Write the spec** (`specs/<id>.json`): the real length and width, which parts are glass, lamps, door lines, trim,
   where the plates and mirrors are, the wheels, the paint.
5. **Make it** (`make.py`): measures the car (`shape.py`: the views and the spec become meters), builds it in Blender
   (`build.py`: a smooth skin over the lines, each patch cut from the skin as its own piece, the solid pieces, the
   wheels, mirrors and plates), renders test pictures, and packs it for the app (`pack.mjs`).
   `python make.py <id> --views front34,rear34 --small` to look at it, then `python make.py <id> --pack [--lod]`.
   `--lod` also makes the light copy for the street's traffic (`lod.py`).

`make.py` reads two places from the environment: `CARS_HOME` (the traced blueprints, builds and renders; default
`~/tools/yarin-cars`) and `BLENDER` (default: the Blender under `~/tools/blender`). `pack.mjs` uses the packages of
`../models` (`npm install` there once).

After a change of a model, bump `MODELS_VERSION` in `client/src/components/person/people.ts`.

## The spec

| Key | Meaning |
|---|---|
| `length`, `width`, `wheelbase` | the real car, in meters |
| `frontIs` | `left` or `right`: where the front is in the side view (`top.frontIs` for the top view) |
| `side.void` | the parts that are the gap of a wheel arch |
| `<view>.drop` | parts that are not the body (mirrors, an antenna) |
| `<view>.erase` | boxes (pixels) that are not the body: a spare wheel, a bumper, a wing that is built as a solid piece |
| `<view>.width`, `<view>.scale` | the width of what is left of a front or rear view, and its scale against the side view |
| `side.wheels`, `side.ends` | the wheels as circles `[x, y, r]` and the ends of the body (pixels), when they are not found |
| `plan` | the plan by hand when there is no top view: `[place along the car, part of the half width]` |
| `profile`, `wheels` | a body drawn by hand in meters, without a blueprint (the tank) |
| `places` | plates and mirrors: `"view:part"`, a box in pixels (`px`) or in meters (`min`, `max`; `x` for a plate on a bumper) |
| `patches` | pieces of the skin with their own material: `parts`, `pixels` (polygons in the view's pixels) or `polygons` (meters), with `join`, `grow`, `fill`, `seam`, `mirror`, and a `layer` (higher lies on top). Traced `parts` are cleaned by default so they do not follow the blueprint pixels: `tidy` sets the strength (1 by default, 0 turns it off), `"as": "bar"` (with an optional `thick` in meters) draws each piece as a straight bar with round ends (handles, trim strips), and `close` (meters, 0.05 by default) fills the notches of a traced `seam`; `hull` takes the outline with no dents (a side window opening drawn as several panes) |
| `solids` | solid pieces: a shape of a view pushed through `y` (side view), `s` (front, rear) or `z` (top); `and` cuts it with a second view's shape (a turret) |
| `build` | paint, the wheels' style, the roundness of the skin, `cuts` (a pickup's bed), `extras` (boxes, tubes, a spare wheel) |

## Files

| File | What it does |
|---|---|
| `sheet.py` | the views drawn on a blueprint sheet |
| `trace.py` | blueprint picture → outline and parts of each view (pixels) |
| `shape.py` | traced views + spec → the car's measures (meters) |
| `build.py` | measures → the model in Blender (skin, patches, solids), GLB, renders |
| `parts.py` | wheels, mirrors, plates, cuts (a pickup's bed), boxes and tubes |
| `materials.py` | the materials; their names are the ones the app looks for |
| `render.py` | the test pictures |
| `lod.py` | the light copy of a built car, in the five layers the traffic colors |
| `pack.mjs` | compresses the GLB for the app (and the light copy, with `--layers`) |
| `make.py` | runs the steps for one car |
| `specs/` | one spec per car |

## The cars

| Spec | Car | Drawn after |
|---|---|---|
| `hatch` | hatchback | Volkswagen Golf Mk3 |
| `pickup` | pickup truck | Toyota Hilux double cab |
| `sedan` | executive sedan | BMW 5 Series (G30) |
| `jeep` | off-road car | Jeep Wrangler Rubicon |
| `muscle` | muscle car | Ford Mustang GT |
| `sport` | sports car | Porsche 911 GT3 |
| `supercar` | supercar | Lamborghini Huracán |
| `hyper` | hypercar | Lamborghini Aventador |
| `tank` | tank | drawn by hand, proportions of a main battle tank |

## Names the app needs

The wheels: `WheelFrontL`, `WheelFrontR`, `WheelRearL`, `WheelRearR`. The materials: `Paint` (the app can recolor it),
`Glass`, `Headlight`, `Brakelight` (glows when braking), `License` (the app draws the plate), and the rest in
`materials.py`.
