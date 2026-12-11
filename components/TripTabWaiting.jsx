'use client';
import { usePathname } from 'next/navigation';
import Waiting, { Skel } from '@/components/Waiting';
import { chatInPath } from '@/lib/askRoute';
import ask from './TripAsk.module.css';
import pack from './Packing.module.css';

/*
 * A trip's tab, drawn in outline while the trip (or the tab's code) is on its
 * way: the page opens in the shape it is about to have, so nothing jumps when
 * it fills in. Built from each tab's own layout classes, with `.skel` blocks
 * where the words, pictures and buttons go.
 *
 * Used by the trip layout until the trip has loaded, and by the tab page while
 * a tab's code is fetched the first time it is opened.
 */

const LABEL = 'Opening the trip';

/* The heading every tab but the map and the Assistant opens with. */
function Head({ sub = 220, acts = [], meter = false }) {
  return (
    <div className="page-head spread">
      <div>
        <h2><Skel className="skel-line" w={168} /></h2>
        <div className="small"><Skel className="skel-line" w={sub} /></div>
        {meter ? <Skel as="div" w={220} h={8} style={{ marginTop: 8, borderRadius: 4 }} /> : null}
      </div>
      {acts.length ? (
        <div className="chiprow">
          {acts.map((w) => <Skel key={w} w={w} h={31} style={{ borderRadius: 11 }} />)}
        </div>
      ) : null}
    </div>
  );
}

const lines = (widths) => widths.map((w) => (
  <div key={w} className="small"><Skel className="skel-line" w={w} /></div>
));

function Itinerary() {
  return (
    <div aria-hidden="true">
      <div className="page-head spread has-cover">
        {/* The cover's height at its usual length of title. */}
        <Skel as="div" style={{ minHeight: 'clamp(210px, 30vw, 272px)', borderRadius: 22 }} />
        {/* Planning desk, Share, Print (not on a phone), Trip settings. */}
        <div className="chiprow">
          {[133, 79, 71, 122].map((w) => (
            <Skel key={w} w={w} h={36} className={w === 71 ? 'wide-only' : ''} style={{ borderRadius: 11 }} />
          ))}
        </div>
      </div>
      {[2, 1].map((n) => (
        <section key={n} className="day">
          <div className="day-head" style={{ position: 'static', alignItems: 'center' }}>
            <Skel w={56} h={28} style={{ borderRadius: 6 }} />
            <Skel w={84} h={20} style={{ borderRadius: 5 }} />
            <span className="grow" />
            <Skel w={70} h={36} style={{ borderRadius: 11 }} />
          </div>
          <div className="acts">
            {Array.from({ length: n }, (_, k) => <Skel key={k} as="div" h={84} />)}
          </div>
        </section>
      ))}
    </div>
  );
}

function Assistant() {
  return (
    <div className={`${ask.page} ${ask.blank}`} aria-hidden="true">
      <div className={ask.corner} />
      <div className={ask.hero}>
        <div className={`page-head ${ask.greet}`}>
          <h2><Skel className="skel-line" w="46%" /></h2>
        </div>
        <Skel as="div" h={56} style={{ borderRadius: 18 }} />
        <div className={`chiprow ${ask.chips}`}>
          {[117, 180, 124, 162].map((w) => <Skel key={w} w={w} h={35} style={{ borderRadius: 999 }} />)}
        </div>
      </div>
    </div>
  );
}

/* A saved chat, opened at its address: the conversation, not the blank page. */
function AssistantChat() {
  return (
    <div className={`${ask.page} ask-page`} aria-hidden="true">
      <div className={`page-head spread ${ask.head}`}>
        <h2 className={ask.titled}><Skel className="skel-line" w="42%" /></h2>
        {/* Chats, Delete, New chat. */}
        <div className="page-head-acts">
          {[80, 32, 104].map((w) => <Skel key={w} w={w} h={31} style={{ borderRadius: 11 }} />)}
        </div>
      </div>
      <div className={ask.log}>
        <Skel as="div" w="46%" h={43} style={{ justifySelf: 'end', borderRadius: 16 }} />
        <div style={{ display: 'grid', gap: 12 }}>{lines(['94%', '88%', '91%', '62%'])}</div>
      </div>
      <div className={ask.dock}>
        <Skel as="div" h={55} style={{ borderRadius: 18 }} />
        <p className={`small ${ask.fine}`}><Skel className="skel-line" w={340} /></p>
      </div>
    </div>
  );
}

/* The map is the page: its canvas shimmers, with the stops panel on top. */
function MapTab() {
  return (
    <Waiting className="mapstage" label={LABEL}>
      <Skel className="skel-fill" style={{ borderRadius: 0 }} />
      <div className="mappanel" aria-hidden="true" style={{ padding: 18, gap: 12 }}>
        <h3><Skel className="skel-line" w="44%" /></h3>
        {/* Below the fold of the phone's closed sheet, which shows the heading only. */}
        <div style={{ display: 'grid', gap: 12, marginTop: 16 }}>{lines(['70%', '56%', '64%', '48%'])}</div>
      </div>
    </Waiting>
  );
}

function Budget() {
  return (
    <div aria-hidden="true">
      <Head sub={260} acts={[127, 78, 76]} />
      <div className="kpis">
        {[0, 1, 2].map((k) => (
          <div key={k} className="kpi">
            <div className="kpi-label"><Skel className="skel-line" w="40%" /></div>
            <div className="kpi-value"><Skel className="skel-line" w="60%" /></div>
            <div className="kpi-sub"><Skel className="skel-line" w="50%" /></div>
          </div>
        ))}
      </div>
      <div className="card" style={{ marginTop: 18, display: 'grid', gap: 12 }}>
        <h3><Skel className="skel-line" w={140} /></h3>
        {lines(['92%', '84%', '88%'])}
      </div>
    </div>
  );
}

function Packing() {
  return (
    <div aria-hidden="true">
      <div className="page-head">
        <h2><Skel className="skel-line" w={168} /></h2>
        <div className={pack.status}>
          <span className="small"><Skel className="skel-line" w={120} /></span>
          <Skel w={128} h={32} style={{ borderRadius: 11 }} />
        </div>
        <Skel as="div" h={6} style={{ marginTop: 10, borderRadius: 999 }} />
      </div>
      {/* The ask box, then the add box, then a group of items. */}
      <Skel as="div" h={48} style={{ borderRadius: 16, marginBottom: 10 }} />
      <Skel as="div" className={pack.skelAdd} />
      <div className="small" style={{ marginBottom: 8 }}><Skel className="skel-line" w={96} /></div>
      <Skel as="div" h={4 * 51} style={{ borderRadius: 16 }} />
    </div>
  );
}

function Notes() {
  return (
    <div aria-hidden="true">
      <Head sub={200} />
      <Skel as="div" h={220} style={{ borderRadius: 14 }} />
    </div>
  );
}

const SHAPES = { itinerary: Itinerary, settings: Itinerary, assistant: Assistant, budget: Budget, packing: Packing, notes: Notes };

export default function TripTabWaiting({ tab }) {
  const chat = !!chatInPath(usePathname());
  if (tab === 'map') return <MapTab />;
  const Shape = tab === 'assistant' && chat ? AssistantChat : SHAPES[tab] || Itinerary;
  return <Waiting label={LABEL}><Shape /></Waiting>;
}
