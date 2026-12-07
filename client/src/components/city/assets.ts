import skyUrl from '../../assets/city/sky.hdr?url'
import type { Host, Look } from '../../lib/types'
import { MODELS_VERSION, personFor, personUrl } from '../person/people'
import * as textures from './textures'

// The big files of the 3D street. This module is light (no three.js), so a page can start the downloads while the
// street's code still loads, or before the customer even opens the street.

export const SKY_URL = skyUrl
export const CAR_URL = `/car/car.glb?v=${MODELS_VERSION}`
export const TRAFFIC_CAR_URL = `/car/car-lod.glb?v=${MODELS_VERSION}`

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

/** Starts loading the street: its code, the sky, the cars and the road pictures, and the people when they are known. */
export function warmStreet(people: string[] = []) {
  void import('./CityScene').catch(() => undefined)
  warm([SKY_URL, CAR_URL, TRAFFIC_CAR_URL, ...people, ...Object.values(textures)])
}
