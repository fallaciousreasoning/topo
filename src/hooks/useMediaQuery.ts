import { useEffect, useRef, useState } from "react"

export const isMobileQuery = 'screen and (max-width: 448px)';
// Below 768px wide, sections show as a bottom sheet instead of a side panel.
export const isSmallScreenQuery = '(max-width: 767.98px)';

export const useMediaQuery = (query: string) => {
    const [matches, setMatches] = useState(false)
    useEffect(() => {
        const mq = window.matchMedia(query)
        const handler = () => {
            setMatches(mq.matches)
        }
        handler()

        mq.addEventListener('change', handler)
        return () => {
            mq.removeEventListener('change', handler)
        }
    }, [query])

    return matches
}

export const useIsMobile = () => useMediaQuery(isMobileQuery)
export const useIsSmallScreen = () => useMediaQuery(isSmallScreenQuery)
