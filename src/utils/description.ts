/**
 * Markdown image syntax, `![alt](url)`, with an http(s) URL. This is the only markdown point
 * descriptions support: everything else is plain text.
 */
export const DESCRIPTION_IMAGE = /!\[([^\]\n]*)\]\((https?:\/\/[^\s)]+)\)/g;

/** A description with its markdown images removed, for one-line previews and search. */
export function descriptionText(description: string): string {
  return description.replace(DESCRIPTION_IMAGE, " ").replace(/\s+/g, " ").trim();
}
