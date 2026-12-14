// The player's car grows with the plan: a small hatchback at the start, then better ones, the concept car near the end,
// and a tank for the customer who finished it all. Every car is a model file in public/car (built with tools/cars from
// blueprints of real cars; the concept car is car.glb, see public/car/LICENSE.md). This module is light (no three.js):
// the map's label uses it too.

export const CARS = [
  { file: 'hatch', name: 'האצ׳בק', from: 0 },
  { file: 'pickup', name: 'טנדר', from: 0.1 },
  { file: 'sedan', name: 'סדאן מנהלים', from: 0.2 },
  { file: 'jeep', name: 'ג׳יפ שטח', from: 0.3 },
  { file: 'muscle', name: 'מכונית שרירים', from: 0.42 },
  { file: 'sport', name: 'מכונית ספורט', from: 0.54 },
  { file: 'supercar', name: 'סופרקאר', from: 0.66 },
  { file: 'hyper', name: 'הייפרקאר', from: 0.78 },
  { file: 'car', name: 'מכונית החלומות', from: 0.9 },
  { file: 'tank', name: 'טנק', from: 1 },
] as const

/** The cars of the street's traffic: the light copies (<file>-lod.glb) of everyday cars. */
export const TRAFFIC_CARS = ['hatch', 'sedan', 'pickup', 'jeep', 'muscle'] as const

/** The car of a customer who finished `done` of `total` missions. */
export function carTier(done: number, total: number): number {
  // While developing: ?car=2 shows that car.
  if (import.meta.env.DEV) {
    const forced = Number(new URLSearchParams(window.location.search).get('car') ?? NaN)
    if (Number.isInteger(forced) && forced >= 0 && forced < CARS.length) return forced
  }
  const part = total > 0 ? done / total : 0
  let tier = 0
  CARS.forEach((c, i) => {
    if (part >= c.from) tier = i
  })
  return tier
}

/** Missions left to the next car, or null at the last car. */
export function missionsToNextCar(done: number, total: number): number | null {
  const next = CARS[carTier(done, total) + 1]
  if (!next || total <= 0) return null
  return Math.max(1, Math.ceil(next.from * total) - done)
}
