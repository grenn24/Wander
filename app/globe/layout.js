import AppProvider from '@/components/AppProvider';

export const metadata = { title: 'Your globe — Wander' };

export default function GlobeLayout({ children }) {
  return <AppProvider>{children}</AppProvider>;
}
