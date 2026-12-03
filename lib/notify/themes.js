/*
 * The briefing email's colours, one set per theme, chosen in Settings →
 * Notifications (notification_settings.email_theme).
 *
 * Paper and Night are the app's own light and dark (app/globals.css). Sky,
 * Sage, Rose and Lavender take the planning desk's paper colours as their
 * tint, and Midnight is a dark blue. An email is read on any screen in any
 * light, so each one keeps text at 7:1 or better against everything it sits
 * on, quieter text and the button's label at 4.5:1, and the accent (the
 * outlined buttons' words) at 4.5:1 against the card (tests/notify.test.mjs
 * checks all of it).
 *
 * `dark` is what a light theme turns into when the mail app is in dark mode
 * (lib/notify/email.js, darkStyles), held to the same contrast: Paper's is
 * Night, Sky's is Midnight, and the others are their own tint at night. A
 * mail app left to darken a light email itself makes mud of a tint (Outlook
 * did, grey on grey). Night and Midnight are dark already and stay as they
 * are.
 *
 * scheme says which way round a theme's own colours are.
 */
const NIGHT = {
  page: '#181612', card: '#201d18', line: '#3d372e', text: '#f4eee3', muted: '#b9ae9f',
  accent: '#d47a5e', onAccent: '#181612', soft: '#482c24',
};
const MIDNIGHT = {
  page: '#0f1622', card: '#162030', line: '#2a3a52', text: '#e9eff8', muted: '#a6b3c7',
  accent: '#7fb2e8', onAccent: '#0f1622', soft: '#1f3552',
};

export const THEMES = [
  { id: 'paper', label: 'Paper', scheme: 'light',
    page: '#f0ece5', card: '#f7f4ee', line: '#ddd2c0', text: '#29231d', muted: '#60594f',
    accent: '#a34f35', onAccent: '#ffffff', soft: '#f2ddd3',
    dark: NIGHT },
  { id: 'night', label: 'Night', scheme: 'dark', ...NIGHT },
  { id: 'sky', label: 'Sky', scheme: 'light',
    page: '#e3eef5', card: '#f3f8fb', line: '#c7dae6', text: '#17283a', muted: '#4a5d6e',
    accent: '#25628f', onAccent: '#ffffff', soft: '#d3e6f3',
    dark: MIDNIGHT },
  { id: 'sage', label: 'Sage', scheme: 'light',
    page: '#e6eedd', card: '#f4f8ef', line: '#cbdbbb', text: '#1d2a18', muted: '#4c5c43',
    accent: '#3c6a31', onAccent: '#ffffff', soft: '#d9e9c8',
    dark: { page: '#11170e', card: '#182014', line: '#33442b', text: '#edf3e6', muted: '#b0bfa5',
      accent: '#8fc47f', onAccent: '#11170e', soft: '#26391e' } },
  { id: 'rose', label: 'Rose', scheme: 'light',
    page: '#f6e5e7', card: '#fcf4f5', line: '#ebc9cf', text: '#351d22', muted: '#6c4a51',
    accent: '#a1344d', onAccent: '#ffffff', soft: '#f7d3da',
    dark: { page: '#1b1114', card: '#24171b', line: '#4a2d34', text: '#f8ecee', muted: '#cbaeb5',
      accent: '#ef8fa5', onAccent: '#1b1114', soft: '#45232c' } },
  { id: 'lavender', label: 'Lavender', scheme: 'light',
    page: '#ebe5f6', card: '#f8f5fc', line: '#d6cae9', text: '#251c36', muted: '#594d6c',
    accent: '#66479a', onAccent: '#ffffff', soft: '#e2d6f5',
    dark: { page: '#15111d', card: '#1d1828', line: '#3a3050', text: '#f0ebf8', muted: '#bcb0cd',
      accent: '#b49be6', onAccent: '#15111d', soft: '#30264a' } },
  { id: 'midnight', label: 'Midnight', scheme: 'dark', ...MIDNIGHT },
];

export const DEFAULT_THEME = 'paper';

/** The theme with this id, or Paper for anything else (a theme since removed, say). */
export function themeFor(id) {
  return THEMES.find((t) => t.id === id) || THEMES[0];
}

export function isTheme(id) {
  return THEMES.some((t) => t.id === id);
}
