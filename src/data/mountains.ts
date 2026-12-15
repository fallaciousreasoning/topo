import { cachedJson } from "./json"

export interface MountainPitch {
    alpine?: string,
    commitment?: string,
    mtcook?: string,
    aid?: string,
    ice?: string,
    mixed?: string,
    length?: string,
    bolts?: string,
    trad: false,
    ewbank?: string,
    description?: string
}
export interface MountainRoute {
    link: string
    /** climbnz's Drupal node id - stable across renames, unlike `link`. */
    nid?: number
    name: string,
    grade?: string,
    topo_ref?: string,
    image: string,
    images: { src: string, width: number, height: number }[],
    length?: string,
    pitches: MountainPitch[],
    quality: number,
    bolts: number,
    natural_pro: boolean,
    description?: string,
    ascent?: string
}
export interface Mountain {
    name: string;
    link: string;
    /** climbnz's Drupal node id - stable across renames, unlike `link`. Keys
     * the /place/mountain/:nid pages (src/seo/urls.ts). */
    nid?: number;
    latlng?: [number, number],
    altitude: string,
    access?: string,
    description?: string,
    routes: MountainRoute[],
    places: Mountain[],
    image: string,
    images: {
        src: string,
        width: number,
        height: number
    }[]
}

const MOUNTAINS_URL = 'https://raw.githubusercontent.com/fallaciousreasoning/nz-mountains/main/mountains.json'

/** climbnz mountains by link. Rejects when they can't be loaded (e.g. offline). */
export const loadMountains = () =>
    cachedJson<{ [link: string]: Mountain }>(MOUNTAINS_URL)
        .then(mountains => {
            for (const mountain of Object.values(mountains)) parseLatLngs(mountain)
            return mountains
        })

/** climbnz mountains by link. Empty when they can't be loaded (e.g. offline); retried next call. */
export const getMountains = () =>
    loadMountains().catch(() => ({} as { [link: string]: Mountain }))

/** mountains.json has its coordinates as strings ("-43.59"); make them numbers, in place (so
 * repeat calls on the cached data are no-ops), including on each mountain's sub-areas. */
const parseLatLngs = (mountain: Mountain) => {
    if (mountain.latlng) mountain.latlng = [Number(mountain.latlng[0]), Number(mountain.latlng[1])]
    for (const place of mountain.places ?? []) parseLatLngs(place)
}
