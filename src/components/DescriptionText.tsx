import React from "react";
import { DESCRIPTION_IMAGE, imageSrc } from "../utils/description";

/** Shows a point's description: plain text with line breaks kept, plus any markdown images. */
export default function DescriptionText({ text, className }: { text: string; className?: string }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(DESCRIPTION_IMAGE)) {
    const before = text.slice(last, m.index).trim();
    if (before) parts.push(<p key={`t${last}`} className="whitespace-pre-line">{before}</p>);
    parts.push(
      <a key={`i${m.index}`} href={m[2]} target="_blank" rel="noopener noreferrer" className="block">
        <img src={imageSrc(m[2])} alt={m[1]} loading="lazy" referrerPolicy="no-referrer" className="block w-full h-auto rounded" />
      </a>,
    );
    last = m.index! + m[0].length;
  }
  const rest = text.slice(last).trim();
  if (rest) parts.push(<p key={`t${last}`} className="whitespace-pre-line">{rest}</p>);
  return <div className={`flex flex-col gap-2 ${className ?? ""}`}>{parts}</div>;
}
