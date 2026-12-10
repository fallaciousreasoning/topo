import { cachedJson } from "./json"

export interface HutGalleryImage {
    url: string;
    caption?: string;
}

export interface Hut {
    assetId?: number;
    name: string;
    status?: string;
    region?: string;
    lat: number;
    lon: number;
    bookable?: boolean;
    facilities?: string[];
    numberOfBunks?: number;
    hutCategory?: string;
    proximityToRoadEnd?: string;
    introduction?: string;
    introductionThumbnail?: string;
    heroImage?: string;
    webcamUrl?: string;
    webcamUrls?: string[];
    gallery?: HutGalleryImage[];
    staticLink?: string;
    place?: string;
    type?: string;
    // Hut Bagger (hutbagger.co.nz) data
    hutbaggerUrl?: string;
    hutbaggerNotes?: string;
    hutbaggerAmenities?: string[];
    hutbaggerWaterSource?: string;
    hutbaggerPhotos?: HutGalleryImage[];
    topo50Ref?: string;
    nztmRef?: string;
    elevationM?: number;
}

export const getHuts = () => cachedJson<Hut[]>('/data/huts.json')

export const getHutByName = async (name: string): Promise<Hut | null> => {
    const huts = await getHuts()
    return huts.find(h => h.name === name) ?? null
}
