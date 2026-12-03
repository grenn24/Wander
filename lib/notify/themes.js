/*
 * The briefing email's colours, one set per theme, chosen in Settings →
 * Notifications (notification_settings.email_theme).
 *
 * Paper and Night are the app's own light and dark (app/globals.css). Sky,
 * Sage, Rose and Lavender take the planning desk's paper colours as their
 * tint, and Midnight is a dark blue. An email is read on any screen in any
 * light, so each one keeps text at 7:1 or better against everything it sits
 * on, quieter text and the button's label at 4.5:1, and the button itself at
 * 3:1 against the card (tests/notify.test.mjs checks all of it).
 *
 * scheme tells mail apps which way round the colours are, so one in dark mode
 * leaves a theme that is already dark alone.
 */
export const THEMES = [
  { id: 'paper', label: 'Paper', scheme: 'light',
    page: '#f0ece5', card: '#f7f4ee', line: '#ddd2c0', text: '#29231d', muted: '#60594f',
    accent: '#a34f35', onAccent: '#ffffff', soft: '#f2ddd3' },
  { id: 'night', label: 'Night', scheme: 'dark',
    page: '#181612', card: '#201d18', line: '#3d372e', text: '#f4eee3', muted: '#b9ae9f',
    accent: '#d47a5e', onAccent: '#181612', soft: '#482c24' },
  { id: 'sky', label: 'Sky', scheme: 'light',
    page: '#e3eef5', card: '#f3f8fb', line: '#c7dae6', text: '#17283a', muted: '#4a5d6e',
    accent: '#25628f', onAccent: '#ffffff', soft: '#d3e6f3' },
  { id: 'sage', label: 'Sage', scheme: 'light',
    page: '#e6eedd', card: '#f4f8ef', line: '#cbdbbb', text: '#1d2a18', muted: '#4c5c43',
    accent: '#3c6a31', onAccent: '#ffffff', soft: '#d9e9c8' },
  { id: 'rose', label: 'Rose', scheme: 'light',
    page: '#f6e5e7', card: '#fcf4f5', line: '#ebc9cf', text: '#351d22', muted: '#6c4a51',
    accent: '#a1344d', onAccent: '#ffffff', soft: '#f7d3da' },
  { id: 'lavender', label: 'Lavender', scheme: 'light',
    page: '#ebe5f6', card: '#f8f5fc', line: '#d6cae9', text: '#251c36', muted: '#594d6c',
    accent: '#66479a', onAccent: '#ffffff', soft: '#e2d6f5' },
  { id: 'midnight', label: 'Midnight', scheme: 'dark',
    page: '#0f1622', card: '#162030', line: '#2a3a52', text: '#e9eff8', muted: '#a6b3c7',
    accent: '#7fb2e8', onAccent: '#0f1622', soft: '#1f3552' },
];

export const DEFAULT_THEME = 'paper';

/** The theme with this id, or Paper for anything else (a theme since removed, say). */
export function themeFor(id) {
  return THEMES.find((t) => t.id === id) || THEMES[0];
}

export function isTheme(id) {
  return THEMES.some((t) => t.id === id);
}
