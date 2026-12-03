import Link from 'next/link';
import LegalPage from '@/components/LegalPage';

/* Where deleting an account lands (components/DeleteAccount.jsx), signed out:
   what happened, in the frame the legal pages use, as a page of record. */
export const metadata = {
  title: 'Account deleted — Wander',
  robots: { index: false },
};

export default function Goodbye() {
  return (
    <LegalPage title="Your account is deleted">
      <p>
        Trips only you were on have gone, with everything in them. Trips you shared stay with
        the people on them, and whoever joined each one first now owns it.
      </p>
      <p>
        Your saved places, favourites and Assistant chats have gone as well. If you had
        connected Google Calendar, Google has been told to forget that permission. Trips downloaded
        for offline use in this browser have been cleared; a copy downloaded on another device
        stays there until that browser&rsquo;s data is cleared.
      </p>
      <p>
        Thank you for planning with Wander. <Link href="/">Back to the front page</Link>
      </p>
    </LegalPage>
  );
}
