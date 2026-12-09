import React from "react";
import { DESCRIPTION_IMAGE, imageSrc } from "../utils/description";

/**
 * Shows a point's description: plain text with line breaks kept, plus any markdown images.
 * `compact` is for lists: only the first image (not a link, so tapping it taps the card) and the
 * text clamped to a few lines.
 */
export default function DescriptionText(
  { text, className, imageClassName, compact }: { text: string; className?: string; imageClassName?: string; compact?: boolean },
) {
  const images = [...text.matchAll(DESCRIPTION_IMAGE)];
  const imgClass = `block w-full h-auto rounded ${imageClassName ?? ""}`;

  if (compact) {
    const first = images[0];
    const words = text.replace(DESCRIPTION_IMAGE, "").trim();
    return (
      <div className={`flex flex-col gap-2 ${className ?? ""}`}>
        {words && (
          <p
            className="whitespace-pre-line"
            // Tailwind 3.2 has no line-clamp utility.
            style={{ display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden" }}
          >
            {words}
          </p>
        )}
        {first && <img src={imageSrc(first[2])} alt={first[1]} loading="lazy" referrerPolicy="no-referrer" className={imgClass} />}
      </div>
    );
  }

  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const m of images) {
    const before = text.slice(last, m.index).trim();
    if (before) parts.push(<p key={`t${last}`} className="whitespace-pre-line">{before}</p>);
    parts.push(
      // Opening the photo shouldn't also trigger a surrounding card's click.
      <a key={`i${m.index}`} href={m[2]} target="_blank" rel="noopener noreferrer" className="block" onClick={(e) => e.stopPropagation()}>
        <img src={imageSrc(m[2])} alt={m[1]} loading="lazy" referrerPolicy="no-referrer" className={imgClass} />
      </a>,
    );
    last = m.index! + m[0].length;
  }
  const rest = text.slice(last).trim();
  if (rest) parts.push(<p key={`t${last}`} className="whitespace-pre-line">{rest}</p>);
  return <div className={`flex flex-col gap-2 ${className ?? ""}`}>{parts}</div>;
}
