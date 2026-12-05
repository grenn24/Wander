import { useCallback, useSyncExternalStore } from 'react';

/*
 * The Assistant's addresses.
 *
 * /trips/<id>/assistant/<chat> is one saved conversation; the bare
 * /trips/<id>/assistant is a new one, blank or not saved yet. The page moves
 * between them itself (components/TripAsk.jsx), and the trip's own links to
 * the Assistant ask here which chat is open, so coming back from the map
 * finds the conversation that was left there rather than a new one.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Whether a route segment can be a saved chat's id. */
export const isChatId = (s) => typeof s === 'string' && UUID.test(s);

/** The address of a chat, or of a new one. */
export const askPath = (tripId, chatId) => (chatId
  ? `/trips/${tripId}/assistant/${chatId}`
  : `/trips/${tripId}/assistant`);

/** The saved chat a path names, or null. */
export function chatInPath(pathname) {
  const parts = String(pathname || '').split('/').filter(Boolean);
  const at = parts.indexOf('trips');
  if (at < 0 || parts[at + 2] !== 'assistant') return null;
  const chat = parts[at + 3];
  return isChatId(chat) ? chat : null;
}

/* ------------------------------------------------ the chat open per trip -- */
// Written by the Assistant's store (components/askThread.js), read by the
// trip's links. A Map so a trip with nothing open reads as null.
const open = new Map();
const watchers = new Set();

export function setOpenChat(tripId, chatId) {
  const id = chatId || null;
  if ((open.get(tripId) || null) === id) return;
  if (id) open.set(tripId, id); else open.delete(tripId);
  watchers.forEach((fn) => fn());
}

export function clearOpenChats() {
  if (!open.size) return;
  open.clear();
  watchers.forEach((fn) => fn());
}

export const openChatOf = (tripId) => open.get(tripId) || null;

/** The saved chat open in a trip's Assistant, kept up to date. */
export function useOpenChat(tripId) {
  const subscribe = useCallback((fn) => {
    watchers.add(fn);
    return () => watchers.delete(fn);
  }, []);
  return useSyncExternalStore(subscribe, () => openChatOf(tripId), () => null);
}
