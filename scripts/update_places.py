#!/bin/python3

"""
Fetches the official NZGB Gazetteer (LINZ Data Service layer 51681, "NZ
Place Names (NZGB)") and writes it out as public/data/places.json, in the
same {name, type, lat, lon} shape osm_features.load_fallback_points and the
other update_*.py scripts already expect, plus LINZ's name_id as `id` and
feat_id as `featId`.

Longer gazetteer text (status, district, description, name origin) goes to
data/seo/places-text.json.gz instead, read only by scripts/build-seo.ts for
the server-rendered /place pages - kept out of places.json so that file (which
ships in public/data) stays small.

Supersedes the old approach (curl'ing a static snapshot from a third-party
GitHub mirror, fallaciousreasoning/nz-place-search) with a live pull straight
from the source LINZ itself mirrors that data from.

LINZ's own feat_type taxonomy is lowercased and used directly (matching what
this app's other scripts already expect: 'valley', 'bay', 'scenic reserve',
...), except two deliberate remappings where LINZ splits a single category
this app treats as one into two very unevenly sized official types:

  hill -> peak    LINZ's literal "Peak" type has only 5 entries nationwide;
                  "Hill" (9k+ entries) is what this app's peaks overlay has
                  always actually meant by "peak".
  pass -> saddle  Same story: LINZ's literal "Saddle" type has only 5
                  entries; "Pass" (~800) is the real saddle/col dataset.

'pass' remains available as its own distinct type too (used only by OSM
mountain_pass=yes features in update_landforms.py) - this remapping only
affects how *gazetteer* entries land, not that OSM-sourced type.
"""

import gzip
import json
import re

from linz_features import fetch_wfs

CACHE_DIR = '.cache/places'
LAYER_ID = 51681
TEXT_PATH = './data/seo/places-text.json.gz'

TYPE_OVERRIDES = {
    'hill': 'peak',
    'pass': 'saddle',
}


def to_record(feature):
    properties = feature['properties']
    name = properties.get('name')
    feat_type = properties.get('feat_type')
    lat = properties.get('crd_latitude')
    lon = properties.get('crd_longitude')
    if not name or not feat_type or lat is None or lon is None:
        return None

    output_type = feat_type.lower()
    output_type = TYPE_OVERRIDES.get(output_type, output_type)

    # LINZ's ids: name_id is this name record, feat_id the feature it names.
    # A rename makes a new name record on the same feature (Lake Morton ->
    # Lake Moreton), so the /place/:id page URLs (api/place.ts) are keyed on
    # featId - scripts/build-seo.ts groups a feature's names back together.
    return {
        'name': name, 'lat': lat, 'lon': lon, 'type': output_type,
        'id': properties.get('name_id'), 'featId': properties.get('feat_id'),
    }


def strip_boilerplate(description):
    """Drops the trailing map-sheet list ("Feature shown on: NZMS260 ...")
    most gazetteer descriptions end with - meaningless to a reader."""
    if not description:
        return None
    return re.sub(r'\s*Feature shown on:.*$', '', description, flags=re.S).strip() or None


def to_text(feature):
    """Longer gazetteer text for the server-rendered SEO pages only - kept out
    of places.json (which ships in public/data and feeds every other
    update_*.py script) so that file stays small."""
    properties = feature['properties']
    text = {
        'status': properties.get('status'),
        'district': properties.get('territorial_authority') or properties.get('land_district'),
        'description': strip_boilerplate(properties.get('info_description')),
        'origin': properties.get('info_origin'),
    }
    return {k: v for k, v in text.items() if v}


def download_places():
    print('Fetching NZ Place Names (NZGB) from LINZ Data Service...')
    data = fetch_wfs(LAYER_ID, CACHE_DIR)
    features = data['features']
    print(f'  {len(features)} gazetteer entries returned')

    places = [r for r in (to_record(f) for f in features) if r]
    print(f'  {len(places)} usable records (missing name/type/coordinates dropped)')

    out_path = './public/data/places.json'
    with open(out_path, 'w') as f:
        json.dump(places, f)

    print(f'Wrote {len(places)} places to {out_path}')

    texts = {}
    for feature in features:
        name_id = feature['properties'].get('name_id')
        text = to_text(feature)
        if name_id is not None and text:
            texts[str(name_id)] = text

    # mtime=0 so re-running with unchanged data produces an identical file.
    with open(TEXT_PATH, 'wb') as raw, gzip.GzipFile(fileobj=raw, mode='wb', mtime=0) as f:
        f.write(json.dumps(texts, ensure_ascii=False).encode())

    print(f'Wrote gazetteer text for {len(texts)} places to {TEXT_PATH}')


if __name__ == '__main__':
    download_places()
