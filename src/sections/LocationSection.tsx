import React, { useEffect, useState } from "react";
import { pageAliases, useParams, useRouteUpdater } from "../routing/router";
import { locationPage, pointPage } from "../routing/routes";
import { useMap } from "../map/Map";
import { terrainAt } from "../layers/terrainAt";
import { closestPlace, terrainPosition } from "../search/nearest";
import { findContainingRegion } from "../search/regions";
import { getPlaces, findPlace, findPlaceByExactName } from "../search/places";
import { hasRealShape } from "../search/place";
import db from "../caches/indexeddb";
import { Point } from "../tracks/point";
import round from "../utils/round";
import StatusBarButton from "../components/StatusBarButton";
import LocationStats from "../components/LocationStats";
import { shareLocation, copyText } from "../utils/share";
import Section, { Chevron } from "./Section";
import { useSheet } from "./SectionContainer";
import { usePromise } from "../hooks/usePromise";
import { getMountains, Mountain, MountainPitch } from "../data/mountains";
import { getHutByName, getHuts, Hut } from "../data/huts";
import { getHuntingBlockByName, HuntingBlock } from "../layers/hunting";
import TopoText from "../components/TopoText";
import { repeatString } from "../utils/array";
import ImageGallery from "../components/ImageGallery";
import { useShareItem } from "../components/ShareItemButton";
import { setSelectedShape } from "../utils/selectedShapeSignal";
import DescriptionText from "../components/DescriptionText";
import { imageSrc } from "../utils/images";
import { findPlaceUrl } from "../seo/placeLink";
import { DEFAULT_ITEM_COLOR, pointName } from "../tracks/itemDisplay";
import { getDistance } from "../utils/distance";
import { withTimeout } from "../utils/timeout";

/** How close (km) a saved point must be to a peak/hut to count as that place, whatever its name. */
const SAVED_POINT_PLACE_KM = 0.02;

/** How long to wait for the saved-point and place lookups before showing what we have. */
const LOOKUP_TIMEOUT_MS = 5000;

const joinBits = (bits: (string | number | boolean | null | undefined)[]) => bits
    .filter(b => b)
    .join(' ');

function Pitches({ pitches }: { pitches: MountainPitch[] }) {
  const isOnly = pitches.length === 1;
  const className = !isOnly ? 'list-decimal ml-8' : '';
  return <ol className={className}>
    {pitches.map((p, i) => <li key={i}>
      {!isOnly && joinBits([
        p.ewbank,
        p.alpine ?? p.mtcook,
        p.commitment,
        p.aid,
        p.ice,
        p.mixed,
        p.length && `(${p.length})`,
        p.bolts && `${p.bolts} bolts`,
        ' '
      ])}<TopoText text={p.description} />
    </li>)}
  </ol>;
}

function LocationInfo({ lat, lng, name }: { lat: number; lng: number; name?: string }) {
  const updateRoute = useRouteUpdater();
  const page = useParams().page;
  const sheet = useSheet();
  const { map } = useMap();
  const [elevation, setElevation] = useState<number | null>(null);
  const [slopeAngle, setSlopeAngle] = useState<number | null>(null);
  const [place, setPlace] = useState<any | null>(null);
  const [existingPoint, setExistingPoint] = useState<Point | null>(null);
  const [hut, setHut] = useState<Hut | null>(null);
  const [huntingBlock, setHuntingBlock] = useState<HuntingBlock | null>(null);
  const [huntingHuts, setHuntingHuts] = useState<Hut[] | undefined>(undefined);
  const { result: mountains = {} } = usePromise(getMountains, []);
  const { result: region } = usePromise(() => findContainingRegion(lat, lng), [lat, lng]);

  // Fetch location info
  useEffect(() => {
    if (!map) return;

    const zoom = map.getZoom();
    // A slower lookup for an earlier tap mustn't overwrite this one.
    let cancelled = false;
    // Don't leave the previous location's details up while this one loads -
    // show the tapped name straight away.
    setPlace(name ? { name } : null);
    setExistingPoint(null);
    setElevation(null);
    setSlopeAngle(null);

    // Each lookup is time-limited: IndexedDB can hang outright (rather than
    // fail) while another instance of the app - typically a frozen background
    // PWA - blocks it from opening, and a place-data fetch can stall. Either
    // used to leave this panel stuck on a bare "Location" heading.
    Promise.all([
      // Check for saved point
      withTimeout(db.findPointByCoordinates(lng, lat), LOOKUP_TIMEOUT_MS, null),
      // Find underlying place (mountain, hut, etc.) excluding saved points
      withTimeout(getPlaces().then(places => closestPlace(lat, lng, places, 0.1)), LOOKUP_TIMEOUT_MS, null),
    ])
      .then(([point, underlyingPlace]) => {
        if (cancelled) return;
        // closestPlace is a blind nearest-neighbour lookup within 100m, with no
        // idea whether it's actually the feature that was clicked - a lake's
        // centroid, for instance, can easily be nearer to an unrelated place
        // (a reserve, a differently-spelled duplicate, ...) than to the lake's
        // own gazetteer entry. Only trust it when we don't already have a name
        // from the click itself, or when it's clearly the same feature
        // (exact match, or a prefix match to allow for mountains.tsx appending
        // "(1234m)" to the name). The prefix match is only for peaks - a pin
        // named "Lake X (700m)" inside Lake X keeps its own name.
        const isSamePlace = !!underlyingPlace && !!name &&
          (underlyingPlace.name === name ||
            (!hasRealShape(underlyingPlace) && name.startsWith(underlyingPlace.name)));
        // A saved point sitting right on a peak/hut (it was saved from that
        // place's view, so it has the same coordinates) is that place, however
        // the user has since renamed it ("Aspiring trip", ...) - keep showing
        // the place's own info (routes, hut details) alongside their notes.
        const isSavedOnPlace = !!point && !!underlyingPlace && !hasRealShape(underlyingPlace) &&
          getDistance(lat, lng, underlyingPlace.lat, underlyingPlace.lon) < SAVED_POINT_PLACE_KM;
        const resolvedPlace = !name || isSamePlace || isSavedOnPlace ? underlyingPlace : undefined;

        const placeData = resolvedPlace ?? (name ? { name } : null);
        setPlace(placeData);
        setExistingPoint(point ?? null);

        // Elevation/slope can take a while (DEM tile fetches, retried at lower
        // zooms) - show the place without waiting for them.
        const position = terrainPosition(resolvedPlace, lat, lng);
        terrainAt(position.lat, position.lon, zoom).then(({ elevation, slope }) => {
          if (cancelled) return;
          setElevation(elevation);
          setSlopeAngle(slope);
        });

        // Outline the actual shape (see SelectedShapeHighlight) instead of
        // just a pin, whenever the resolved place has real polygon/line
        // geometry. Doing this here (rather than only where navigation is
        // triggered - SearchSection, LongPressLookup) is what makes it work
        // on a fresh page load/refresh too, since this effect re-resolves
        // the place from scratch on mount regardless of how the location
        // page was reached.
        //
        // Only when the link actually names that shape, though - a pin that
        // merely falls inside a polygon (a saved point, an unnamed link, a
        // saved point named "Lake X (700m)" that prefix-matches "Lake X", ...)
        // should stay a pin rather than being swapped for the polygon.
        if (point || !name) {
          setSelectedShape(lat, lng, null);
        } else if (placeData && hasRealShape(placeData) && placeData.name === name) {
          setSelectedShape(lat, lng, placeData.geometry);
        } else {
          // closestPlace's proximity threshold can miss a large, irregular
          // polygon entirely (see findPlaceByExactName) even though we
          // already have an exact name for it - fall back to a name-only
          // lookup just for the shape.
          findPlaceByExactName(name).then(exact => {
            if (cancelled) return;
            setSelectedShape(lat, lng, exact && hasRealShape(exact) ? exact.geometry! : null);
          });
        }

        // Fetch full hut details if this is a hut
        if (placeData?.type === "hut" && placeData?.name) {
          getHutByName(placeData.name).then(hutData => {
            if (!cancelled) setHut(hutData);
          });
        } else {
          setHut(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [lat, lng, map, name]);

  useEffect(() => {
    if (!name) {
      setHuntingBlock(null);
      setHuntingHuts(undefined);
      return;
    }
    getHuntingBlockByName(name).then(block => {
      setHuntingBlock(block);
      if (block) getHuts().then(setHuntingHuts);
    });
  }, [name]);

  const isHut = place?.type === "hut";
  const isMountain = place?.type === "peak" && place?.href;
  const mountain = isMountain && place?.href ? (mountains[place.href] as Mountain | undefined) : null;

  // A saved point keeps its own name as the heading, even when the place
  // underneath it (shown below) is called something else.
  const title = existingPoint ? pointName(existingPoint) : place?.name;

  const { share: shareItem, label: shareLabel } = useShareItem();

  // The place's own indexable /place URL (src/seo/placeLink.ts), if it has one -
  // what both share buttons hand out, unless this is one of the user's saved
  // points (that keeps the sync share / plain map link).
  const [placeUrl, setPlaceUrl] = useState<string | null>(null);
  const [placeUrlCopied, setPlaceUrlCopied] = useState(false);
  const [placeUrlName, setPlaceUrlName] = useState<string | null>(null);
  useEffect(() => {
    setPlaceUrl(null);
    if (existingPoint || !place?.name) return;
    let cancelled = false;
    findPlaceUrl({
      name: place.name,
      lat: place.lat ?? lat,
      lon: place.lon ?? lng,
      climbnzNid: place.href ? mountains[place.href]?.nid : undefined,
      kind: place.type === "hut" ? "hut" : undefined,
    }).then(url => {
      if (!cancelled) {
        setPlaceUrl(url);
        setPlaceUrlName(place.name);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [place, existingPoint, lat, lng, mountains]);

  // Show the place's own URL in the address bar too, so copying it from there hands out the same
  // indexable link as the share buttons (see pageAliases in routing/router.tsx).
  // Only when the link is for the very place this page names - `place` and `placeUrl` lag a
  // step behind a change of page while they're looked up.
  useEffect(() => {
    const bare = (n?: string | null) => n?.replace(/\s*\(\d+m\)\s*$/, "").trim();
    if (!placeUrl || !page || !name || bare(name) !== bare(placeUrlName)) return;
    const path = new URL(placeUrl).pathname;
    if (pageAliases.pathFor(page) === path) return;
    pageAliases.set(page, path);
    updateRoute({}, true);
  }, [placeUrl, placeUrlName, page, name]);

  const handleSavePoint = async () => {
    const baseNameFromPlace = place?.name?.replace(/\s*\(\d+m\)\s*$/, "").trim() || null;
    const placeName = baseNameFromPlace
      ? `${baseNameFromPlace} (${round(elevation || 0, 0)}m)`
      : `${round(lat, 6)}, ${round(lng, 6)}`;

    await db.updatePoint({
      coordinates: [lng, lat],
      tags: [],
      name: placeName,
      color: DEFAULT_ITEM_COLOR,
    });

    const point = await db.findPointByCoordinates(lng, lat);
    setExistingPoint(point);
  };

  const handleEditPoint = async () => {
    const point = await db.findPointByCoordinates(lng, lat);
    if (point) {
      updateRoute({
        page: pointPage(point.id!),
      });
    }
  };

  const handleRemovePoint = async () => {
    const point = await db.findPointByCoordinates(lng, lat);
    if (point) {
      await db.deletePoint(point);
      setExistingPoint(null);
      const underlyingPlace = await findPlace(lat, lng).catch(() => null);
      setPlace(underlyingPlace);
    }
  };

  /** Shares this place with sync, like a point's Share button: saves it as a point first if needed. */
  const copyPlaceUrl = async (url: string) => {
    if (!(await copyText(url))) return;
    setPlaceUrlCopied(true);
    setTimeout(() => setPlaceUrlCopied(false), 2500);
  };

  const handleSharePoint = () => placeUrl && !existingPoint ? copyPlaceUrl(placeUrl) : shareItem("point", async () => {
    if (!(await db.findPointByCoordinates(lng, lat))) await handleSavePoint();
    const point = await db.findPointByCoordinates(lng, lat);
    return point && { id: point.id!, name: point.name || place?.name || "Shared point" };
  });

  const handleShare = async () => {
    const shareTitle = title || "Location";
    if (placeUrl && !existingPoint) {
      await shareLocation(shareTitle, placeUrl);
      return;
    }
    const url = `${window.location.origin}${window.location.pathname}#page=${locationPage(lat, lng, title)}&lat=${lat}&lon=${lng}`;
    await shareLocation(shareTitle, url);
  };

  return (
    <div className="flex flex-col gap-4 relative">
      <button
        onClick={() => updateRoute({ page: null })}
        className="absolute w-8 h-8 flex items-center justify-center text-gray-500 hover:text-gray-700"
        style={{ top: '-0.5rem', right: '-0.5rem' }}
      >
        ✕
      </button>
      <div className="flex items-start justify-between pr-8">
        <div className="flex flex-col">
          <h3
            className="font-bold text-lg flex items-center gap-1"
            onClick={sheet?.toggleExpanded}
          >
            {sheet && <Chevron up={!sheet.isExpanded} />}
            {huntingBlock ? `Hunting: ${huntingBlock.name}` : title ?? "Location"}
          </h3>
          {existingPoint && place?.name && !title?.startsWith(place.name) && (
            <div className="text-sm text-gray-600">{place.name}</div>
          )}
          <div className="text-xs text-gray-500">
            {round(lat, 6)}, {round(lng, 6)}
            <LocationStats
              elevation={elevation}
              slopeAngle={slopeAngle}
              region={region && region.name !== place?.name ? region.name : undefined}
            />
          </div>
        </div>
        <div className="flex gap-2">
          {existingPoint && (
            <StatusBarButton onClick={handleEditPoint} title="Edit point">
              ✏️
            </StatusBarButton>
          )}
          <StatusBarButton
            onClick={existingPoint ? handleRemovePoint : handleSavePoint}
            title={existingPoint ? "Remove saved point" : "Save point"}
          >
            {existingPoint ? <span style={{ color: "#fbbf24" }}>★</span> : "☆"}
          </StatusBarButton>
          <StatusBarButton onClick={handleShare} title="Copy map link">
            🔗
          </StatusBarButton>
          <StatusBarButton
            onClick={handleSharePoint}
            title={placeUrl && !existingPoint ? "Copy a link to this place" : "Copy a link to share this place (saves it as a point)"}
          >
            {placeUrlCopied ? "Link copied!" : shareLabel}
          </StatusBarButton>
        </div>
      </div>

      {existingPoint?.description && (
        <DescriptionText text={existingPoint.description} className="text-sm mb-3" />
      )}

      {isHut && hut && (
        <div>
          {/* Hero image */}
          {(hut.heroImage || hut.introductionThumbnail) && (
            <img
              className="h-64 w-full object-cover object-center mb-4"
              alt={hut.name}
              src={imageSrc(hut.heroImage || hut.introductionThumbnail)}
            />
          )}
          {(hut.webcamUrl || hut.webcamUrls) && (
            <div className="mb-4">
              <h5 className="font-semibold mb-2">
                {hut.webcamUrls && hut.webcamUrls.length > 1 ? 'Live Webcams' : 'Live Webcam'}
              </h5>
              {hut.webcamUrl && (
                <img
                  className="w-full object-contain border border-gray-300"
                  alt={`${hut.name} webcam`}
                  src={hut.webcamUrl}
                />
              )}
              {hut.webcamUrls && hut.webcamUrls.map((url, i) => (
                <img
                  key={i}
                  className="w-full object-contain border border-gray-300 mt-2"
                  alt={`${hut.name} webcam ${i + 1}`}
                  src={url}
                />
              ))}
            </div>
          )}
          {hut.introduction && (
            <div className="mb-4">
              <TopoText text={hut.introduction} />
            </div>
          )}
          {hut.hutCategory && (
            <div className="mb-2">
              <span className="font-bold">Category: </span>
              <span>{hut.hutCategory}</span>
            </div>
          )}
          {!!hut.numberOfBunks && (
            <div className="mb-2">
              <span className="font-bold">Bunks: </span>
              <span>{hut.numberOfBunks}</span>
            </div>
          )}
          {hut.elevationM !== undefined && (
            <div className="mb-2">
              <span className="font-bold">Elevation: </span>
              <span>{hut.elevationM}m</span>
            </div>
          )}
          {hut.bookable !== undefined && (
            <div className="mb-2">
              <span className="font-bold">Bookable: </span>
              <span>{hut.bookable ? "Yes" : "No"}</span>
            </div>
          )}
          {hut.proximityToRoadEnd && (
            <div className="mb-2">
              <span className="font-bold">Distance from road: </span>
              <span>{hut.proximityToRoadEnd}</span>
            </div>
          )}
          {hut.facilities && hut.facilities.length > 0 && (
            <div className="mb-2">
              <span className="font-bold">Facilities:</span>
              <ul className="list-disc ml-6 mt-1">
                {hut.facilities.map((facility, i) => (
                  <li key={i}>{facility}</li>
                ))}
              </ul>
            </div>
          )}
          {hut.place && (
            <div className="mb-2">
              <span className="font-bold">Location: </span>
              <span>{hut.place}</span>
            </div>
          )}
          {hut.hutbaggerWaterSource && (
            <div className="mb-2">
              <span className="font-bold">Water source: </span>
              <span>{hut.hutbaggerWaterSource}</span>
            </div>
          )}
          {hut.hutbaggerAmenities && hut.hutbaggerAmenities.length > 0 && (
            <div className="mb-2">
              <span className="font-bold">Amenities (Hut Bagger):</span>
              <ul className="list-disc ml-6 mt-1">
                {hut.hutbaggerAmenities.map((amenity, i) => (
                  <li key={i}>{amenity}</li>
                ))}
              </ul>
            </div>
          )}
          {hut.hutbaggerNotes && (
            <div className="mb-4">
              <h5 className="font-semibold mb-1">History</h5>
              <TopoText text={hut.hutbaggerNotes} />
            </div>
          )}
          {/* Gallery images */}
          {hut.gallery && hut.gallery.length > 0 && (() => {
            const galleryImages = hut.gallery.map((image, i) => {
              // Strip HTML tags and decode entities from caption
              const cleanCaption = image.caption
                ? image.caption
                    .replace(/<[^>]*>/g, '') // Remove HTML tags
                    .replace(/&amp;/g, '&')
                    .replace(/&lt;/g, '<')
                    .replace(/&gt;/g, '>')
                    .replace(/&quot;/g, '"')
                    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(parseInt(code)))
                    .trim()
                : undefined;

              return {
                url: image.url,
                alt: cleanCaption || `${hut.name} photo ${i + 1}`,
                caption: cleanCaption,
              };
            });

            return <ImageGallery images={galleryImages} className="mb-4" />;
          })()}
          {hut.hutbaggerPhotos && hut.hutbaggerPhotos.length > 0 && (
            <div className="mb-4">
              <h5 className="font-semibold mb-2">Hut Bagger photos</h5>
              <ImageGallery
                images={hut.hutbaggerPhotos.map((image, i) => ({
                  url: image.url,
                  alt: image.caption || `${hut.name} photo ${i + 1}`,
                  caption: image.caption,
                }))}
              />
            </div>
          )}
          <div className="mt-4 flex flex-col gap-1">
            {hut.staticLink && (
              <a
                href={hut.staticLink}
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-600 hover:underline"
              >
                View on DOC website
              </a>
            )}
            {hut.hutbaggerUrl && (
              <a
                href={hut.hutbaggerUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-600 hover:underline"
              >
                View on Hut Bagger
              </a>
            )}
          </div>
        </div>
      )}

      {huntingBlock && (
        <div>
          {huntingBlock.heroImage && (
            <img
              className="h-64 w-full object-cover object-center mb-4"
              alt={huntingBlock.name}
              src={imageSrc(huntingBlock.heroImage)}
            />
          )}
          {huntingBlock.introduction && (
            <div className="mb-4">
              <TopoText text={huntingBlock.introduction} huts={huntingHuts} />
            </div>
          )}
          {huntingBlock.permitArea && (
            <div className="mb-2">
              <span className="font-bold">Permit area: </span>
              <span>{huntingBlock.permitArea}</span>
            </div>
          )}
          {huntingBlock.blockType && (
            <div className="mb-2">
              <span className="font-bold">Block type: </span>
              <span>{huntingBlock.blockType}</span>
            </div>
          )}
          {huntingBlock.ha && (
            <div className="mb-2">
              <span className="font-bold">Area: </span>
              <span>{Math.round(huntingBlock.ha).toLocaleString()} ha</span>
            </div>
          )}
          {huntingBlock.about && (
            <div className="mb-4">
              <h5 className="font-semibold mb-1">About</h5>
              <TopoText text={huntingBlock.about} huts={huntingHuts} />
            </div>
          )}
          {huntingBlock.access && (
            <div className="mb-4">
              <h5 className="font-semibold mb-1">Access</h5>
              <TopoText text={huntingBlock.access} huts={huntingHuts} />
            </div>
          )}
          {huntingBlock.dogs && (
            <div className="mb-4">
              <h5 className="font-semibold mb-1">Dogs</h5>
              <TopoText text={huntingBlock.dogs} huts={huntingHuts} />
            </div>
          )}
          {huntingBlock.noHuntingZones && (
            <div className="mb-4">
              <h5 className="font-semibold mb-1 text-red-600">No hunting zones</h5>
              <TopoText text={huntingBlock.noHuntingZones} huts={huntingHuts} />
            </div>
          )}
          {huntingBlock.docUrl && (
            <div className="mt-4">
              <a
                href={huntingBlock.docUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-blue-600 hover:underline"
              >
                View on DOC website
              </a>
            </div>
          )}
        </div>
      )}

      {isMountain && mountain && (
        <>
          <div>
            {mountain.image && (
              <a target="_blank" href={mountain.image} rel="noopener noreferrer">
                <img className="h-64 w-full object-cover object-top" alt={mountain.name} src={imageSrc(mountain.image)} />
              </a>
            )}
            {mountain.access && (
              <>
                <span className="font-bold">Access</span>
                <p>
                  <TopoText text={mountain.access} />
                </p>
              </>
            )}
            {mountain.description && (
              <>
                <span className="font-bold">Description</span>
                <p>
                  <TopoText text={mountain.description} />
                </p>
              </>
            )}
            {!!mountain.routes.length && (
              <>
                <span className="font-bold">Routes</span>
                {mountain.routes.map((r) => (
                  <React.Fragment key={r.link}>
                    <hr className="my-1" />
                    <div className="my-2">
                      <div className="font-bold">
                        {joinBits([
                          r.name,
                          r.grade && `(${r.grade})`,
                          r.bolts && `${r.bolts} bolts`,
                          r.natural_pro && 'trad',
                          repeatString('★', r.quality)
                        ])}
                      </div>
                      {r.image && (
                        <a target="_blank" rel="noopener noreferrer" href={r.image}>
                          <img
                            className="h-64 w-full object-cover object-scale"
                            alt={r.name}
                            src={imageSrc(r.image)}
                          />
                        </a>
                      )}
                      <div>
                        <TopoText text={r.description ?? ''} />
                      </div>
                      <Pitches pitches={r.pitches} />
                      {r.ascent && (
                        <span className="italic">
                          F.A. {r.ascent}
                        </span>
                      )}
                    </div>
                  </React.Fragment>
                ))}
              </>
            )}
          </div>
          {mountain.places.map((place) => (
            <React.Fragment key={place.link}>
              <hr className="my-3" />
              <div>
                <h4 className="font-bold text-md">{place.name}{place.altitude && ` (${place.altitude})`}</h4>
                {place.image && (
                  <a target="_blank" href={place.image} rel="noopener noreferrer">
                    <img className="h-64 w-full object-cover object-top" alt={place.name} src={imageSrc(place.image)} />
                  </a>
                )}
                {place.access && (
                  <>
                    <span className="font-bold">Access</span>
                    <p>
                      <TopoText text={place.access} />
                    </p>
                  </>
                )}
                {place.description && (
                  <>
                    <span className="font-bold">Description</span>
                    <p>
                      <TopoText text={place.description} />
                    </p>
                  </>
                )}
                {!!place.routes.length && (
                  <>
                    <span className="font-bold">Routes</span>
                    {place.routes.map((r) => (
                      <React.Fragment key={r.link}>
                        <hr className="my-1" />
                        <div className="my-2">
                          <div className="font-bold">
                            {joinBits([
                              r.name,
                              r.grade && `(${r.grade})`,
                              r.bolts && `${r.bolts} bolts`,
                              r.natural_pro && 'trad',
                              repeatString('★', r.quality)
                            ])}
                          </div>
                          {r.image && (
                            <a target="_blank" rel="noopener noreferrer" href={r.image}>
                              <img
                                className="h-64 w-full object-cover object-scale"
                                alt={r.name}
                                src={imageSrc(r.image)}
                              />
                            </a>
                          )}
                          <div>
                            <TopoText text={r.description ?? ''} />
                          </div>
                          <Pitches pitches={r.pitches} />
                          {r.ascent && (
                            <span className="italic">
                              F.A. {r.ascent}
                            </span>
                          )}
                        </div>
                      </React.Fragment>
                    ))}
                  </>
                )}
              </div>
            </React.Fragment>
          ))}
          <div>
            <a href={mountain.link} title={mountain.name} target="_blank" rel="noopener noreferrer">
              ClimbNZ
            </a>
          </div>
        </>
      )}
    </div>
  );
}

export default function LocationSection() {
  return (
    <Section page="location/:lat/:lng/:name?">
      {({ lat, lng, name }) => (
        <LocationInfo lat={parseFloat(lat)} lng={parseFloat(lng)} name={name} />
      )}
    </Section>
  );
}
