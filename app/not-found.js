import Link from 'next/link';
import BrandMark from '@/components/BrandMark';

/*
 * An address that is not a page: a mistyped link, or one to something that has
 * moved. Drawn in the same card as the error screen (components/ErrorScreen),
 * so it is still Wander, in the reader's own light or dark, rather than Next's
 * bare default. Trips and guides that are not found have their own messages.
 */
export const metadata = { title: 'Page not found — Wander' };

export default function NotFound() {
  return (
    <div className="gate">
      <div className="gate-card card">
        <div className="brand">
          <BrandMark />
          <h1>Wander</h1>
        </div>
        <p className="small" style={{ marginTop: 0 }}>There is no page at this address.</p>
        <p className="small muted">
          The link may be mistyped, or what it pointed to has moved.
        </p>
        <div className="chiprow">
          <Link className="btn primary" href="/trips">Your trips</Link>
          <Link className="btn" href="/">Home</Link>
        </div>
      </div>
    </div>
  );
}
