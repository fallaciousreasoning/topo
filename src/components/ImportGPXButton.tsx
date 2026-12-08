import React, { useRef } from "react";
import Button from "./Button";
import { importAndSaveGPXFile } from "../utils/importGPX";

/** A button that opens a file picker and imports the chosen GPX file(s) into the local store. */
export default function ImportGPXButton({ label = "Import GPX" }: { label?: string }) {
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;
    const summaries: string[] = [];
    const errors: string[] = [];
    for (const file of files) {
      try {
        summaries.push(await importAndSaveGPXFile(file));
      } catch (error) {
        errors.push(`${file.name}: ${error instanceof Error ? error.message : "Unknown error"}`);
      }
    }
    const imported = summaries.filter(Boolean);
    if (errors.length > 0) alert(`Failed to import GPX:\n${errors.join("\n")}`);
    else if (imported.length > 0) alert(`Successfully imported ${imported.join(", ")}`);
    else alert("No tracks or points found in the file.");
  };

  return (
    <>
      <Button onClick={() => fileInputRef.current?.click()}>{label}</Button>
      <input ref={fileInputRef} type="file" accept=".gpx" multiple onChange={handleImport} style={{ display: "none" }} />
    </>
  );
}
