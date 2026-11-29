'use client';
import { useSyncExternalStore } from 'react';

/*
 * The shortcut handlers accept either ⌘ or Ctrl, but the hints only ever said
 * ⌘, which reads as "not for you" on Windows and Linux. The hint now names the
 * key the visitor's keyboard actually has. The server renders the Mac form and
 * the client corrects it after hydration (useSyncExternalStore handles the
 * mismatch without a warning).
 */
export function isApplePlatform(nav = globalThis.navigator) {
  const platform = nav?.userAgentData?.platform || nav?.platform || nav?.userAgent || '';
  return /mac|iphone|ipad|ipod/i.test(platform);
}

const noop = () => () => {};

/** "⌘" on Apple keyboards, "Ctrl" everywhere else. */
export function useModKey() {
  return useSyncExternalStore(noop, () => (isApplePlatform() ? '⌘' : 'Ctrl'), () => '⌘');
}

/** "⌘K" / "Ctrl+K", "⌘↵" / "Ctrl+Enter" — each platform's own way of writing it. */
export function useShortcut(key) {
  const mod = useModKey();
  return mod === '⌘' ? `⌘${key}` : `Ctrl+${key === '↵' ? 'Enter' : key}`;
}
