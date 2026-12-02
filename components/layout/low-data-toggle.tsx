"use client";

/**
 * Task U4: a "Low data" switch for slow or costly connections. While it is
 * on, photos (staff, Deans and Heads) aren't downloaded on this device
 * (components/shared/stored-photo.tsx); each can still be shown on request.
 * Remembered on this device only. Switched from the account menu
 * (components/layout/account-menu.tsx).
 */
import { useSyncExternalStore } from "react";

const KEY = "abrs-low-data";
const EVENT = "abrs:low-data";

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === "on";
  } catch {
    return false;
  }
}

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function useLowData(): boolean {
  return useSyncExternalStore(subscribe, read, () => false);
}

/** Turns Low data on or off on this device (from the account menu). */
export function setLowData(on: boolean) {
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    /* not remembered, but still applied below */
  }
  window.dispatchEvent(new Event(EVENT));
}
