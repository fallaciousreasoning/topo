import React from "react";
import { useLiveQuery } from "dexie-react-hooks";
import db from "../caches/indexeddb";
import PointCard from "../components/PointCard";
import { descriptionText } from "../utils/description";
import { useOpenPoint } from "../map/useOpenPoint";
import { pointName } from "../tracks/itemDisplay";
import ItemListSection from "./ItemListSection";

export default function PointsSection() {
  const points = useLiveQuery(() => db.getPoints(), []) ?? [];
  const openPoint = useOpenPoint();

  return (
    <ItemListSection
      page="points"
      title="Points"
      noun="points"
      items={points}
      searchTexts={(p) => [pointName(p), p.description && descriptionText(p.description)]}
      renderItem={(p, tags) => <PointCard point={p} onClick={() => openPoint(p)} compact tags={tags} />}
    />
  );
}
