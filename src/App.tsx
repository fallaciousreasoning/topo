import * as React from 'react'
import { createRoot } from 'react-dom/client'
import { Analytics } from '@vercel/analytics/react'
import TopoMap from './TopoMap'
import { Context } from './routing/router'
import './tailwind.pcss'
import './utils/install'
import SearchSection from './sections/SearchSection'
import { consumeSharedGPXFiles } from './utils/shareTarget'
import { startSync } from './sync'
import { ShareLinkHandler } from './sync/ui'
import { applyPlacePath } from './seo/boot'

function App() {
    return <Context>
        <ShareLinkHandler />
        <TopoMap />
        <Analytics />
    </Context>
}

// Before the first render - the router reads the URL when it mounts.
const placePage = applyPlacePath()

// Crawlers on a /place page keep the server-rendered HTML (see applyPlacePath).
if (placePage !== 'static') {
    createRoot(document.body).render(<App />)
    consumeSharedGPXFiles()
    startSync()
}

function requestPersistentStorage() {
    navigator.storage?.persist()
}

if (window.matchMedia('(display-mode: standalone)').matches) {
    requestPersistentStorage()
} else {
    window.addEventListener('appinstalled', requestPersistentStorage, { once: true })
}

