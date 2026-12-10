import { useEffect, useRef, useState } from "react"

const SAVE_DELAY_MS = 600

/**
 * A text field that saves as you type: `save` runs once typing pauses, and straight away when the
 * field loses focus, when the component unmounts (e.g. its section is closed) or switches to
 * another item (`key`), and when the page is hidden (the tab or app being closed) - so nothing
 * typed is lost. A blur alone isn't enough: closing a section removes the field without one.
 *
 * Takes on `value` whenever it changes while there's nothing unsaved (e.g. a sync from another
 * device), and when `key` changes.
 */
export function useDraft(value: string, save: (value: string) => void, key: unknown) {
    const [draft, setDraft] = useState(value)
    // Unsaved text, with the save for the item it was typed into - by the time it's flushed on
    // switching items, `save` is already the next item's.
    const pending = useRef<{ text: string, save: (value: string) => void } | undefined>(undefined)
    const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

    const flush = () => {
        clearTimeout(timer.current)
        timer.current = undefined
        const unsaved = pending.current
        pending.current = undefined
        unsaved?.save(unsaved.text)
    }

    // Save whatever's unsaved for the previous item before showing the next one, and on unmount.
    useEffect(() => {
        setDraft(value)
        return flush
    }, [key])

    useEffect(() => {
        if (pending.current === undefined) setDraft(value)
    }, [value])

    useEffect(() => {
        const onHide = () => { if (document.visibilityState === "hidden") flush() }
        document.addEventListener("visibilitychange", onHide)
        window.addEventListener("pagehide", flush)
        return () => {
            document.removeEventListener("visibilitychange", onHide)
            window.removeEventListener("pagehide", flush)
        }
    }, [])

    return {
        value: draft,
        onChange: (e: { target: { value: string } }) => {
            setDraft(e.target.value)
            pending.current = { text: e.target.value, save }
            clearTimeout(timer.current)
            timer.current = setTimeout(flush, SAVE_DELAY_MS)
        },
        onBlur: flush,
    }
}
