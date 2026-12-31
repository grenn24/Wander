# Wander — handover

Everything a new agent needs before touching this repo. Read it once, in full,
before the first edit.

---

## 1. What this is

**Wander** — a travel itinerary planner. Next.js 15 (App Router, JavaScript, no
TypeScript), Supabase (Postgres + Auth + Realtime), deployed on Vercel. Google
Maps/Places/Routes for anything geographic, OpenAI for anything generative.

- Prod: <https://wander-travel-itinerary-planner.vercel.app>
- **Pushing to `main` deploys live.** There is no staging.

Layout worth knowing:

| path | what lives there |
|---|---|
| `app/api/*` | route handlers — every OpenAI and Google call is server-side |
| `lib/ai.js` | model/effort routing, the strict-JSON helper `askJson` |
| `lib/googleCal.js`, `lib/supabaseServer.js` | calendar + service-role access |
| `components/` | all UI, client components |
| `supabase/schema.sql` | the whole schema, idempotent |

---

## 2. How the owner wants you to work

- **Ship without asking.** Build, commit and push finished work to `main`
  automatically. Do not ask for permission to commit. Do not ask "shall I
  proceed".
- **Build before every commit.** `npm run build` must pass.
- **Say what you could not verify.** They would rather hear "this path is
  untested because I cannot sign in" than a confident claim.
- **Push back when they are wrong**, with evidence. They respond well to it and
  badly to agreement they did not earn.

### The procedure that keeps biting

**Stop the dev server before running `npm run build`.** Running a production
build while `next dev` is up corrupts `.next` and produces phantom 404s,
"Cannot find module './vendor-chunks/...'", and bogus prerender errors on
`/404`. The previous agent did this four times and wasted an hour each time.

```
stop dev  →  npm run build  →  commit + push  →  start dev again
```

If it happens anyway: `rm -rf .next`, then restart dev.

### Git

Pushes fail with a certificate error unless git uses the Windows cert store.
If a push fails on SSL, that is the cause.

**Vercel builds a commit once.** A commit already built as a Preview (its
branch was pushed first) gets no Production deployment when `main` is then
fast-forwarded to it: on 13 December 2026 `main` sat on `29358d8` for hours
while production still served the commit before. Push `main` first, or check
that the commit shows a `Production` deployment
(`gh api "repos/grenn24/Wander/deployments?per_page=5"`). If it has none,
promote its Preview in Vercel or put the next real commit on `main`.

---

## 3. Hard-won lessons — read these before debugging anything

Trip management is unified in the Edit trip dialog: Details, Travellers,
Offline and Calendar. The trip header has a separate edit control; its account
menu contains account actions only. Legacy /settings and /people URLs open the
same dialog over the itinerary and return there on close. New-trip forms and
quick edits from the trip list still use the basic TripModal fields. Draft
details survive tab changes; sharing/offline/calendar actions use saved data.

A trip's cover (`trip.cover_path` / `cover_ref`, resolved by `coverURL` in
`lib/tripCover.js`) is drawn across the head of the itinerary by
`components/TripHero.jsx`, with the trip name laid over a dark scrim so any
uploaded photo stays readable. The whole frame opens the cover in the shared
`Lightbox` (`coverPhoto` in `lib/tripCover.js` shapes it for the viewer). No
cover, or one that fails to load (`heroCoverURL`), falls back to the plain
heading. The Edit trip dialog saves
covers as you go, so it reports them through `onCover` and the page takes them
at once; do not wait for Save or the realtime refresh. Replacing a cover
(upload or redraw) deliberately leaves the old file in the `trip-covers` bucket
— the owner wants every cover a trip has had to stay visible there — so only the
trip's `cover_path` moves. Files are deleted only by the Remove button: deleting
a trip is a soft delete (below) and leaves all its covers where they are.

Mobile session recovery lives in `lib/sessionRecovery.js`. AppProvider restores
on visibility, pageshow, focus and reconnect without remounting ready editors.
Trip reads check the session first and replay once after a rejected JWT; never
wrap mutations with this helper. Failed trip views offer Retry and retry after
a restoration attempt. Token-refresh events alone must not retrigger failed
loads, or a persistent rejection can loop. Network errors must not sign users
out or clear offline downloads. Keep auth consumers outside the SDK callback
lock. Regression coverage is in `tests/session-recovery.test.mjs`.

Transit in Japan does not come from Google, whose Routes API has none there.
`/api/routes` sends it to `lib/railTransit.js`: real timetables where they
are open (`lib/timetableRegions.js`: greater Tokyo, complete; ten open GTFS
feeds outside it, partial, so used only when not clearly slower than the
model), the
rest of the country from a model of every line (`lib/railModel.js`), and
Google for everything else. In `lib/travel.js`, `canRoute` still means "Google can";
`canAsk` adds the gaps the app fills itself, and the client sends
`google: false` for those so they never cost a Google call. Answers carry
`source: 'timetable'` or `'model'`; a model answer is an estimate (`~`) whose
line is still drawn, and the tooltips and footnotes read the source. The
model's speeds (`PACE`) are fitted to Tokyo's timetables by
`scripts/transit/calibrate.mjs`, and `tests/railModel.test.mjs` fails if they
drift apart. Rebuilding is in the README, "Train times in Japan".

What the app knows *about* railways (operators, their names in each data
source, marks, colours, logos, fares by distance, transfer discounts; lines'
codes and colours; each country's currency, time zone and card) is data in
`data/transit/registry/<country>.json`, read by `lib/registry.js`. Don't put
an operator's name, a line code or a fare in code: add it to the country's
file. The README section "The registry" says how to add a line, an operator
or a country.

These are the recurring bug classes in this codebase. Most "the model is being
stupid" reports turned out to be one of them.

1. **A model with no field for a fact will put the fact in prose.** The single
   biggest source of complaints. A flight arrived titled
   `Flight: SIN (T2) → KUL (T1), MH 616 (confirmed)` because the schema had
   `title` and no `code`, `from`, `from_terminal`. Asked to change a subtype
   with no `subtype` field, the model wrote *notes about* subtypes. **Before
   blaming the prompt, check the schema can express the answer.**

2. **Prompt rules are not enough on their own.** Where correctness matters,
   follow the instruction with deterministic repair. `app/api/plan/route.js`
   has a `corrector()` that puts calendar titles and addresses back verbatim,
   because "use them exactly" was read as leave to annotate.

3. **The trip editor has a whitelist sanitiser** (`cleanEdits` in
   `lib/tripEdits.js`, behind `/api/command` and the Assistant). A new operation
   field must be added to its schema, the sanitiser, the `expand()` bulk path
   and `applyChanges` in `lib/tripChanges.js`, or it silently vanishes; missing
   the sanitiser looks exactly like the model ignoring the request. A new
   *details* field (a journey's or a stay's) is one line in `lib/transport.js`
   or `lib/lodging.js`: every writer's schema and sanitiser come from
   `lib/entryShape.js`.

4. **`backdrop-filter` creates a containing block for `position: fixed`.** Any
   fixed overlay inside a glass surface must be portalled to `document.body`.
   This has caused at least four separate bugs.

5. **Postgres returns `time` columns as `"09:00:00"`, not `"09:00"`.** Appending
   seconds gave `2026-10-28T09:00:00:00` and Google rejected every timed event.

6. **One-shot effects must not claim before they can act.** Setting a
   `hasRun` ref and then bailing on a guard means the work never happens —
   React StrictMode double-invokes in dev and hides it. Bit twice.

7. **Google Places field masks decide the billing tier.** `reviews` puts the
   call in the top tier, so `rating`, `phone` and `website` ride along free.
   Photo *references* are free with a search; each photo *drawn* is a billed
   fetch, and references carry a per-response token so they are not stable ids.

8. **The map is raster.** `NEXT_PUBLIC_MAPS_MAP_ID` is unset, so it falls back
   to `DEMO_MAP_ID` and `setHeading` is silently ignored. Compass rotation in
   Traveller mode is written and dormant; it needs a vector Map ID.
   The Map page also offers optional photorealistic 3D using the independent
   `maps3d` renderer. See `docs/3d-maps.md` for scope, billing and validation.
   It does not change Traveller navigation or activity-editor maps.

9. **Things that arrive after the page.** The server cannot see the session
   (Supabase keeps it in localStorage) or the reader's clock, so anything drawn
   from them shows up only once the bundle has run: a control from nowhere, a
   card that drops in, a bar that jumps. Read what the server sends against what
   the page ends up with. Draw both states and pick one with CSS, or decide
   before the first paint with a tiny inline script — the landing page's
   account control does both (`lib/accountHint.js`, `data-account` on
   `<html>`). Never send content hidden for a script to reveal: `opacity: 0`
   from the server meant a slow phone showed a bare nav bar and nothing else.
   And never read the SDK's `session: null` as "signed out". With an expired
   token and a refresh that fails it says exactly that (`getSession` with an
   `error`, `INITIAL_SESSION` with null), which is how a signed-in visitor once
   got "Open Wander" 26 seconds after the page loaded. Storage is the truth:
   the SDK removes a session the server rejects and leaves one it could not
   reach.

---

**Email notifications** (Settings → Notifications; `lib/notify/`, `app/api/notify/`).
A daily briefing per trip day, opt-in, on the day or the day before, at any minute
on the clock where that day is (the first flight's departure zone, else
`trips.timezone`, else the zone saved when the person turned it on; with none
the day is skipped, never guessed). The clock is the database's: pg_cron calls
`/api/notify/tick` every 15 minutes with `CRON_SECRET` (Vercel Hobby crons run
once a day), and the route fails closed without a secret of 16+ characters.
`notification_settings` and `notification_log` are server-only (RLS, no
policies) so no browser can mark an address confirmed; an address is confirmed
by a link (or by Google, for a Google sign-in) before anything else is sent to
it. Links that act without signing in (confirm, unsubscribe) only act on POST:
mail scanners open every link. Each email is claimed in the log by its key
before it is sent and the key goes to Resend as its idempotency key. The tick
runs as the service role, so it filters `trips.deleted_at` and
`trip_members.archived_at` itself, and `trip_members.notify` is the per-trip
mute. Locally, with no Resend key, `MAILPIT_URL=http://127.0.0.1:56324` sends to
the local stack's Mailpit instead. Briefings are built with the itinerary's own
`itineraryEntries` and `groupDay`, so checkout mornings are in them. The
email's colours are a theme from `lib/notify/themes.js` (Paper, the default,
and Night are the app's light and dark), and `lib/notify/render.js` turns
settings into the email for both the send and the Settings preview, which runs
it in the browser on every change, so the preview is the email. Its links
are buttons, not links in the text (the owner's call), and stay in Wander: a
stop opens in the itinerary and on Wander's own map (both take
`?focus=<activity id>`), never Google Maps; only Flight status leaves. The
packing list shows as checkboxes, packed ones ticked; the trip's own notes
(`trips.notes`, Markdown drawn by `notesHtml`) are a section of their own, but
never a reason to send.
Pictures: the trip's cover across the top (else the day's first place
photograph) and each stop's own beside it, cut to exact sizes by
`/api/notify/picture` with sharp (mail apps can't crop; `lib/notify/pictures.js`
has the fixed sizes, so the CDN caches one URL per picture). Dark mode: every
coloured element carries a role class (`w-tx`, `w-cd`, …), and each light theme
has a `dark` palette that two `<style>` blocks apply, one for
`prefers-color-scheme` (Apple Mail) and one for Outlook's `[data-ogsc]` /
`[data-ogsb]` markers. The Outlook rules have not taken yet: new Outlook still
repaints Sage in its own olive, so Night and Midnight are the dark-mode-safe
themes until that is diagnosed. The Settings preview has a Light/Dark mode
switch. Trip settings → Notifications (`components/TripNotifications.jsx`)
holds only what is the trip's: one switch for whether its briefing comes to you
(`trip_members.notify`). The account's day and time are shown read-only, with a
button to Settings. The owner's rule is that trip settings never change account
settings. Both places share `lib/notify/client.js` and tell each other over a
BroadcastChannel named `wander-notify`, so the trip's switch turned in one shows
at once in the other.

---

## 4. What you cannot verify, and why

- **Use visible browser tests.** The owner has authorised seeding a dedicated
  local tester account and trips for authenticated E2E checks. Never use their
  real trips as test data. Keep the test tab visible and mark it as a deliverable
  so they can inspect it afterwards. A local-only Notes E2E Tester account and
  an `E2E — notes autosave` trip were created for the notes regression checks.
- **Workarounds that do work:** call the API routes directly with `fetch` from
  the browser console; render real markup against the real stylesheet to check
  CSS; query the local database directly.
- **The desktop app's Browser pane can be hidden**, and then screenshots and
  clicks time out. A scratch Chrome DevTools driver works instead — Node 22 has
  a global `WebSocket`: launch `C:/Program Files/Google/Chrome/Application/chrome.exe`
  with `--headless=new --remote-debugging-port=…`, emulate with `Emulation.*`
  (device, colour scheme, reduced motion, CPU and network throttling), inject a
  probe before the page's own scripts with `Page.addScriptToEvaluateOnNewDocument`,
  and seed a signed-in session into localStorage the same way. Blocking
  `/_next/static/*` shows the frame a visitor gets before hydration.
- **Local Supabase runs in Docker**: `docker exec supabase_db_wander-planner
  psql -U postgres -d postgres -c "..."`. The local database has test data,
  including a demo trip `01b42f44-8000-4b6b-81b0-78bfe48bb37b` ("Hakone &
  Kyoto"). Clean up temporary rows; reusable fixtures must stay under a
  dedicated tester account.
- **Where the machine-local things live** (none of it is committed; `tmp/` is gone and is
  gitignored, so do not keep anything you need there):
  - `.env.e2e.local` — the local test account's login (see section above).
  - `.local/bin/supabase.exe` — the Supabase CLI (v2.115.0). It is not on PATH or in
    `node_modules`, so run it by path from the repo root: `./.local/bin/supabase.exe status`.
  - `.local/art-sources/` — lossless PNG originals of `public/artwork/*.webp`.
  - `tools/dev-clean-env.mjs` — `next dev` with the stale Windows `OPENAI_API_KEY` removed
    for that one process.
  - `scripts/e2e/seed-travel-tester.mjs` — one-shot fixture seeder for the test trip.
  - `output/group-XX-seminar-src/` — build scripts and notes for the CS3216 seminar deck
    (the finished decks are beside it in `output/`). Not part of Wander.

---

## 5. Secrets and safety

- **Never print `.env` or `.env.local` contents.** Mask with
  `sed 's/=.*/=<set>/'` when you need to see which keys exist.
- **Never accept an API key pasted into chat.** Tell the owner to put it in
  `.env.local` and Vercel themselves.
- An OpenAI API key leaked in an early session. The owner rotated it on 29
  November 2026; the leaked key no longer works. No reminder needed.
- `SUPABASE_SERVICE_ROLE_KEY` bypasses row-level security. Server-only, never
  `NEXT_PUBLIC_`.

---

## 6. Schema changes

**Always announce them.** Prod is a separate Supabase database the owner updates
by hand from the dashboard; a schema edit that is not flagged becomes a
production error days later. `supabase/schema.sql` is fully idempotent, so the
whole file can be re-run safely — but note that the Supabase SQL editor runs a
paste as **one transaction**, so one failing statement rolls back the lot.

**Deleting a trip is a soft delete.** `trips.deleted_at` is set by
`public.delete_trip(p_trip)` (owner only, `security definer`) and by nothing
else; the app calls it with `supabase.rpc('delete_trip', { p_trip })` from the
trips list, the trip's Settings tab and a cancelled AI plan. A trip with
`deleted_at` set is invisible: `trips_select`, `is_trip_member` and
`is_trip_owner` all skip it, which also closes its activities, packing, desk,
messages and both storage buckets, and `join_trip_by_code` refuses its share
code. Nothing is removed — rows, covers and members all stay.

- **No hard delete from the app.** `DELETE` is revoked on `public.trips` and the
  `trips_delete` policy is gone, so `supabase.from('trips').delete()` is a
  permission error. Do not re-add either; do not put `delete` back in the grant
  in `schema.sql`. The service role, the SQL editor and removing an auth user
  (`trips.owner_id … on delete cascade`) can still remove rows.
- **A plain UPDATE cannot set `deleted_at`.** Postgres checks an updated row
  against the SELECT policy, so a policy that hides deleted rows also forbids
  the update that deletes one — hence the function.
- **There is no way to see or restore a deleted trip yet**; the rows are
  invisible to every client. Restoring needs its own `security definer` function
  (and a listing one), for the same reason.
- `tests/soft-delete-trips.integration.sql` covers it; run it as its header says.

---

## 7. Outstanding — owner's side, not yours

| item | state |
|---|---|
| Rotate the leaked OpenAI key | done (29 November 2026) |
| `SUPABASE_SERVICE_ROLE_KEY` in `.env.local` + Vercel | set in `.env.local` to the local stack's key (29 November 2026); Vercel not checked |
| `GOOGLE_SITE_VERIFICATION` | placeholder |
| Contact email in `app/privacy/page.js` and `app/terms/page.js` | `REPLACE_WITH_YOUR_CONTACT_EMAIL` |
| Google OAuth verification | **rejected** — `vercel.app` cannot be verified as owned. Needs a custom domain, or stay in Testing mode (refresh tokens then expire every 7 days) |
| Vector Map ID for compass rotation | optional |
| `SERPAPI_API_KEY` in `.env.local` + Vercel (flights and hotels on planned trips) | set in `.env.local` (29 November 2026); Vercel not checked |
| Map bookmarks: `supabase/migrations/20261204090000_trip_bookmarks.sql` on prod (two tables, RLS, realtime) | not done (4 December 2026). Until then the map's Filter works but offers no bookmarks: TripProvider reads the missing tables as "not there" (PGRST205) and hides the Bookmark buttons |
| Email notifications: `supabase/migrations/20261203100000_email_notifications.sql` on prod; `wander.hoodiheng.com` verified in Resend; `RESEND_API_KEY`, `MAIL_FROM`, `CRON_SECRET` in Vercel; pg_cron + pg_net enabled, the Vault secret made and `supabase/notify-cron.sql` run | not done (3 December 2026). Until then Settings → Notifications says "Not available yet" |

---

## 8. Where the AI work stands

`lib/ai.js` routes each task to a model tier and an effort. `plan`, `command`
and `ask` use `gpt-5.5` at low effort, the trip Assistant (`tripAsk`) at medium;
the quick tasks use `gpt-5.4-mini` (`OPENAI_MODEL`
overrides it); the packing list uses `gpt-5.4-nano`. Chosen by measurement on
22 November 2026 — the evidence is in the comments on each task. The least
effort is "minimal" on gpt-5 / 5-mini / 5-nano and "none" on every later
model, and each refuses the other's word; `effortFor` picks the right one for
whichever model is called, so write `none` in `TASKS`. The guide service (`scripts/guides`) uses `gpt-5.5` at high
effort through the Responses API with web search.

Every call is **single-shot structured output** — a strict JSON schema, one
request, deterministic post-processing. There is no tool-use loop of our own
anywhere, and that is deliberate: it keeps the app streamable, cheap and
debuggable.

**The one exception is the trip Assistant** (`/trips/<id>/assistant`, the tab a
trip opens on — `TRIP_HOME` / `tripHome()` in `lib/icons.js`, used by the trips
list, share links, a new plan and the globe; `components/TripAsk.jsx`, `app/api/trips/ask/route.js`, pure parts in
`lib/tripAsk.js`). It streams free Markdown, not JSON, from the Responses API
with OpenAI's *hosted* `web_search` tool — OpenAI runs the searches, so there is
still no loop on our side. The route reads the trip with the asker's own JWT
(`asUser`), never from the request, and answers NDJSON lines
(`text`, `status`, `source`, `done`, `error`, and `proposal` / `question` /
`proposal_error` for changes — below). While it works the page shows
what the search is doing (`components/AskSearch.jsx`): each query with the
sites it turned up, each page opened, each phrase looked for on one, folded
into "Searched the web · 2 searches" once the words start. The route asks for
`include: ['web_search_call.action.sources']` (asked again without it if a model
refuses it), `searchStep` turns each finished `web_search_call` into a
`status: 'searched'` line with `id`, `kind` (`search` / `open` / `find`),
`query`, `sites`, `found`, `url`, `pattern`, and `withStep` folds those into
the answer's `steps`, which are saved with the chat. Answers point back into the app two ways:
`[title](#stop-<token>)` links, where the token is a 6+ character prefix of the
activity id (`stopTokens`, stable when stops are added), and ` ```map ` blocks of
JSON naming stops by token and other places by name, which the page looks up
with `/api/places/search` — model coordinates are never read. The renderer is
`react-markdown` + `remark-gfm` with no raw HTML and no images. The thread lives
in `components/askThread.js` (a module store, so an answer keeps streaming
across tabs; mirrored to `sessionStorage` for reloads, cleared on sign-out).
Every finished answer is saved to `public.trip_chats`, one row per conversation
with its turns in `messages` jsonb, private to the person who had it (RLS:
`user_id = auth.uid()` and still a member). Saves are chained per trip so a
second answer updates the row the first made. A database without the table
(`42P01` / `PGRST205`) is not an error: chats just are not kept, as before.

Answers can also show places with Google's photos (` ```places ` blocks,
`parsePlacesSpec`, `components/AskPlaces.jsx`), found by name through
`components/askLookup.js` — the same once-per-session lookup the maps use.
(Not `askPlaces.js`: Windows' case-blind file system resolved `./AskPlaces` to
it and the page crashed.) A question can carry up to 4 photos (shrunk by
`lib/image.js`), 3 PDFs (2.5 MB each) or text files: `components/askAttach.js`
reads them, `cleanAttachments` in `lib/tripAsk.js` checks them again on the
server, and the route sends them as `input_image` / `input_file` /
`input_text`. Only names and a 240px thumbnail are saved with the chat; later
turns get `[Attached: …]` instead of the files. Everything together stays
under Vercel's 4.5 MB request limit (`MAX_ATTACHED_CHARS`). Word files are not
read yet. The microphone records with `MediaRecorder` and `/api/transcribe`
sends it to `gpt-4o-mini-transcribe` (60 an hour per person); the words land
in the box, unsent. The file name must match the audio type, or OpenAI cannot
decode it.

**After an answer, the box can offer the obvious next message** — "Check my
email for the return flight" after an answer that said to ask for that. Once
an answer is done (`wantsReply` in `lib/askReply.js`: finished, in words, and
no proposal, editor question or proposal error of its own), `askThread.js`
posts the question and answer to `/api/trips/ask/reply`, where the fast model
(`askReply`, no reasoning) returns one reply or `''`, and `cleanReply` drops
anything too long, formatted, or a copy of the question. It is the box's
placeholder (GrowArea's `fitPlaceholder` lets it wrap on a phone): the send
button sends it as it is, Tab, Right or the Tab chip (keyboards only) put it
in the box to edit, and typing replaces it. Enter on an empty box does not
send it. It lives on the page only: `keepable` strips `reply`, so saved chats
never carry one. Tests: `tests/ask-reply.test.mjs`.

**An email or message it writes is an editor in the answer** (23 December
2026). The model puts it in an ` ```email ` block (`To:`, `Cc:`, `Subject:`, a
blank line, the words) or a ` ```draft ` block (`Title:`, then the words): text,
not JSON, so it can be read while it streams. `lib/askDraft.js` finds, reads
and writes them; `components/AskDraft.jsx` draws the card, on the notes page's
own editor (`NotesEditor`, `compact`). Read-only until the answer is done, then
edited in place, copied (formatted and plain, `lib/draftText.js`), or opened in
Gmail or the mail app by a link. A link carries plain text and only so much of
it (Windows opens nothing past about 2,000 characters), so a long one leaves the
body out and copies it instead. **The answer is the one copy**: an edit is
written back into `message.content` (`withDraft`, `editDraft` in
`askThread.js`), so the saved chat, "Copy answer" and the model's next turn all
have it; `draftEdited` tells the model it was changed. No schema change. An
email written into the prose instead (every chat from before this, or an answer
that forgets the block) becomes one when it has a subject, a greeting and a
sign-off and the line before offers it to be sent; one the answer only quotes
stays words. Nothing can be sent from Wander (`gmail.readonly`), so the prompt
says so and `cleanReply` drops a suggested "Yes, send it". The trip context now
says who is asking, for the signature. Tests: `tests/ask-draft.test.mjs`. The
prompt has not been run against the live model: the card was checked in a
browser with a stand-in database and a canned stream.

**The Assistant changes the trip, through the command bar's editor.** It has
one function tool of our own, `change_trip({ instruction })`, beside the hosted
web search. The model calls it with one self-contained instruction (stops by
title and day, never by token), and after the answer finishes the route runs
that instruction through `proposeEdits` in `lib/tripEdits.js` — the same
schema, rules and sanitiser `/api/command` uses, on the trip just read with the
asker's JWT, with their calendar — and streams the result as a `proposal`
(summary + ops), a `question` the editor needs answered, or a
`proposal_error`. The tool's result is never sent back to the model: one
answer, then at most one proposal. Nothing on the server writes. `components/AskChanges.jsx` shows the edits under the answer with
Apply / Discard; Apply goes through `useApplyChanges` (place check, then
`applyChanges` in `lib/tripChanges.js`), the same path the command bar uses.
The outcome (`proposal.state`: pending / applied / discarded) is kept in the
saved chat, and `changeNote` tells the model on later turns what became of it.
An editor question's options are tapped as the next message. Change the edit
rules in `lib/tripEdits.js` and both surfaces get them; the tests that pin
those rules read that file.

**The editor routes, so the command bar and the day line act like the
Assistant.** `proposeEdits` returns a `route` (stops, desk, packing, notes,
assistant). Desk requests go to `writeDeskNotes`, packing and notes to
`lib/listEdits.js`, written under the Assistant's own rule text
(`PACKING_RULE`, `NOTES_RULE`, `NOTES_KINDS`) and shown in ⌘K on the
Assistant's AskPacking / AskNotes cards. "assistant" (questions, spending,
files, mixed requests, or any non-stops request that read email) shows "Ask the
Assistant", which opens a new chat with the words and pictures
(`lib/askHandoff.js`). The Assistant's own change_trip passes
`ASSISTANT_ROUTES`, which has no "assistant". The day line's parser sets
`elsewhere` for a line that is not an add, and QuickAdd opens ⌘K with "On
<day>: <line>" and runs it. Tests: `tests/consistent-routes.test.mjs`.

**A stop's price is converted into the trip's currency.** The day line and
the editor give each cost as it was said, with `cost_currency` ("2000 yen" is
2000 and JPY); `lib/stopPrices.js` converts it at the ECB rate (`lib/fx.js`,
as the spending log does) and drops the field before anything is shown or
saved: `pricedEntries` in `app/api/parse/route.js`, `pricedOps` in
`proposeEdits`. A new stop keeps the price as said in its notes ("Price:
¥2,000") unless they already show it. No rate (TWD, VND): a new stop costs 0
with the price in its notes, an edit keeps its cost. On a trip in dollars a
bare "$" or "dollars" is the trip's own (`saidCode`): another dollar counts
only when it was named (US$, USD, A$ …), as ⌘K read "$30" as US dollars four
times in six. The Assistant writes
change_trip prices in their own currency. Email fares go the same way; a cost
from an email given with no currency is still checked by `mailCost`. Tests:
`tests/stop-prices.test.mjs`.

**The Assistant reads the asker's Gmail, when they have connected it.**
Settings → Connected apps has a Gmail row (`components/GmailLink.jsx`) beside
Google Calendar. Both are scopes on ONE Google grant: one `google_tokens` row,
and "connected" means the scope is in what Google really granted
(`holds()` in `lib/googleCal.js`; the connect route asks Google's tokeninfo,
because the consent screen lets people untick a scope). `connectGoogle(service)`
in `AppProvider` asks for the new scope plus whatever is held, with
`include_granted_scopes`. Disconnecting either revokes both — Google has no
partial revoke — and the confirmation says so. With Gmail held, the route
offers `search_email({ query })` (Gmail search syntax): `lib/gmail.js` reads at
most five messages per search (ten listed, copies of one email left out), and
a search that finds nothing runs once more without its filters, OR chains and
dates (`looserSearch` in `lib/mailTool.js`) — models add `has:attachment`, a
guessed sender and the trip's date in some format, and a real smartEX booking
(no attachment, "Mon DD, YYYY", sent by expy.jp) was missed that way. The
prompts ask for one or two words the email would contain, the newest email
about a booking standing over one it changes or cancels. When more match than
were read, the model is told to narrow the search. `lib/gmailText.js` turns
the emails into fenced text: each part decoded by its declared charset
(`partText`: ISO-2022-JP and Shift_JIS bookings, safe whether or not Gmail
already made the body UTF-8), invisible preview padding, unknown entities and
links dropped so the 3,500 characters go on the booking, and a stub plain
part ("view in browser") passed over for the HTML. The answer then continues
in a second Responses request that replays the first
one's output items (reasoning goes back only because the request asks for
`reasoning.encrypted_content`; `store` stays false). At most three searches,
then the tool is withheld so it must answer. The page shows each search as a
`mail` step with the subjects read. Each email lists its attachments by name,
and when the booking is only in the e-ticket or voucher, `read_email_file({
email, attachment })` reads one (`lib/fileRead.js`; bytes from `mailAttachment`
in `lib/gmail.js`). The name is matched as `attach_email_file` matches it
(`attachmentNamed` in `lib/gmailText.js`); PDFs up to 2.5 MB (`MAX_PDF_BYTES`,
as for a PDF sent in the chat: every later round carries it again) and photos
up to 10 MB (shrunk first), checked on the listed size before anything is
fetched and on the bytes after; other types get a short reason the model passes
on. It goes to the model as `input_file`/`input_image` like `read_file`, shares
its four reads per answer, shows as the same file step, and is offered whenever
Gmail is connected — it needs no `activity_files` table. The prompt says to
read one only when the email's own text lacks what was asked. The day line and
command bar still read email text only. Only the asker's own inbox, never a
co-traveller's; nothing from it is stored except the answer and subjects in
their private chat. **Connecting happens in the chat, never by sending them to
Settings** (`lib/connectAsk.js`): with Gmail or Calendar not connected the model
has `connect_app({ app })`, which ends the answer with a button
(`components/AskConnect.jsx`); a connection found lapsed mid-search puts the
same button there (`connect` event). The chat is held across Google's consent
screen and the question asked again on return; a Files or Spending card whose
Apply needs Gmail comes back to that card instead (`again: false`). Google side: the Gmail API must be enabled in the OAuth
client's Cloud project, and `gmail.readonly` is a restricted scope — fine for
test users, but opening it to everyone needs Google's verification and a
security assessment.

**The agreed next step, not yet built:** one bounded tool-use pass after the
plan lands — `find_place` and `place_details`, hard cap of ~8 calls — to fill in
opening hours and closing days, which the planner currently cannot know and
papers over with "check opening hours" in the notes. If you build it: tool
errors must be returned as data rather than thrown, and it must propose rather
than write. The command bar's existing propose-then-approve flow is the pattern
to copy.

---

## 9. House style

### Lodging bookings

- A lodging booking is one activity row. Its existing `details` JSONB holds
  optional `check_in_date`, `check_out_date` (YYYY-MM-DD), `check_in_time` and
  `check_out_time`. No additional migration is needed.
- `lib/lodging.js` derives itinerary endpoints with `_source` pointing to the
  original record. Never persist a projected entry or duplicate its cost.
  Both endpoints and intervening-day bed icons open the original editor.
- Only a complete, valid range implies covered nights. Endpoint days have
  activity rows; intermediate days have icons. Structured bookings with no
  dates appear under Unscheduled lodging. Legacy note-only lodging is unchanged.
- Preserve out-of-trip booking dates; the editor confirms keeping them without
  changing trip dates. The change agent should ask before extending a trip.
- Keep lodging fields in planner/command schemas, sanitizers, client payloads,
  and save paths. `tests/lodging.test.mjs` covers projection and persistence rules.

### General

- Notes autosave is coordinated by `lib/notesSync.js`: register own writes
  before optimistic updates, serialize saves, preserve newer drafts, and pause
  pending autosaves for genuine conflicts. Save failures must return `false`
  to the editor, not display a false Saved status. Covered by notes-sync tests.

- Packing item changes (ticks, edits) go through `lib/rowWrites.js`: one
  request per item at a time, and a realtime reload cannot overwrite an item
  whose writes are still out or settled after that reload set off. Without it,
  quick ticks raced and the reload between them flicked the tick back. Covered
  by `tests/row-writes.test.mjs`.

- Activity editors mount `StaticActivityMap` until expansion; only the expanded
  panel mounts `GoogleMap`. Previews always use light road maps; saved map type
  and theme preferences apply only to interactive maps. Static previews use the authenticated
  `/api/maps/static` proxy. Configure server-only `MAPS_STATIC_API_KEY`, or allow
  Maps Static API on the existing `GEOCODING_API_KEY` / `PLACES_API_KEY` fallback.
  The API must also be enabled in Google Cloud. A rejected static request shows
  a click-to-open fallback, never silently loads an interactive map. Do not
  persist images or crop out Google's attribution. As of this change the local
  fallback key returned 403 for Static Maps; Cloud/key setup is still required.
  The preview takes its token from AppProvider's `session`, not `getSession()`
  — the SDK's lock can be held by another tab and the spinner then never
  stopped — and gives up after 12s into the fallback, which has Try again.

- **One place, one activity.** Every generator (`parse`, `plan`, `command`,
  `suggest`) is told that a stop naming two places has nowhere to be: "add
  Ralph Lauren and the MoMA Design Store" is two activities, each titled by
  the venue and branch. `location` is a Google Maps search for that exact door
  (name, building, district, city), never only a district; the street address
  comes from Google, not the model. Quick add and Suggest pin through
  `lib/entryChecks.js` (`pinQueries` / `applyPins` in `lib/geo.js`), which sends
  name, kind and day to `/api/places/resolve` with the ranking second opinion
  and saves Google's formatted address; a `low` verdict stays unpinned.
  `/api/parse` answers `activities: []` (plus `activity` for tabs on the old
  build). Covered by `tests/atomic-activities.test.mjs`.
- **The place picker only asks about places in different spots.** The
  planner, the command bar and the Assistant all show "Choose the right
  place" for results that `/api/places/resolve` marks `ambiguous`. That route
  ends with `settlePlace` (`lib/places.js`): a stop is ambiguous only when
  other candidates scoring within 15 points of the chosen one are at least
  1 km from it and from each other. The picker then offers one place per
  spot. A single match, or several names for one spot (a park and its
  sculptures, the shops on one street), is pinned without asking. A lone
  match the ranking rated `low` comes back `found: false`, so it is left
  unpinned with its words kept. A multi-country `bias` ("Denmark, Sweden and
  Norway") never satisfies the heuristic's destination check, which is why
  every stop used to be "uncertain". Covered by
  `tests/place-choice.test.mjs`.

- **Drawers close with a cross, never Back.** Every map drawer, and every
  view inside one (a place over the list, directions, a hop's train options,
  a train's departures, Nearby), has one way out: `components/SheetClose`, a
  ✕ at its top right, in a `.sheet-top` row after the title. A view that
  replaced another closes back to it, so the cross does what Back did. No
  "← Map" / "← Back" / "‹ Train options" buttons: the owner has asked for this
  more than once. New drawers use `SheetClose` too. The map sheet's own list
  (the day's stops) has one as well, level with its handle (`.mappanel-close`),
  which puts the sheet away.
- **A drawer's head never scrolls away.** Scrolled down to the reviews or
  the last train, a drawer still shows what it is (the name and the basics
  beside it) and its cross. Put `.sheet-pin` (globals.css) on the head of
  anything that scrolls inside a drawer: it sticks, reaches across the
  scroller's padding on the drawer's surface, and reads `--panel-pad`,
  `--panel-top`, `--head-end`, and `--pin-top: 0px` where the padding is the
  panel's own rather than the scroller's (PlacePanel). In use on a place's
  head, Directions, Nearby and a train's departures; TrainOptions' head is the
  same thing, the phone map list keeps its day pinned (MapView.module.css),
  modals pin `.modal-head`, and the guide's sheet pins its title. New drawers
  do the same.

Match the surrounding code — it is consistent and deliberate.

### Type scale (29 September 2026)

- Font sizes in the trip pages come from six tokens on `:root` in
  `globals.css`: `--fs-xs` 12, `--fs-sm` 14, `--fs-md` 16, `--fs-lg` 18,
  `--fs-xl` 24 and `--fs-2xl` 28. Write `font-size: var(--fs-sm)`, never a
  number. The pages had drifted to two dozen sizes (11.5, 13.5, 14.5 …) and the
  itinerary carried a larger set of its own under `.itin`, so the same class
  was a different size on each tab. `.itin` now holds layout only.
- Nothing that is read goes below 12px. By role: `xs` badges, uppercase labels,
  table headers, pin and avatar numbers; `sm` meta lines, hints, chips, form
  labels, small buttons; `md` body text, times and every field (16px also
  keeps iOS from zooming into inputs); `lg` item titles and card and dialog
  headings; `xl` day headings and the numbers a page is built around; `2xl`
  page titles. Unstyled `h3`, `h4` and `<small>` take a step from `globals.css`
  instead of the browser's 18.72px and 10px.
- To make the app read larger or smaller, change the six values, not the
  rules. Left alone on purpose: the wordmark, print (`pt`), the fluid Today
  headline, the planning desk's notes (the person sizes those), and the
  landing, guides, globe, sign-in, legal and trips-list styles, which keep
  their own type. Shared atoms (`.small`, `.label`, `.btn.sm`, `.page-head h2`)
  are on the scale everywhere, so those pages moved with them by a pixel or two.
- Checking it: in the browser, walk every text node and read its computed
  size — a trip tab should show only 12, 14, 16, 18, 24 and 28, plus the
  wordmark's 21 and 23 and, on the map, Google's own 10px attribution.
  `MapView.module.css` and `PlanningDesk.module.css` have sizes of their own;
  they use the same tokens.

### The landing page (29 September 2026)

- All of its styles are in `app/landing.css`, prefixed `lp-`. `globals.css` keeps
  only what is shared: the prompt box, the brand mark, and the frame the legal
  pages use (`.lp-top`, `.lp-foot`). The idea is a travel journal — routes and
  pins only where they say something, features as a timetable, one thing that
  moves. Do not turn the feature list back into a grid of identical cards.
- It is generated once (`○ Static` in the build), so it must not read
  `searchParams` or cookies. Old share links at `/?join=<code>` are redirected
  in `next.config.mjs`.
- The signed-in control is decided by `lib/accountHint.js`: an inline script sets
  `data-account="in"` from the stored session before the first paint, and
  `components/LandingAccount.jsx` follows storage afterwards. Both versions are
  in the HTML; CSS picks one. Covered by `tests/account-hint.test.mjs`.
  Signing out is the one time storage is behind: `AppProvider.signOut` goes to
  the landing page first and the session stays in storage until the server has
  answered, so it calls `markSigningOut()` and the landing treats that session
  (by its refresh token) as gone at once. Without it the landing showed "Your
  trips" for as long as the logout request took. The SDK drops the local
  session even when that request fails, so nothing has to undo the mark.
- The hero's day (`HeroSheet.jsx`) is drawn complete by the server, then moves
  only while on screen and in a visible tab, and can be paused. Every scene has
  four stops and every stop is one line, so the card never changes height — if
  you add a scene, watch the height of `.lp-sheet` through a full cycle. Under
  `prefers-reduced-motion` it stays still and the pause control is hidden.
- `public/promo/wander-promo.mp4` and its poster were recorded before this
  redesign, so the tour's first scene shows the previous landing page.
  Re-record when convenient.

### Trip notes are Markdown, edited two ways (11 December 2026)

- `trips.notes` is still one text column, now read as Markdown (GitHub's
  flavour) by `lib/notesMarkdown.js`, which every reader shares. No migration:
  plain notes read as they were written because two rules differ from
  Markdown. A single line break is a line break. A line typed straight under
  a list item or quote, not indented, is its own paragraph; Markdown's "lazy
  continuation" would tick off "Wi-Fi: abc" with the "- [x] Rail pass" above
  it. Also, "- [ ]" with nothing after it is an empty checkbox.
- Not HTML or JSON (the owner allowed either): Markdown is the one form both
  views edit as it is, and the Assistant's line-numbered edits
  (`lib/notesAsk.js`, `lib/listEdits.js`), `notesSync`'s text merge, the email's
  text part and old offline copies all keep working on text. `NOTES_RULE` now
  tells the Assistant which Markdown it may write.
- `components/Notes.jsx` has a Formatted / Markdown switch in its heading. It
  is this device's choice (localStorage `wander:notes-view`). Formatted is
  `components/NotesEditor.jsx` (Tiptap 3, exact versions pinned), converted
  through `notesDoc` / `docNotes`. What the editor has no form for (tables,
  images, HTML, footnotes, numbered checklists) travels through untouched as
  `notesRaw` / `notesRawInline` nodes holding the source, shown read-only with
  "Edit this in Markdown". It writes only when someone edits. The first edit
  can respell (a blank line before a list, "*" bullets as "-") but never
  changes what the notes say: `tests/notes-markdown.test.mjs` pins the round
  trip, and the converter was fuzzed.
- Readers: print draws `NotesRender` (lazily imported, so the parser is not
  in every trip page's bundle); the briefing email uses `notesHtml`; the
  offline reader draws `trip.notes_tree`, a tree made at download time, with
  DOM calls only (old downloads fall back to plain text; `sw.js` is at
  `wander-reader-v4`). Links open only http(s), mailto and tel (`safeHref`).
  HTML in the notes is shown as text and never run.
- Gotchas:
  - Tiptap's `useEditorState` snapshot has no editor until the first
    transaction, so the selector falls back to `useEditor`'s editor. Without
    that, the toolbar never appears.
  - Ticking a checkbox doesn't focus the editor, so a phone's keyboard stays
    shut.
  - Inline code is non-inclusive: what is typed after it is words again.
  - Anything that looks like a web or email address becomes a link (GFM's
    bare links).
- Not verified: a physical phone's keyboard, real mail clients, the offline
  reader in a browser with the new tree, and the editor inside the signed-in
  trip shell (its sticky toolbar sits at `--topbar-h` + `--strip-h`). Checked:
  tests, build, and a local page with Playwright, phone and desktop, light
  and dark.

### How an entry gets into a trip (28 November 2026)

Five ways make entries; each has its own writer (a model call), because each
asks something different, and they share the checks that run before anything
is saved: **real flights**, **real journeys** (trains, buses, ferries), **real
stays** (hotels) and **exact places**, then, last, **time to get there**. **A
new check goes into a shared service, never into one page.**

| task | ways in | writer | flights, journeys, stays | exact places |
|---|---|---|---|---|
| New trip | Planner | `/api/plan` | flights there and back before the plan (`/api/flights` `trip`); after it, `fetchRealFlights`, `fetchRealJourneys`, `fetchRealStays` | at the same time as those; `splitPlaceMatches`, then `usePlaceChoice` |
| Change a trip | Command bar, Assistant | `proposeEdits` (one editor) | `findRealFlightsForEdits`, `findRealJourneysForEdits`, `findRealStaysForEdits`, at once, in the server, before you see the proposal | on Apply, `useApplyChanges` |
| Add to a day | Quick add, Suggest | `/api/parse`, `/api/suggest` | `checkNewEntries`, all at once | `checkNewEntries`, all at once |

- **The services.** Real flights: `findRealFlights` (`lib/realFlights.js`,
  Google Flights) behind `/api/flights` mode `legs`. Real stays:
  `findRealStays` (`lib/realStays.js`, Google Hotels) behind `/api/stays`.
  Real journeys: `findRealJourneys` (`lib/realJourneys.js`; Google Routes at
  the planned time, or the app's own Japan timetables) behind `/api/journeys`.
  Exact places: `resolveMany` / `settlePlace` (`lib/places.js`) behind
  `/api/places/resolve`. The editor calls the first three directly in the
  server. All take entries and give them back checked, and never throw: what
  cannot be checked is saved as written. Flights and hotels share one SerpApi
  client and one search budget (`lib/serpApi.js`).
- **Checked against the live services on 29 November 2026** (SerpApi free
  plan, Google Routes and Places, OpenAI; the app on the local stack as the
  E2E tester). Trimmed real answers are the "first live answer" tests in
  `tests/flights.test.mjs`, `stays.test.mjs` and `journeys.test.mjs`.
  - Google Flights (SIN to HND, SGD): `readOffers` read all 12 offers whole:
    "TR 804" as TR804, times as "2026-12-20 17:35", numeric prices, best and
    other flights. `often_delayed_by_over_30_min` never appeared. A change
    overnight (Hangzhou, 21:10 to 07:20) came with no `overnight` flag; it is
    now read from the legs' days.
  - Google Hotels: a named hotel answers as its own page (address, every
    seller in `prices[]`, check-in "2:00 PM"); a general search answers as
    `properties[]` with no address and no sellers. Free cancellation belongs
    to one seller, so the note now names the cheapest that has it. Google
    also lists cancellation dates already past ("Jun 15" for a December stay);
    `cancelDateHolds` drops those, from the answer's own check-in and search
    dates. Name matching held the city against a hotel ("Hotel The Celestine
    Kyoto Gion" is Google's "The Celestine Hotel Gion"): a word that is in
    the hotel's address or the stay's city now counts, once the name carries
    half; a branch word does not ("Toyoko Inn Kyoto Shijo" is not Gojo).
  - Google Routes timed transit: stop times are UTC and come out right in
    local time; `localizedValues.*.timeZone` is there; `tripShortText` never
    is. Germany names the train only in `transitLine.nameShort` ("ICE 1173"),
    Switzerland the line ("IC5"), Britain the route as `name` and the operator
    as `nameShort`. The service is now `tripShortText` or `nameShort` unless
    that is the operator, and the line is the operator where Google gives no
    line name. A fare came back only 17 days out; from 37 days it is `{}`.
  - **Timetabled transit reaches about 100 days ahead.** Frankfurt to
    München, Zürich to Genève and London to Manchester all answered for
    10 March 2027 (101 days) and from 11 March gave `200 {}`, not an error,
    so the journey keeps its own times beyond that, as designed.
  - The app: planner, quick add, command bar, Assistant, and a planner run
    without `SERPAPI_API_KEY` (airports, days and zones, no times, nothing
    searched). A planned trip spent 2 to 5 searches: one per way and per
    hotel, plus any flight inside the trip; a repeat within the hour is free.
    Fixed on the way: the fast model sometimes names a far airport for a city
    (OKA for Tokyo, one run in three, and the trip flew to Okinawa; HND for
    Kyoto), now checked against the city (`servingAirports`); it hands the
    home back as the origin, which is now the home; quick add saved copies of
    the day's entries with the new one (`onlyNew`); and moving a stay to
    another hotel kept the last hotel's times, rate and rating.
  - Still open: the command bar asks "Which Osaka airport?" though the
    search takes all three at once. The rail model routes Kyoto to Kansai
    Airport by Shinkansen, Midōsuji and Nankai (1h 39m) under the planner's
    "Haruka" title. The planner preview labels fares "SGD" until the plan's
    currency arrives. A named flight Google does not list that day (SQ638
    SIN to HND on 27 December) is kept as written without telling anyone.
    The planner's own note can contradict the real service ("a direct ICE"
    above a train that changes at Stuttgart). Nothing was checked on
    production, and whether Vercel has `SERPAPI_API_KEY` is not known here.
- **Time to get there** (1 January 2027). A model picks times without knowing
  how long the way takes: asked for a flight on a 9am checkout, it wrote one
  at 9:30 with the airport 50 minutes away. It was eleven months out, past
  Google Flights' range, so no real flight ever replaced it, and no check
  compared a start with the way there. Now one does, after all the others:
  `fitTravel` (`lib/travelFit.js`) walks each day a change touches, and every
  stop needs the one before it over, the real way between them, and before a
  flight 2 hours at the airport (90 minutes within one country; 45 or 30 to
  leave one).
  - A time a **model** chose is moved to when they can be there, and what it
    planned after it moves along. A real flight or train is never slid to a
    time it does not run: the next one is looked up (`notBefore` in
    `pickOffer`), and with none it stays and says so. An ordinary stop moves
    at most 4 hours; one before a fixed stop goes earlier (90 minutes at
    most), shorter, or after it.
  - A time that is **theirs** is never moved, only questioned ("too tight: 50m
    from the hotel, plus 2h at the airport"): in their words (`timesIn`,
    `lib/timeSaid.js`), on a booking or their calendar, a flight they named by
    number, or marked `time_given` by the model that read them. Stops already
    in the trip are theirs too, and two of them are never compared. Dates are
    taken out before hours are read, or "6 to 8 December" in a brief would make
    every 8pm dinner theirs.
  - A hotel is where they are only once they can have got there: landing at
    14:30 for a room at 15:00, the next stop is measured from the airport. A
    checkout hour that only the hotel's listing gave is the latest they may
    leave, so it holds nobody back (`withoutListedCheckout`, `lib/lodging.js`);
    one already saved in a trip cannot be told apart and is believed.
  - A flight over the date line can land, by the clock, before it left. Its
    day is walked as two stretches, one each side (`stretches`).
  - The way is the one the itinerary shows first (`suggestMode`: on foot when
    near, else train or bus, never the quicker drive), from the same cached
    routes (`travelMinutes`, `lib/travelTimes.js`), asked for only where the
    straight line says it could matter.
  - Two ways in: `fitEdits` (`lib/travelEdits.js`) for the editor's
    operations, which gets the stops' pins beside them as `points` (never in
    the prompt), and `fitEntries` (`lib/travelEntries.js`) behind
    `/api/travel` for the planner, quick add and Suggest (`fetchTravelFit`,
    `checkNewEntries`). What moved is said in the summary or a toast; the
    planner puts what is still too tight in the stop's notes.
  - `TRAVEL_RULE` is the same rule in words, in all five prompts. A new way of
    setting times needs both. Plain measuring moved to `lib/points.js`:
    `lib/geo.js` is a browser file, and a route that calls it throws.
  - Checked on 1 January 2027 in a local production build with canned model
    answers and live Google Routes, Places and Google Flights, through all
    five ways in. Not checked: what a live model now writes.
- **They run at the same time.** The flight check pins every flight at its
  airport itself (`atAirport`, from the airport table) and the journey check
  every journey at its station, matched or not, so those skip the place
  check. A hotel goes to both the stay and the place check, and the stay
  check's answer wins where it found the hotel. `checkNewEntries`, the planner
  and `proposeEdits` start every check with one `Promise.all`. A flight or
  journey that came back unpinned is then looked up as a place, alone.
- **Two things stay in order, for a reason.** The planner finds the flights
  there and back before it writes the plan, because the plan is built around
  when they land and leave. The editor matches flights before it shows a
  proposal (so you approve the real times) and looks up places on Apply
  (which may ask which branch you meant); an edit already pinned at its
  airport is not looked up again (`alreadyPinned` in `lib/tripChanges.js`).
- **The browser side** is `lib/entryChecks.js`: `fetchRealFlights`,
  `fetchExactPlaces`, and `checkNewEntries` for both. Command bar and
  Assistant share `useApplyChanges` → `lib/tripChanges.js` (`placesToLookUp`,
  `splitPlaceMatches`, `withChosenPlaces`, `applyChanges`); the planner uses
  the same `splitPlaceMatches` / `withChosenPlaces`.
- **One entry shape** (`lib/entryShape.js`): every writer offers the model the
  same `details` fields (`detailsSchema`) and keeps only what that kind of
  entry has (`cleanDetails`: a gate on a flight, never on a bus or a dinner;
  a stay's dates checked as dates). Every row saved, from the planner, quick
  add, the editor's Apply, the form or the map, is built by `activityRow`.
- **One pause to choose a place** (`usePlaceChoice`, over `lib/placeChoice.js`):
  the planner and `useApplyChanges` both `await choice.ask(uncertain)`, null
  when the person goes back. The save after it reads the trip as it is then,
  not as it was when Apply was pressed.
- The editor sees each activity's `subtype` (both surfaces send it, and the
  listing says `transport/flight`), which is how a moved flight is known as
  one. A flight whose day only moves keeps its number (`_trusted`); a new time
  or new airports is another flight.
- Still separate, on purpose: the writers. `/api/plan` streams a whole trip,
  `/api/parse` answers while someone types, `proposeEdits` edits a trip that
  exists. One schema for all three would be slower and worse at each.
- Renamed on 28 November 2026, for anyone reading older notes: `matchFlights`
  is `findRealFlights`, `flightOps` `findRealFlightsForEdits`, `settleDrafts`
  `checkNewEntries`, `flightGroups` `fetchRealFlights`, `pinPlaces`
  `fetchExactPlaces`, `sortPlaces` `splitPlaceMatches`, `placeTargets`
  `placesToLookUp`, `useTripChanges` `useApplyChanges`; `lib/pinPlaces.js` is
  `lib/entryChecks.js` and `lib/flightMatch.js` is `lib/realFlights.js`.

### Flights on planned trips (28 November 2026)

- Owner action: set `SERPAPI_API_KEY` in `.env.local` and on Vercel
  (serpapi.com, free plan 250 searches a month). Without it planned trips get
  flights with airports, dates and zones but no times. **No schema change**:
  the home lives in Supabase Auth `user_metadata.home` (`lib/home.js`).
- Flow: `app/plan/page.js` asks `/api/flights` (mode `trip`) after the brief
  check and before the plan; the route reads dates, origin and airports with
  one fast model call (`flights` in `TASKS`), searches each way, and returns
  the legs as activity rows (`offerActivities` in `lib/flights.js`). The page
  sends them to `/api/plan` as `fixed` (`cleanFixed`, `fixedBlock` in
  `lib/flightPlan.js`), which holds the plan to those dates and currency and
  drops any copy of the flights the model writes (`isHomeFlight`). After the
  plan, flights inside the trip go through mode `legs` (`flightsToLookUp`).
  A flight the traveller named is that flight or nothing (`pickOffer` with
  `code`); a booked one keeps no fare and no "Not booked" note.
- The clarify step adds "Where are you travelling from?" (`ORIGIN_QUESTION`
  in the plan route) only while the account has no home; the answer is kept
  with `supabase.auth.updateUser`. Account → Home (`components/HomeAirports.jsx`,
  `/api/airports`) changes it.
- Time zones and cities come from `data/airports.json`, never from SerpApi or
  the model. `lib/airports.js` chooses a home's airports (large ones in the
  same country within 50 km of the nearest; Singapore is SIN, not Seletar,
  Batam or Johor Bahru). City names follow `cityFor` and `METRO` in the build
  script: Taipei for TPE, not Taoyuan.
- Flights are made real by one service for every path (next section):
  `findRealFlights` in `lib/realFlights.js`. Not done yet: the activity editor
  has no "look up this flight number" button; it would call `/api/flights`
  mode `legs` with the one row, like quick add does.
- Verified: `tests/flights.test.mjs`, a production build, and the real route
  handlers run in Node with OpenAI, SerpApi and Supabase mocked; then against
  live SerpApi on 29 November 2026 (previous section).

### Assistant chats (22 November 2026)

- Before deploying, apply `supabase/migrations/20261122090000_trip_chats.sql` to the
  hosted database (also folded into `schema.sql`). Applied locally. Without it the
  Assistant still answers but keeps no conversations.

### Destination times, splits and offline access (5 September 2026)

- Before deploying, apply `supabase/migrations/20260905090000_trip_timezone_budget_split.sql`
  to the hosted database. It is applied locally. Existing zones stay null until
  chosen in Trip settings → Edit trip details; never use the browser zone for
  calendar export. New planner output includes the destination IANA zone.
- `public/trip-time.js` is shared by Next and the independent offline reader.
  Flight endpoint zones and local arrival date live in `activities.details`.
  Calendar events include absolute instants and the endpoint IANA zones.
- Budget splits divide the existing total. `budget_member_ids = null` means all
  current members; otherwise use the selected current members. Round using the
  currency precision and distribute the remainder, rather than rounding every
  person's share independently.
- Downloads are explicit read-only IndexedDB snapshots, with an independent
  cached reader at `/offline.html`. Never cache authenticated Next pages, APIs,
  tokens, share codes or Google imagery. Clear downloads on sign-out; show their
  saved date. Bump `public/sw.js`'s cache version when changing reader assets.
- Local RLS persistence smoke test: pipe `tests/travel-storage.sql` into the
  local Docker Postgres with `psql -v ON_ERROR_STOP=1`. It uses the dedicated
  Notes E2E Tester and rolls back all fixtures.
- Validation: 88 Node tests, production build, authenticated local database
  smoke test, and visible browser checks. The reader opened and reloaded with
  Next stopped; sign-out removed downloads. Member selection survived reload,
  flight endpoint zones survived editing, and a phone-width viewport had no
  horizontal overflow. A real Google Calendar write and a physical phone were
  not tested.
- On this Windows setup, build and start Next from the resolved project path
  (`C:/Users/Hoo Di Heng/OneDrive/Documents/Computer Science/Projects/Web Apps/wander-planner`).
  Mixing the E: alias with the resolved path produced duplicate absolute paths
  in Next's manifest lookup, despite a successful build.
- A reusable fictional trip is retained under Travel E2E Tester:
  `0fd0ae3f-91a8-4d6f-8a90-eea84cebd85a`. The account's login is in the gitignored
  `.env.e2e.local` (`E2E_EMAIL`, `E2E_PASSWORD`, `E2E_TRIP_ID`; `.env.e2e.example` shows
  the shape). It was seeded through ordinary local sign-up, with no admin or production
  credentials, and works only against the local stack.

- Comments explain **why**, not what, and often name the bug that caused the
  line to exist. Keep that; it is why the codebase is debuggable.
- British spelling in prose and UI copy.
- Never use native/default dropdowns (`<select>`). Use `components/Select.jsx`
  and the shared popover styling for all dropdown choices, including map controls.
  Preserve keyboard navigation, accessible labels, and light/dark theme support.
- Native browser date/time pickers are also prohibited. Use `DateField.jsx`
  for calendars and `TimeField.jsx` for times; no date/time/month/week inputs.
- Everything floating over the map (the panel, day chips, Map appearance,
  Filter, the search box and its chips) is a solid surface with a hairline
  border and a lift, not glass: over a busy map, glass let streets show
  through the text (`app/globals.css`, `MapView.module.css`). The command
  scrim must not filter its own backdrop or it prevents the panel from
  sampling the page.
- The map keeps as much of the screen as it can. The search is a pill with
  its kinds of place as chips under it, each floating alone, not a card
  (`MapExploreBar`). On a phone the chips show only once the box is pressed,
  and a kind being shown is said in the box with its Clear. Map appearance
  and Filter stand down the right edge under the search (they follow
  `--explore-bottom`), and the foot holds only the day and the stops.
- The map shell fills the viewport using flex sizing, including the variable
  Today banner height, so the phone's bottom sheet stays above its navigation.
- Every sheet that stops partway up the phone screen has a grip that pulls it
  further (`useSheetDrag`, sizes measured off the CSS): the map's sheet is
  shut, open or full (`is-open`, `is-full` on `.mapstage`), the itinerary's
  `TrainSheet` some or all (or down off the screen to close), and the
  directions trains some or all. A new sheet of that kind should do the same.
  The train options' sticky head reads `--panel-pad`, `--panel-top` and
  `--head-end` from whatever holds it.
- Anchor the command shortcut with viewport units, not percentage offsets:
  page scrollbars otherwise shift it sideways between the map and itinerary.
  Keep its bottom offset shared across routes.
- The map stop list groups by day with matching pin colours and preserves the
  visible marker numbering. Transfer connectors stay within each day; distances
  are straight-line estimates, not routed distances. Stop cards use a light
  translucent fill without their own backdrop blur inside the glass panel.
- `TravelEstimate.jsx` supplies the same distance and walking/transport labels
  to the map and itinerary. Itinerary transfers sit beside time gaps and appear
  even for back-to-back activities; missing coordinates do not create a route.
  `activityDistance` validates coordinates and same-day boundaries.
- A transport activity is pinned where it departs. The way on from it starts
  at its arrival pin, `details._arrive = { q, lat, lng }`, which TripProvider
  looks up from `details.to` and which counts only while `q` still equals
  `details.to`. With no matching pin the distance after it is hidden, never
  measured from the departure (`activityEnd` in `lib/geo.js`).
- The small-screen tab bar shares the floating controls' glass treatment and
  solid reduced-transparency fallback. Mobile photo tiles stay inline-grid:
  changing them to flex loses horizontal centring for fallback activity icons.
- The mobile map sheet keeps its handle outside a single scrolling content
  area, including dropped-pin details and search controls. Collapsing shows
  a compact Explore nearby / stop-count bar. The expanded sheet has separate
  Explore and My stops views; categories use an even three-column grid. Search
  state survives switching views, and opening a pin returns to Explore and
  scrolls back to its actions. Desktop keeps the combined sidebar.
  Its height is capped by the available map space and clears the measured
  footer, with a conservative CSS fallback before measurement. The sheet sits
  above map controls on short screens. The map route hides the floating command
  shortcut through CommandProvider's floating prop; top-bar and keyboard
  command access remain available.
- The search form supplies a single rounded tint; its input stays transparent
  so a square form background cannot show around the input's rounded corners.
- `TravelArt.jsx` supplies small, self-hosted illustrations for the homepage's
  final prompt and empty trips/packing/map-stop states only. Preserve the hero's
  live day (`HeroSheet.jsx`) and keep populated planner views free of decorative images. The
  theme-aware CSS blends their white backgrounds into the page. Assets and
  prompts are documented in `docs/artwork.md`; no Higgsfield runtime access is
  needed. Keep explicit dimensions, lazy loading, empty alt text and print hiding.
- UI copy is plain and short. No exclamation marks. Errors say what happened and
  what to do, never "Oops".
- Loading, saving and other waiting text never ends in "…", "..." or animated
  dots ("Saving", not "Saving…"; "Loading your globe", not "Loading your
  globe..."). The spinner or the `Loading.jsx` plane carries the motion, and the
  words just name what is happening. A chip waiting on a value (`LegLine`'s
  travel times) shows its icon and holds its width, with no placeholder text.
  This covers copy that tests assert (`notes-sync`, `planning-progress`) and
  `public/offline.html`, whose cached shell is versioned in `public/sw.js`: bump
  `CACHE` when that page changes or returning visitors keep the old one. Still
  fine: the "…" on input placeholders and on buttons or menu items that open a
  further step ("Something else…"), CSS `text-overflow: ellipsis`, and "…" that
  marks cut-off text.
- What to show while waiting depends on what is waited for. Content on its way
  (a list, a panel, settings, a map) is drawn in outline: `.skel` blocks the
  size of what replaces them, inside the real layout classes, wrapped in
  `Waiting.jsx` so a screen reader still hears what is loading (its label
  names the wait, "Fetching the forecast", never the bare word "Loading"). Never a line
  of text or a lone spinner where the content will be. A trip's tabs have
  their outlines in `TripTabWaiting.jsx` (the layout's wait and each tab's
  first code fetch); measure against the loaded tab when a tab's layout
  changes. A whole page with nothing to show yet has the plane (`Loading.jsx`).
  An action (Save, Apply, Thinking, Working out the route) keeps its spinner
  and verb.
- Reuse existing patterns before inventing one — there is already a confirm
  pattern, a popover, a menu, a toast, a tooltip. The previous agent shipped a
  fourth confirm design and was rightly told off for it.
