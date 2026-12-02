"use client";

/**
 * Registers the installable app's service worker (public/sw.js) on signed-in
 * pages, unless the Super Administrator has turned the app off, in which case
 * it removes the worker and its files from this device. When a newer version
 * of the site is live, it offers "A new version is ready" with a Refresh
 * button instead of reloading under the person's feet.
 */
import { useEffect } from "react";
import { toast } from "sonner";

const LOADED_BUILD = process.env.NEXT_PUBLIC_BUILD_ID ?? "dev";
const CHECK_EVERY_MS = 10 * 60 * 1000;

async function removeApp() {
  const registrations = await navigator.serviceWorker.getRegistrations();
  await Promise.all(registrations.map((registration) => registration.unregister()));
  if ("caches" in window) {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith("abrs-")).map((key) => caches.delete(key)));
  }
}

export function PwaRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !("serviceWorker" in navigator)) return;
    let cancelled = false;
    let offered = false;
    const offerRefresh = (onRefresh: () => void) => {
      if (offered) return;
      offered = true;
      toast("A new version is ready", { duration: Infinity, action: { label: "Refresh", onClick: onRefresh } });
    };

    const check = async () => {
      const res = await fetch("/api/pwa", { cache: "no-store" }).catch(() => null);
      if (!res?.ok || cancelled) return null;
      const body = (await res.json()) as { enabled: boolean; build: string };
      if (body.build && LOADED_BUILD !== "dev" && body.build !== LOADED_BUILD) offerRefresh(() => window.location.reload());
      return body;
    };

    void (async () => {
      const settings = await check();
      if (cancelled) return;
      if (settings && !settings.enabled) {
        await removeApp();
        return;
      }
      const registration = await navigator.serviceWorker.register("/sw.js").catch(() => null);
      if (!registration || cancelled) return;
      const offerWorker = (worker: ServiceWorker) => offerRefresh(() => worker.postMessage("SKIP_WAITING"));
      if (registration.waiting && navigator.serviceWorker.controller) offerWorker(registration.waiting);
      registration.addEventListener("updatefound", () => {
        const worker = registration.installing;
        worker?.addEventListener("statechange", () => {
          if (worker.state === "installed" && navigator.serviceWorker.controller) offerWorker(worker);
        });
      });
      let reloading = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (reloading) return;
        reloading = true;
        window.location.reload();
      });
    })();

    const timer = window.setInterval(() => void check(), CHECK_EVERY_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);
  return null;
}
