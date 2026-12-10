import React from "react";

export default function Button(
  props: React.PropsWithChildren<{
    onClick: (e: React.MouseEvent<HTMLButtonElement>) => void;
    title?: string;
    disabled?: boolean;
  }>,
) {
  return (
    <button
      className="bg-purple-600 hover:bg-purple-700 transition p-1 rounded-md text-white disabled:opacity-50"
      onClick={props.onClick}
      title={props.title}
      disabled={props.disabled}
    >
      {props.children}
    </button>
  );
}

export function SmallButton(
  props: React.PropsWithChildren<{ onClick: () => void; variant?: "primary" | "plain" | "danger"; disabled?: boolean }>,
) {
  const variant = props.variant ?? "primary";
  const styles = {
    primary: "bg-purple-600 hover:bg-purple-700 text-white",
    plain: "bg-white hover:bg-gray-50 text-gray-800 border border-gray-300",
    danger: "bg-white hover:bg-red-50 text-red-700 border border-red-300",
  }[variant];
  return (
    <button
      className={`${styles} transition px-2 py-1 rounded-md text-sm disabled:opacity-50`}
      onClick={props.onClick}
      disabled={props.disabled}
    >
      {props.children}
    </button>
  );
}

/** The small ✕ for cancelling or removing a row. */
export function RemoveButton({ onClick, title }: { onClick: () => void; title: string }) {
  return (
    <button className="text-xs text-gray-400 hover:text-red-500 transition" onClick={onClick} title={title}>
      ✕
    </button>
  );
}
