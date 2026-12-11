import AppProvider from '@/components/AppProvider';

// The trip pages under this one name the tab after the trip itself, once it
// has loaded (app/trips/[id]/layout.js).
export const metadata = { title: 'Your trips — Wander' };

export default function TripsLayout({ children }) {
  return <AppProvider>{children}</AppProvider>;
}
