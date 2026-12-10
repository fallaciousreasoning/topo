export const shareLocation = async (title: string, url?: string) => {
    const shareUrl = url || window.location.href;

    // Check if Web Share API is available
    if (navigator.share) {
        try {
            await navigator.share({
                title: title,
                url: shareUrl
            });
            return true;
        } catch (err) {
            // User cancelled or share failed
            if ((err as Error).name === 'AbortError') {
                return false;
            }
            // Fall through to clipboard copy
        }
    }

    // Fallback to clipboard
    try {
        await navigator.clipboard.writeText(shareUrl);
        return true;
    } catch (err) {
        console.error('Failed to copy to clipboard:', err);
        return false;
    }
};

/** Copies text, falling back to a prompt the user can copy from. Resolves true if it was copied. */
export const copyText = async (text: string): Promise<boolean> => {
    try {
        await navigator.clipboard.writeText(text);
        return true;
    } catch {
        window.prompt("Copy this link:", text);
        return false;
    }
};

/**
 * Copies text that's still being worked out. Browsers only allow clipboard writes right after a
 * click, so the write starts immediately with a ClipboardItem that waits for the text; where that
 * isn't supported it falls back to writeText (and then a prompt) once the text is ready.
 */
export const copyWhenReady = async (text: Promise<string>): Promise<boolean> => {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        try {
            const blob = text.then((t) => new Blob([t], { type: "text/plain" }));
            await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
            return true;
        } catch {}
    }
    return copyText(await text);
};
