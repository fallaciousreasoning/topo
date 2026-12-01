import { useSyncExternalStore } from "react";

// Chromium fires `beforeinstallprompt` once, early in page load, so we capture
// it at module load (this file is imported from App.tsx) and hold onto it
// until the user taps "Install app" in the menu.
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let installed = isStandalone();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

function isStandalone() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as any).standalone === true
  );
}

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredPrompt = e as BeforeInstallPromptEvent;
  notify();
});

window.addEventListener("appinstalled", () => {
  deferredPrompt = null;
  installed = true;
  notify();
});

// iOS Safari has no install prompt API; the user has to use Share > Add to Home Screen.
const isIOS =
  /iphone|ipad|ipod/i.test(navigator.userAgent) ||
  (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export type InstallState = "installed" | "prompt" | "ios" | "unavailable";

function getState(): InstallState {
  if (installed) return "installed";
  if (deferredPrompt) return "prompt";
  if (isIOS) return "ios";
  return "unavailable";
}

export function useInstallState() {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, getState);
}

export async function promptInstall() {
  if (deferredPrompt) {
    const e = deferredPrompt;
    deferredPrompt = null;
    notify();
    // A prompt event can only be used once; if dismissed, Chrome fires a fresh one later.
    await e.prompt();
    return;
  }
  if (isIOS) {
    window.alert(
      "To install NZ Topo, tap the Share button in Safari, then \"Add to Home Screen\".",
    );
  }
}
