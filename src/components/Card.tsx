import React from "react";
import { imageSrc } from "../utils/images";

export default function Card({
  imageUrl,
  children,
  title,
  pretitle,
  onClick,
}: {
  imageUrl?: string;
  children?: React.ReactNode;
  title?: React.ReactNode;
  pretitle?: React.ReactNode;
  onClick?: () => void;
}) {
  return (
    <div
      className={`bg-white rounded shadow w-full overflow-hidden ${onClick && "cursor-pointer"}`}
      onClick={onClick}
    >
      {imageUrl && (
        <img className="h-64 w-full object-cover object-top" src={imageSrc(imageUrl)} />
      )}
      <div className="p-2">
        {pretitle && <h4 className="text-md text-gray-600">{pretitle}</h4>}
        {title && <h3 className="font-bold text-lg">{title}</h3>}
        {children}
      </div>
    </div>
  );
}
