import skyUrl from '../../assets/city/sky.hdr?url'
import type { Host, Look } from '../../lib/types'
import { MODELS_VERSION, personFor, personUrl } from '../person/people'
import { CARS, TRAFFIC_CARS } from './cars'
import * as textures from './textures'

// The big files of the 3D street. This module is light (no three.js), so a page can start the downloads while the
// street's code still loads, or before the customer even opens the street.

export const SKY_URL = skyUrl
/** The model file of the player's car at a step of the plan (cars.ts). */
export const carUrl = (tier: number) => `/car/${CARS[Math.min(Math.max(tier, 0), CARS.length - 1)]!.file}.glb?v=${MODELS_VERSION}`
/** The light copies of the cars that drive and park in the street. */
export const TRAFFIC_CAR_URLS = TRAFFIC_CARS.map((file) => `/car/${file}-lod.glb?v=${MODELS_VERSION}`)

/** The two people of the street: the host who waits at the current mission, and the player by the car. */
export function streetPeople(playerLook: Look, hosts: Host[], playerAt: number): [string, string] {
  const player = personUrl(personFor(playerLook).id)
  const host = hosts[playerAt % Math.max(1, hosts.length)]
  return [host ? personUrl(personFor(host.look).id) : player, player]
}

const started = new Set<string>()

/** Downloads files into the browser cache at low priority, so the page's own requests go first. The 3D loaders find
 * them there later (the files are cached for a long time, see client/Caddyfile). */
function warm(urls: string[]) {
  for (const url of urls) {
    if (started.has(url)) continue
    started.add(url)
    fetch(url, { priority: 'low' })
      .then((r) => r.arrayBuffer())
      .catch(() => started.delete(url))
  }
}

/** Starts loading the street: its code, the sky, the cars and the road pictures, and the people and the player's car
 * when they are known. */
export function warmStreet(people: string[] = [], car: string | null = null) {
  void import('./CityScene').catch(() => undefined)
  warm([SKY_URL, ...TRAFFIC_CAR_URLS, ...(car ? [car] : []), ...people, ...Object.values(textures)])
}
