import {
  Mountain, UtensilsCrossed, TrainFront, Hotel, Ticket, ShoppingBag, Circle,
  CalendarDays, MapPin, Wallet, Backpack, NotebookPen, Settings, Sparkles,
} from 'lucide-react';
import { transportIcon } from '@/lib/transport';

/** Activity types. Keys match CATEGORIES ids in lib/util.js. */
export const CATEGORY_ICONS = {
  sightseeing: Mountain,
  food: UtensilsCrossed,
  transport: TrainFront,
  lodging: Hotel,
  activity: Ticket,
  shopping: ShoppingBag,
  other: Circle,
};

export function categoryIcon(id) {
  return CATEGORY_ICONS[id] || CATEGORY_ICONS.other;
}

/** Which of the theme's --cat-N colours each type is drawn in, on the map's pins and wherever else. */
export const CATEGORY_TINTS = {
  sightseeing: 1, food: 2, transport: 3, lodging: 4, activity: 5, shopping: 6, other: 7,
};

/** A type's colour as CSS, so it follows the theme without being read back from the page. */
export function categoryTint(id) {
  return `var(--cat-${CATEGORY_TINTS[id] || CATEGORY_TINTS.other})`;
}

/**
 * The icon for a whole activity rather than for its type alone.
 *
 * Transport is the only type with modes under it, and a plane drawn as a train
 * is the sort of detail that makes a page feel careless.
 */
export function activityIcon(a) {
  const sub = a && a.category === 'transport' ? transportIcon(a.subtype) : null;
  return sub || categoryIcon(a && a.category);
}

/** The trip workspace tabs. Keys match the [tab] route segment. */
export const TAB_ICONS = {
  assistant: Sparkles,
  itinerary: CalendarDays,
  map: MapPin,
  budget: Wallet,
  packing: Backpack,
  notes: NotebookPen,
  settings: Settings,
  // Old links land here; see LEGACY_TABS.
  people: Settings,
};

/**
 * These sections only exist inside a trip — they are meaningless without one,
 * which is why they live here and not in any global navigation.
 */
export const TRIP_TABS = [
  // A trip opens here: questions about it, answered from the plan and the web.
  { id: 'assistant', label: 'Assistant' },
  { id: 'itinerary', label: 'Itinerary' },
  { id: 'map', label: 'Map' },
  { id: 'budget', label: 'Budget' },
  { id: 'packing', label: 'Packing' },
  { id: 'notes', label: 'Notes' },
  // A real tab with a real route, reached from the top bar rather than the
  // section nav: trip-level settings and who you are travelling with, not
  // another part of the plan you move between while editing one.
  { id: 'settings', label: 'Settings', offNav: true },
];

/** Settings used to be People; links people already shared still work. */
export const LEGACY_TABS = { people: 'settings' };

/** Everything the [tab] route will serve — the nav shows a subset. */
export const isTripTab = (t) => TRIP_TABS.some((x) => x.id === t) || !!LEGACY_TABS[t];

/** The tab a route segment actually means, following any old name. */
export const resolveTab = (t) => LEGACY_TABS[t] || t;

/** The tab a trip opens on when there is no last tab to return to: a trip
    just made, a share link just followed, or one never opened in this browser. */
export const TRIP_HOME = 'assistant';
export const tripHome = (id) => `/trips/${id}/${TRIP_HOME}`;

/** Opening an existing trip: the trip's own route sends you on to the tab it
    was last left on (see lib/tripTab.js), or TRIP_HOME. */
export const tripOpen = (id) => `/trips/${id}`;

/** What the sidebar and the phone tab bar list. */
export const TRIP_NAV = TRIP_TABS.filter((t) => !t.offNav);
