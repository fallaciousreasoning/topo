#!/usr/bin/env python3
"""
LINZ Marine Charts Tile Downloader

Downloads the LINZ `charts` basemap (scanned paper nautical charts) as XYZ
WebMercatorQuad .webp tiles for New Zealand waters, ready for
scripts/bundle-tiles.ts. Modelled on the topo raster downloader
(~/Downloads/nz-lds-exports/download_linz_tiles.py), but the charts need an
*adaptive* pyramid rather than a fixed polygon + max zoom:

  - Charts are mostly sea, so the topo downloader's land-only NZ polygon is no
    use - instead every tile in a NZ-waters bbox is considered at low zoom.
  - How deep the detail goes varies hugely by place: open ocean runs out by
    ~z9, most coast by z14-16, and port/harbour plans carry new detail down
    to z17+. Past the end of every chart covering a spot LINZ serves a blank,
    solid-white tile.

So the pyramid is walked top-down, and a tile's children are only fetched if
the tile itself was kept. A tile is dropped (and nothing under it fetched) if:

  - it's blank (a single uniform colour) - checked against 49 blank tiles
    around ten ports at z13-16, none had non-blank children; or
  - (above --full-zoom) it adds no detail over its parent - the mean
    difference from the parent's upscaled quadrant is under --min-detail.
    That's what happens where LINZ is just upsampling a chart past its
    native scale.

Dropped tiles aren't lost offline: the app's raster fallback
(src/caches/rasterFallback.ts) crops and upscales the nearest ancestor for any
tile missing from the cache, which is what a "no new detail" tile is anyway.

Resumable: saved tiles are reused from disk, and dropped tiles are recorded
in <output>/pruned.txt so a rerun doesn't refetch them.

Requirements:
    pip install aiohttp Pillow tqdm

Output layout:
    <output>/<z>/<x>/<y>.webp

Usage:
    python3 scripts/download_marine_charts.py [--output out/marine-tiles] [--max-zoom 17]
    npx tsx scripts/bundle-tiles.ts out/marine-tiles out/marine-nz.tilebundle
"""

import argparse
import asyncio
import io
import logging
import math
import re
from pathlib import Path

import aiohttp
from PIL import Image, ImageChops, ImageStat
from tqdm import tqdm

CONFIG_TS = Path(__file__).resolve().parent.parent / "src" / "layers" / "config.ts"
URL = "https://basemaps.linz.govt.nz/v1/tiles/charts/WebMercatorQuad/{z}/{x}/{y}.webp?api={key}"

# NZ mainland + Stewart Island and the surrounding charted waters (lon/lat).
# Wider than the app's 'nz' region (src/tilebundle/regions.ts) since charts
# extend offshore. Chathams/outlying islands are left out (antimeridian).
BBOX = (165.0, -48.0, 179.0, -33.5)

CONCURRENCY = 32
MAX_RETRIES = 3
REQUEST_TIMEOUT = 30

log = logging.getLogger("marine_dl")


def linz_key() -> str:
    m = re.search(r"LINZ_BASEMAPS_KEY\s*=\s*'([^']+)'", CONFIG_TS.read_text())
    if not m:
        raise SystemExit(f"Couldn't find LINZ_BASEMAPS_KEY in {CONFIG_TS}")
    return m.group(1)


def lon_to_x(lon: float, z: int) -> int:
    return int((lon + 180.0) / 360.0 * (1 << z))


def lat_to_y(lat: float, z: int) -> int:
    r = math.radians(lat)
    return int((1.0 - math.log(math.tan(r) + 1.0 / math.cos(r)) / math.pi) / 2.0 * (1 << z))


def bbox_tiles(z: int):
    west, south, east, north = BBOX
    for x in range(lon_to_x(west, z), lon_to_x(east, z) + 1):
        for y in range(lat_to_y(north, z), lat_to_y(south, z) + 1):
            yield x, y


def is_blank(img: Image.Image) -> bool:
    return all(lo == hi for lo, hi in img.getextrema())


def detail_over_parent(img: Image.Image, parent: Image.Image, x: int, y: int) -> float:
    """Mean abs difference between a tile and its parent's matching quadrant, upscaled."""
    w, h = parent.size
    qx, qy = (x & 1) * w // 2, (y & 1) * h // 2
    quadrant = parent.crop((qx, qy, qx + w // 2, qy + h // 2)).resize(img.size, Image.BILINEAR)
    return sum(ImageStat.Stat(ImageChops.difference(img, quadrant)).mean) / 3


class Downloader:
    def __init__(self, out: Path, key: str, full_zoom: int, min_detail: float):
        self.out = out
        self.key = key
        self.full_zoom = full_zoom
        self.min_detail = min_detail
        self.pruned_file = out / "pruned.txt"
        self.pruned = set(self.pruned_file.read_text().split()) if self.pruned_file.exists() else set()
        self.pruned_fh = self.pruned_file.open("a")
        self.stats = dict(fetched=0, resumed=0, blank=0, no_detail=0, failed=0)

    def path(self, z, x, y) -> Path:
        return self.out / str(z) / str(x) / f"{y}.webp"

    def prune(self, key: str, reason: str):
        self.pruned.add(key)
        self.pruned_fh.write(key + "\n")
        self.stats[reason] += 1

    async def fetch(self, session, z, x, y) -> bytes | None:
        url = URL.format(z=z, x=x, y=y, key=self.key)
        for attempt in range(MAX_RETRIES):
            try:
                async with session.get(url, timeout=aiohttp.ClientTimeout(total=REQUEST_TIMEOUT)) as resp:
                    if resp.status in (204, 404):
                        return b""
                    resp.raise_for_status()
                    return await resp.read()
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                if attempt < MAX_RETRIES - 1:
                    await asyncio.sleep(2 ** attempt)
                else:
                    log.warning("Failed %d/%d/%d: %s", z, x, y, exc)
        return None

    async def process(self, session, z, x, y) -> bool:
        """Returns True if the tile was kept (so its children should be visited)."""
        key = f"{z}/{x}/{y}"
        path = self.path(z, x, y)
        if path.exists():
            self.stats["resumed"] += 1
            return True
        if key in self.pruned:
            return False

        data = await self.fetch(session, z, x, y)
        if data is None:
            self.stats["failed"] += 1  # not recorded as pruned, so a rerun retries it
            return False
        if not data:
            self.prune(key, "blank")
            return False

        img = Image.open(io.BytesIO(data)).convert("RGB")
        if is_blank(img):
            self.prune(key, "blank")
            return False
        if z > self.full_zoom:
            parent = Image.open(self.path(z - 1, x >> 1, y >> 1)).convert("RGB")
            if detail_over_parent(img, parent, x, y) < self.min_detail:
                self.prune(key, "no_detail")
                return False

        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        self.stats["fetched"] += 1
        return True

    async def run_zoom(self, session, z, tiles) -> list:
        kept = []
        queue: asyncio.Queue = asyncio.Queue()
        for t in tiles:
            queue.put_nowait(t)
        bar = tqdm(total=len(tiles), desc=f"z{z}", unit="tile", dynamic_ncols=True)

        async def worker():
            while True:
                try:
                    x, y = queue.get_nowait()
                except asyncio.QueueEmpty:
                    return
                if await self.process(session, z, x, y):
                    kept.append((x, y))
                bar.update(1)

        await asyncio.gather(*(worker() for _ in range(CONCURRENCY)))
        bar.close()
        self.pruned_fh.flush()
        return kept

    async def run(self, max_zoom: int):
        connector = aiohttp.TCPConnector(limit=CONCURRENCY, limit_per_host=CONCURRENCY)
        async with aiohttp.ClientSession(connector=connector) as session:
            kept: list = []
            for z in range(max_zoom + 1):
                if z == 0:
                    tiles = list(bbox_tiles(0))
                else:
                    # Children of kept tiles, clipped to the bbox
                    west, south, east, north = BBOX
                    x0, x1 = lon_to_x(west, z), lon_to_x(east, z)
                    y0, y1 = lat_to_y(north, z), lat_to_y(south, z)
                    tiles = [(cx, cy) for x, y in kept
                             for cx in (2 * x, 2 * x + 1) for cy in (2 * y, 2 * y + 1)
                             if x0 <= cx <= x1 and y0 <= cy <= y1]
                kept = await self.run_zoom(session, z, tiles)
                log.info("z%d: %d candidates, %d kept  %s", z, len(tiles), len(kept), self.stats)
                if not kept:
                    break


def main():
    ap = argparse.ArgumentParser(description="Download LINZ marine chart tiles for NZ waters")
    ap.add_argument("--output", type=Path, default=Path("out/marine-tiles"))
    ap.add_argument("--max-zoom", type=int, default=17)
    ap.add_argument("--full-zoom", type=int, default=10,
                    help="Keep every non-blank tile up to this zoom, without the detail check (default 10)")
    ap.add_argument("--min-detail", type=float, default=1.0,
                    help="Drop tiles whose mean difference from the upscaled parent is below this (0-255, default 1.0)")
    args = ap.parse_args()

    logging.basicConfig(level=logging.INFO, format="%(asctime)s  %(message)s", datefmt="%H:%M:%S")
    args.output.mkdir(parents=True, exist_ok=True)
    dl = Downloader(args.output, linz_key(), args.full_zoom, args.min_detail)
    try:
        asyncio.run(dl.run(args.max_zoom))
    except KeyboardInterrupt:
        log.info("Interrupted - run again to resume.")
        return
    log.info("Done: %s", dl.stats)


if __name__ == "__main__":
    main()
