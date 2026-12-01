import React from "react";
import Section from "./Section";
import Card from "../components/Card";

const GITHUB_URL = "https://github.com/fallaciousreasoning/topo";
const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=nz.topos.twa";

function Link({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
      {children}
    </a>
  );
}

const credits: { name: string; href: string; what: string; licence?: string }[] = [
  {
    name: "Toitū Te Whenua Land Information New Zealand (LINZ)",
    href: "https://www.linz.govt.nz/",
    what: "Topo50 & Topo250 maps, vector basemap, aerial imagery, elevation (contours, hillshade, 3D terrain), marine charts, place names, saddles, caves and land districts",
    licence: "CC BY 4.0",
  },
  {
    name: "Department of Conservation (DOC)",
    href: "https://www.doc.govt.nz/",
    what: "Huts and public hunting permit areas",
    licence: "CC BY 4.0",
  },
  {
    name: "OpenStreetMap contributors",
    href: "https://www.openstreetmap.org/copyright",
    what: "Tracks, protected areas, peaks, ridges, valleys, glaciers, water features, landforms, geological features and localities",
    licence: "ODbL",
  },
  {
    name: "ClimbNZ",
    href: "https://climbnz.org.nz/",
    what: "Mountains and climbing routes",
  },
  {
    name: "Hut Bagger",
    href: "https://hutbagger.co.nz/",
    what: "Extra hut notes, amenities and photos",
  },
  {
    name: "OpenTopoMap",
    href: "https://opentopomap.org/",
    what: "OpenTopoMap base layer",
    licence: "CC BY-SA",
  },
];

export default function AboutSection() {
  return (
    <Section page="about" title="About" closable exact>
      <div className="flex flex-col gap-2 mt-2 pb-4">
        <Card>
          <p className="text-sm">
            NZ Topo is a free, offline-capable topo map for the New Zealand backcountry. It's open source:{" "}
            <Link href={GITHUB_URL}>view the code on GitHub</Link>, report bugs or suggest features there.
          </p>
          <p className="text-sm mt-2">
            On Android? <Link href={PLAY_STORE_URL}>Get NZ Topo on Google Play</Link>.
          </p>
          <p className="text-sm mt-2 text-gray-600">
            Your location stays on your device, and so do your tracks and points unless you share or sync them. Read the{" "}
            <Link href={`${GITHUB_URL}/blob/master/PRIVACY.md`}>privacy policy</Link>.
          </p>
        </Card>

        <Card title="Data sources">
          <ul className="flex flex-col gap-2 mt-1">
            {credits.map((c) => (
              <li key={c.name} className="text-sm">
                <Link href={c.href}>{c.name}</Link>
                {c.licence && <span className="text-gray-500"> · {c.licence}</span>}
                <div className="text-gray-600">{c.what}</div>
              </li>
            ))}
          </ul>
        </Card>

        <Card title="Built with">
          <p className="text-sm">
            <Link href="https://maplibre.org/">MapLibre GL JS</Link>,{" "}
            <Link href="https://github.com/onthegomap/maplibre-contour">maplibre-contour</Link>,{" "}
            <Link href="https://react.dev/">React</Link> and{" "}
            <Link href="https://dexie.org/">Dexie</Link>.
          </p>
        </Card>
      </div>
    </Section>
  );
}
