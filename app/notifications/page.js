import LegalPage from '@/components/LegalPage';
import NotifyLink from '@/components/NotifyLink';

/*
 * Where the links in Wander's emails land: confirming the address, or
 * stopping the emails. Readable signed out, in the frame the legal pages use,
 * since the person may open it on a phone that has never signed in.
 *
 * Opening the page changes nothing; its button does (app/api/notify/link).
 * Mail scanners open every link in an email, and must not be able to confirm
 * or unsubscribe anyone by doing so.
 */
export const metadata = {
  title: 'Email notifications — Wander',
  robots: { index: false },
};

export default async function Notifications({ searchParams }) {
  const q = await searchParams;
  const confirm = typeof q.confirm === 'string' ? q.confirm : '';
  const unsubscribe = typeof q.unsubscribe === 'string' ? q.unsubscribe : '';
  const action = confirm ? 'confirm' : unsubscribe ? 'unsubscribe' : '';
  const title = action === 'confirm' ? 'Turn on email notifications'
    : action === 'unsubscribe' ? 'Stop email notifications' : 'Email notifications';
  return (
    <LegalPage title={title}>
      <NotifyLink action={action} token={confirm || unsubscribe} />
    </LegalPage>
  );
}
