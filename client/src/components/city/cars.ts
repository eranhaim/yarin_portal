// The player's car grows with the plan (8 Dec): an old Toyota at the start, then better cars, and the concept car
// (car.glb) for the last part of the plan. This module is light (no three.js): the map's label uses it too.

export const CARS = [
  { name: 'טויוטה ישנה', from: 0 },
  { name: 'האצ׳בק', from: 0.25 },
  { name: 'סדאן חדשה', from: 0.5 },
  { name: 'מכונית החלומות', from: 0.75 },
] as const

/** The concept car: the only one that loads a model file. */
export const DREAM_CAR = CARS.length - 1

/** The car of a customer who finished `done` of `total` missions. */
export function carTier(done: number, total: number): number {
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
