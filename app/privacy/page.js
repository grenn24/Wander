import LegalPage from '@/components/LegalPage';

/* Google's reviewer opens this from the consent screen, so it has to be
   reachable, indexable and signed out. */
export const metadata = {
  title: 'Privacy Policy — Wander',
  description: 'What Wander stores, who it sends it to, and how to get rid of it.',
};

const CONTACT = 'hoodiheng@gmail.com';

export default function Privacy() {
  return (
    <LegalPage title="Privacy Policy" updated="5 December 2026">
      <p>
        Wander is a travel itinerary planner. This policy describes what it stores, what it
        sends elsewhere, and how to have it deleted. It is written to be read rather than
        skimmed, so it is specific about the parts that matter.
      </p>

      <h2>What Wander stores</h2>
      <ul>
        <li>
          <b>Your account.</b> The email address you sign in with, and a display name. If you
          sign in with Google, the email address and name Google gives us. Passwords are
          handled by our authentication provider and are never visible to us. If you set them
          in Settings, the town and airports your trips start from and the currency new trips
          start in.
        </li>
        <li>
          <b>Your trips.</b> Everything you put in them: trip names, destinations, dates,
          budgets and notes; activities with their times, places, coordinates, costs, booking
          references and notes; packing lists; and the requests and answers in that trip's
          Wander conversation.
        </li>
        <li>
          <b>Who you share a trip with.</b> The display name and email address of each person
          on a shared trip, so members can see who else is on it.
        </li>
        <li>
          <b>Places on your globe.</b> Places you save as somewhere you have been or want to
          go: the name, address and coordinates, and the guide it came from if it did. Only
          you can see them.
        </li>
        <li>
          <b>Email notifications, only if you turn them on.</b> When the daily briefing comes
          and what is in it, the address you confirmed for it, and a record of each email sent
          (what kind, for which trip and day, and whether it went). Every email has a link
          that stops them; so does Settings.
        </li>
        <li>
          <b>Google Calendar access, only if you connect it.</b> See the section below.
        </li>
        <li>
          <b>Gmail access, only if you connect it.</b> See the section below.
        </li>
        <li>
          <b>Offline downloads, only when you request them.</b> The itinerary, addresses,
          booking references, notes and packing list are saved in this browser on your device.
          Anyone who can use that browser can read them without signing in again. They are
          snapshots: later changes and access removals cannot reach a device while it is offline.
          Remove a copy in the trip’s Offline settings or sign out of Wander to clear this
          browser’s downloads.
        </li>
      </ul>

      <h2>What Wander does not store</h2>
      <ul>
        <li>
          <b>Pictures you attach when planning.</b> They stay in your browser, are sent once
          to be read, and are never written to our database.
        </li>
        <li>
          <b>Your location.</b> The route screen asks your browser for it to measure the way
          to a place. It is used for that request and not kept.
        </li>
        <li>
          <b>Advertising or analytics data.</b> There are no advertising cookies, no trackers
          and no analytics service. Your browser keeps your sign-in token, display preferences
          and any trips you explicitly download for offline access.
        </li>
      </ul>

      <h2>Google Calendar</h2>
      <p>
        Connecting a calendar is optional, is never part of signing in, and can be undone at
        any time. If you connect one, Wander asks Google for two permissions:
      </p>
      <ul>
        <li>
          <b>Read your calendar</b> (<code>calendar.readonly</code>) — so it can show what you
          already have on during a trip and plan around it.
        </li>
        <li>
          <b>Manage events</b> (<code>calendar.events</code>) — so it can add your trip to your
          calendar when you ask, update those events when the trip changes, and remove them
          again when you ask it to.
        </li>
      </ul>
      <p>
        <b>Only a trip&rsquo;s own dates are ever read.</b> Every request is bounded by the start
        and end date of the trip you are looking at; Wander never asks for your calendar in
        general. From each event it reads the title, the start and end, the location and the
        description, and nothing else. Events that Wander itself wrote are filtered out of
        what it reads back.
      </p>
      <p>
        <b>Calendar entries are sent to our planning provider</b> (OpenAI) when you use a
        feature that plans around them — creating a trip, asking for suggestions for a day, or
        asking the command bar or the trip Assistant to change something. That is how the wedding in your calendar
        ends up in your itinerary with its real address. If you would rather that did not
        happen, do not connect a calendar.
      </p>
      <p>
        <b>Writing is limited to events Wander created.</b> Every event it adds carries a
        hidden marker naming the trip it came from. It only ever updates or deletes events
        carrying that marker; it does not touch anything else in your calendar.
      </p>
      <p>
        The access it holds is a refresh token stored on our server, in a table that no user
        account can read — not even yours. It never returns to your browser after the moment
        Google issues it. Disconnecting deletes it and revokes it at Google in the same step,
        unless Gmail is still connected (see below).
      </p>
      <h2>Gmail</h2>
      <p>
        Connecting Gmail is optional, separate from signing in, and can be undone at any time.
        If you connect it, Wander asks Google for one permission:{' '}
        <b>Read your email</b> (<code>gmail.readonly</code>) — so the trip Assistant can find a
        booking, ticket or confirmation in your inbox when you ask it about one.
      </p>
      <p>
        <b>Only when you ask, and only what it needs.</b> Gmail is searched only while the
        Assistant answers a question of yours, at most three searches per answer, and only
        your own inbox — never that of anyone else on the trip. Each search reads at most five
        emails: the sender, date, subject, the names of attachments (not their
        contents) and the first few thousand characters of the text. Wander cannot send,
        change or delete email.
      </p>
      <p>
        <b>Emails it reads are sent to our planning provider</b> (OpenAI) to write that one
        answer. Wander does not store them. What the Assistant writes from them is saved in
        that conversation, which only you can see, together with the subjects of the emails it
        read.
      </p>
      <p>
        Gmail and Google Calendar share one Google permission, held as described above, and
        Google can only revoke it as a whole. So you can disconnect either one on its own:
        Wander stops using it straight away and does not use it again unless you connect it
        again, while the other keeps working. Your Google Account goes on listing the
        permission until the second one is disconnected too; then it is deleted and revoked at
        Google. Removing Wander in your Google Account&rsquo;s security settings ends both at
        any time.
      </p>

      <p>
        Wander&rsquo;s use and transfer of information received from Google APIs to any other
        app adheres to the{' '}
        <a href="https://developers.google.com/terms/api-services-user-data-policy"
          target="_blank" rel="noreferrer">Google API Services User Data Policy</a>, including
        the Limited Use requirements. Google user data is never sold, never used for
        advertising, and never used to train any model.
      </p>

      <h2>Who else sees your data</h2>
      <p>
        Wander has no employees reading your trips and sells nothing to anyone. It does rely
        on these services to work:
      </p>
      <ul>
        <li>
          <b>Supabase</b> — stores the database and runs sign-in.
        </li>
        <li>
          <b>Vercel</b> — hosts the application.
        </li>
        <li>
          <b>OpenAI</b> — turns your requests into plans. It receives what you type or attach,
          recent Wander conversation for that trip, the trip and its activities when you ask
          for a change, calendar entries within the trip&rsquo;s dates when a calendar is
          connected, and the emails the trip Assistant reads when Gmail is connected and you
          ask it about something in your inbox. It does not receive your account, or your email
          address unless it is written in an email the Assistant reads.
        </li>
        <li>
          <b>Resend</b> — delivers Wander&rsquo;s emails, only if you turn them on. It receives
          your email address and the email itself: the day&rsquo;s plan for that trip.
        </li>
        <li>
          <b>Open-Meteo</b> — the weather in the daily briefing. It receives the coordinates of
          the day&rsquo;s first stop and the date, not who you are.
        </li>
        <li>
          <b>SerpApi</b> — looks up flights on Google Flights when the planner adds them to a
          trip. It receives the airports and dates, not who you are.
        </li>
        <li>
          <b>Google Maps Platform</b> — draws maps, searches for places, supplies place photos,
          ratings and reviews, and works out routes. It receives the place names you search
          for and the coordinates being shown.
        </li>
        <li>
          <b>Unsplash</b> and <b>Wikimedia Commons</b> — serve the photographs in guides.
          Your browser requests each photograph from whichever of the two it came from when
          a guide page shows it.
        </li>
        <li>
          <b>YouTube</b> — only when you press play on a guide&rsquo;s video. Until then only
          a still image is shown; pressing play loads YouTube&rsquo;s privacy-enhanced player,
          and YouTube then receives that request.
        </li>
      </ul>

      <h2>Deleting things</h2>
      <ul>
        <li><b>An activity</b> — delete it in the app; it goes immediately.
        </li>
        <li><b>A trip</b> — delete it in Trip settings. It disappears for everyone on it at
          once. What was in it is kept, out of sight, until its owner deletes their account,
          when it is erased for good.
        </li>
        <li><b>A place on your globe</b> — select it on the globe and remove it.
        </li>
        <li><b>The calendar and Gmail connections</b> — Settings → Disconnect on each. Wander
          stops using that one straight away; once neither is connected, the stored permission
          is deleted and revoked at Google. Events Wander already wrote to your calendar stay
          there until you delete them in Google Calendar.
        </li>
        <li><b>Your whole account</b> — Settings → Delete account. It happens at once. Trips
          only you are on are erased with everything in them, along with your saved places,
          favourites, Assistant chats and the calendar connection, which is also revoked at
          Google. A trip you share stays with the people on it: whoever joined it first becomes
          its owner, and what you added to it stays part of the trip. Signing out as it
          finishes clears that browser&rsquo;s offline copies; a copy downloaded on another
          device stays there until that browser&rsquo;s data is cleared.
        </li>
      </ul>

      <h2>Children</h2>
      <p>Wander is not intended for children under 13, and accounts are not knowingly created for them.</p>

      <h2>Changes</h2>
      <p>
        If this policy changes in a way that affects what happens to your data, the date at the
        top changes with it.
      </p>

      <h2>Contact</h2>
      <p>
        Questions about this policy or your data: <a href={`mailto:${CONTACT}`}>{CONTACT}</a>.
      </p>
    </LegalPage>
  );
}
