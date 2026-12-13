'use client';

import { useSyncExternalStore } from 'react';

/**
 * Bookmart has two sides:
 *  - C2C "Marketplace": students buy and sell used books with each other.
 *  - B2C "Store": Bookmart sells new books, with checkout, payment and delivery.
 * The last side the user chose is remembered (same idea as the app).
 */
export type PlatformMode = 'C2C' | 'B2C';

const KEY = 'bookmart:platform_mode';
const EVENT = 'bookmart:platform-mode';

export const MODE_HOME: Record<PlatformMode, string> = { C2C: '/', B2C: '/store' };

export function getPlatformMode(): PlatformMode {
  try {
    return localStorage.getItem(KEY) === 'B2C' ? 'B2C' : 'C2C';
  } catch {
    return 'C2C';
  }
}

export function setPlatformMode(mode: PlatformMode) {
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    // Storage blocked: the switch still works for this visit.
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}

/** The remembered side; 'C2C' during server rendering. */
export function usePlatformMode(): PlatformMode {
  return useSyncExternalStore(subscribe, getPlatformMode, () => 'C2C');
}
