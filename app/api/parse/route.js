import {
  aiFailure,
  askJson, aiConfigured, notConfigured, AI_CATEGORIES, cleanCategory, cleanTime,
} from '@/lib/ai';
import { userFromRequest, notSignedIn } from '@/lib/supabaseServer';
import { TRANSPORT_IDS, detailsSchema, cleanDetails, onlyNew } from '@/lib/entryShape';
import { mailFor } from '@/lib/gmail';
import { usualEnd } from '@/lib/util';
import { TRAVEL_RULE } from '@/lib/travelFit';
import { phaseWord, wakeLine } from '@/lib/dayList';
import {
  emailsFor, mailContext, mailCost, mailText, mailRules, MailStop, mailStopped, numbersIn, NOTHING_IN_MAIL,
} from '@/lib/mailTool';
import {
  COST_CURRENCY, cleanCostCurrency, foreignCode, pricedEntries, saidCode,
} from '@/lib/stopPrices';

export const runtime = 'nodejs';
// A line that asks for their email searches it first: a few seconds more,
// and up to three searches when the first finds nothing.
export const maxDuration = 60;

/** Most a single line can sensibly name. */
const MAX_ENTRIES = 8;

/*
 * A journey's kind and the four things that name it: who runs it, its number
 * and its two ends. Without them "SQ638 SIN to HND 9am" had nowhere to go but
 * the title, and nothing could make it a real flight (lib/realFlights.js).
 * Only four, not every field the editor has: this answers while someone
 * types, and seats and gates are not typed into one line.
 */
const JOURNEY = ['carrier', 'code', 'from', 'to'];
/*
 * A booking email has the rest: the seat, the car, the terminal. Asked for
 * only when their email may be read, so a typed line costs no more than it did.
 */
const FROM_MAIL = [...JOURNEY, 'from_terminal', 'to_terminal', 'gate', 'platform', 'car', 'seat', 'bay', 'pier'];
const JOURNEY_SAYS = {
  carrier: 'The airline, railway or operator',
  code: 'The flight or service number, e.g. SQ638',
  from: "Where it leaves from; for a flight, the airport's IATA code",
  to: "Where it arrives; for a flight, the airport's IATA code",
};

const ACTIVITY = {
  type: 'object',
  additionalProperties: false,
  required: [
    'title', 'start_time', 'end_time', 'time_given', 'category', 'subtype', 'details', 'location',
    'cost', 'cost_currency', 'notes',
  ],
  properties: {
    title: {
      type: 'string',
      description: 'The one place this entry is, by its own name and branch: '
        + '"Ralph Lauren Ginza", "MoMA Design Store". Never two places joined by '
        + '"and". No times.',
    },
    start_time: {
      type: ['string', 'null'],
      description: '24h HH:MM. Null only for a journey whose time they did not give, or a stop with nowhere to go',
    },
    end_time: {
      type: ['string', 'null'],
      description: '24h HH:MM, whenever there is a start. Null for a journey or a stay unless they gave it',
    },
    time_given: {
      type: 'boolean',
      description: 'True only when they, or their email, gave this start as a clock time. False when '
        + 'you worked it out: "morning", "after lunch", or no time said.',
    },
    category: { type: 'string', enum: AI_CATEGORIES },
    subtype: {
      type: ['string', 'null'],
      enum: [...TRANSPORT_IDS, null],
      description: 'Transport only, and only when you know which. A taxi or a Grab is "transfer". Null otherwise.',
    },
    details: detailsSchema({
      keys: JOURNEY,
      description: 'Transport only; all null otherwise.',
      describe: JOURNEY_SAYS,
    }),
    location: {
      type: 'string',
      description: 'What to type into Google Maps to land on this exact venue: its name, '
        + 'the building or store it is inside, the district and the city — '
        + '"MoMA Design Store, Ginza Loft, Ginza, Tokyo". Never only a district or a '
        + 'city for a specific venue. Blank rather than invented.',
    },
    cost: { type: 'number', description: 'Per person, as it was given (in cost_currency), 0 if unknown' },
    cost_currency: COST_CURRENCY,
    notes: {
      type: 'string',
      description: 'Only what they said that fits no other field. Never the request '
        + 'repeated back. Blank is fine.',
    },
  },
};

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['understood', 'elsewhere', 'question', 'activities'],
  properties: {
    elsewhere: {
      type: 'boolean',
      description: 'True when the line is not new stops for this day; activities is then empty.',
    },
    understood: {
      type: 'boolean',
      description: 'False only when a single short question would genuinely change the result.',
    },
    question: {
      type: 'string',
      description: 'One short question to ask, when understood is false. Otherwise blank.',
    },
    activities: {
      type: 'array',
      description: 'One entry per place, in the order they would be visited. '
        + 'Empty when understood is false.',
      items: ACTIVITY,
    },
  },
};

/** The schema when their email may be read: a journey's every field, and its booking reference. */
const FROM_MAIL_SCHEMA = {
  ...SCHEMA,
  properties: {
    ...SCHEMA.properties,
    activities: {
      ...SCHEMA.properties.activities,
      items: {
        ...ACTIVITY,
        required: [...ACTIVITY.required, 'booking_ref'],
        properties: {
          ...ACTIVITY.properties,
          details: detailsSchema({
            keys: FROM_MAIL,
            description: 'Transport only; all null otherwise. Fields its kind does not have are null.',
            describe: JOURNEY_SAYS,
          }),
          booking_ref: {
            type: ['string', 'null'],
            description: 'The booking reference or confirmation number in their email, or null',
          },
        },
      },
    },
  },
};

const SYSTEM = `You turn one line of a traveller's shorthand into itinerary entries.

One place, one entry. Every entry is a stop on a map, and a stop that names
two shops has nowhere to be:
- "add ralph lauren and moma design store ginza loft" is two entries, "Ralph
  Lauren Ginza" and "MoMA Design Store", each at its own venue. Never one entry
  called "Shopping at Ralph Lauren and MoMA Design Store".
- Split places, not words. "Dinner and drinks at Bar Benfiddich" is one place.
  "MoMA Design Store Ginza Loft" is one shop inside one building, not two.
- The title is the place's own name as its sign or Google Maps shows it, with
  the branch when there are several ("Ichiran Shibuya"). Add a word for what
  happens there only when the name alone would not say it ("Dinner at Sushi
  Saito"). No times in the title.

Be exact about where:
- "location" is what you would type into Google Maps to land at that door: the
  venue's name, then the building or store it is inside, the district and the
  city — "Ralph Lauren Ginza, Ginza, Chuo City, Tokyo". The app looks up the
  street address from it, so an exact name matters more than a street number.
  Write a street address only when they gave one.
- For a chain, choose the branch nearest what they said: the district they
  named, or that day's other stops.
- Never put only a district or a city in "location" when the entry is a
  specific venue. If they say "that ramen place near the hotel", leave location
  blank and keep the phrase in notes rather than inventing somewhere.
- Use the trip's destination to disambiguate a bare place name.

When — every entry gets a start and an end time:
- A time they said is the start: "dinner at 7" is food at 19:00. "morning" is
  about 09:00, "afternoon" 14:00, "evening" 19:00.
- With no time said, place it yourself. A meal goes at its meal time
  (breakfast 08:00, lunch 12:30, dinner 19:00). Anything else goes after the
  day's last timed stop, leaving time to get there, or in a free gap it fits.
  On an empty day, pick the hour that kind of place is usually visited.
- Never overlap a stop already timed. A stop listed with no end lasts its
  usual length.
- The end is what they said ("until 9", "2h", "for a couple of hours"), or
  else the start plus a realistic length: a meal 1 to 1.5h, a café 45 min, a
  shop 30 to 60 min, a temple or shrine 1h, a museum or gallery 2h, a show its
  usual running time.
- Several places in one line go back to back, in the order they would be
  visited, each with a realistic length and time to walk between them.
- When they add to something already planned — "to my Ginza shopping", "after
  lunch", "before the museum" — find it in the day's list by its name or place
  and put the new entries inside that stretch, in an order that makes sense on
  foot.
- The day's list is there to place new entries among. Return only what they
  asked to add, never the day's entries again.
- Not journeys or stays. A flight, train, bus or ferry's time is never
  guessed: null unless they or their email gave it, and its end null unless
  the arrival was given too, because the app finds the real service by its
  time. A stay is its
  check-in time, with no end.

Getting there:
${TRAVEL_RULE}

Journeys:
- A flight, train, bus or ferry is category "transport" with its subtype. Its
  number goes in details.code and its two ends in details.from and details.to
  (a flight's as IATA airport codes: "SQ638 to Tokyo" from Singapore is SIN to
  HND), never in the title: "Flight to Tokyo", not "SQ638 SIN-HND". A flight's
  "location" is the airport it leaves from. The app looks up the real flight.

Everything else:
- A price is the number they gave, never converted yourself, with its
  currency in cost_currency: "2000 yen" is cost 2000 and JPY, "about 30
  quid" 30 and GBP. cost_currency is null when they name the trip's
  currency or none. The app converts it.
- Notes hold only what they said that fits no other field. "Add to the Ginza
  shopping portion" is an instruction, not a note.

Not every line is something to add. Set elsewhere to true, with activities
empty, when the line is not new stops for this day: a change to stops already
planned (move, retime, rename or remove one, or add a note to one), a reminder
or a note for the day ("remind me to buy a Suica"), the packing list, the trip
notes page, money already spent, or a question. The app hands it to the trip's
command bar, which does those. A line that adds a stop, whatever else it says
about it, has elsewhere false.

Only set understood to false when one short question would genuinely change
what gets created — an ambiguous place with two obvious readings, or a time
that could be morning or evening in a way that matters. Never ask about
anything you can reasonably default, and never ask more than one question.`;

/** "10:00:00" from Postgres, "10:00" from a draft: the same clock either way. */
function clock(value) {
  return cleanTime(value) || '';
}

/**
 * A journey's own fields, only for transport and only the ones its kind has,
 * by the rules every writer shares (lib/entryShape.js).
 */
function journey(a, keys) {
  const category = cleanCategory(a.category);
  const subtype = category === 'transport' && TRANSPORT_IDS.includes(a.subtype) ? a.subtype : null;
  return { subtype, details: cleanDetails(category, subtype, a.details, { only: keys }) };
}

function entry(a, fallback, keys = JOURNEY) {
  const ref = String(a.booking_ref || '').trim().slice(0, 120);
  const start = cleanTime(a.start_time);
  const category = cleanCategory(a.category);
  return {
    title: String(a.title || '').trim().slice(0, 200) || fallback,
    start_time: start,
    // A start and no end, when the model forgot: its kind's usual length.
    end_time: cleanTime(a.end_time) || usualEnd(start, category),
    // Whose time it is, for the travel check; dropped before saving (checkNewEntries).
    time_given: !!start && a.time_given === true,
    category,
    ...journey(a, keys),
    location: String(a.location || '').trim().slice(0, 300),
    cost: Number.isFinite(Number(a.cost)) ? Math.max(0, Number(a.cost)) : 0,
    // Converted, then dropped, before the answer goes back (pricedEntries).
    cost_currency: cleanCostCurrency(a.cost_currency),
    notes: String(a.notes || '').trim().slice(0, 1000),
    ...(ref ? { booking_ref: ref } : {}),
  };
}

export async function POST(req) {
  if (!aiConfigured()) return notConfigured();
  // Every answer is a paid model call: only for someone signed in.
  const user = await userFromRequest(req);
  if (!user) return notSignedIn();

  let body;
  try {
    body = (await req.json()) || {};
  } catch (e) {
    return Response.json({ error: 'Malformed request.' }, { status: 400 });
  }

  const text = String(body.text || '').trim().slice(0, 500);
  if (!text) return Response.json({ error: 'Nothing to read.' }, { status: 400 });

  const destination = String(body.destination || '').slice(0, 200);
  const currency = String(body.currency || 'SGD').slice(0, 8);
  const dayLabel = String(body.dayLabel || '').slice(0, 60);
  const answer = String(body.answer || '').slice(0, 300);
  /* The day's stops with their whole stretch and their place, so "add these to
     my Ginza shopping" can find the Ginza stop and fit inside it. */
  const already = (Array.isArray(body.existing) ? body.existing : [])
    .filter((a) => a && typeof a === 'object')
    .slice(0, 15);
  const existing = already
    .map((a) => {
      const start = clock(a.start_time);
      const end = clock(a.end_time);
      const when = start ? `${start}${end ? `–${end}` : ''} ` : '';
      const where = String(a.location || '').trim().slice(0, 160);
      return `- ${when}${String(a.title || '').slice(0, 160)}${phaseWord(a.phase)}${where ? ` @ ${where}` : ''}`;
    })
    .join('\n');

  /*
   * "Add the train to Atami (check my emails)": the emails it is about, found
   * first, when they mention their inbox. Not once they have answered a
   * question: the answer is the details, typed.
   */
  const mail = answer ? null : mailFor(user.id, text, { signal: req.signal });

  try {
    const emails = mail ? await emailsFor(mail, text, {
      about: `Trip destination: ${destination || 'unspecified'}\nAdding to: ${dayLabel}`,
    }) : [];
    if (mail && mail.searched() && !emails.length) {
      return Response.json({ understood: false, question: NOTHING_IN_MAIL });
    }

    const prompt = [
      `Trip destination: ${destination || 'unspecified'}`,
      `Currency: ${currency}`,
      `Adding to: ${dayLabel}`,
      ...(wakeLine(body.wake) ? [wakeLine(body.wake)] : []),
      'Already that day:',
      existing || '(nothing yet)',
      '',
      `They wrote: "${text}"`,
      answer ? `They then clarified: "${answer}"` : '',
      emails.length ? `\n${mailContext(emails)}` : '',
    ].join('\n');

    const out = await askJson({
      schemaName: 'parsed_activities',
      schema: emails.length ? FROM_MAIL_SCHEMA : SCHEMA,
      system: emails.length
        ? `${SYSTEM}\n\n${mailRules('set understood to false and ask which is right in the question')}`
        : SYSTEM,
      task: 'parse',
      user: prompt,
      maxTokens: 4000,
    });

    // Not an add: the page hands the line to the command bar (components/QuickAdd.jsx).
    if (out.elsewhere === true) return Response.json({ understood: true, elsewhere: true, activities: [] });

    if (!out.understood && out.question) {
      return Response.json({ understood: false, question: String(out.question).slice(0, 200) });
    }

    const fallback = text.slice(0, 80);
    const said = [text, answer].join('\n');
    const heard = [said, mailText(emails)].join('\n');
    /*
     * Every price in the trip's currency (lib/stopPrices.js). A cost from an
     * email given with no currency of its own that can only be another's
     * price is not one (lib/mailTool.js).
     */
    const priced = await pricedEntries((Array.isArray(out.activities) ? out.activities : [])
      .filter((a) => a && typeof a === 'object')
      .slice(0, MAX_ENTRIES)
      .map((a) => entry(a, fallback, emails.length ? FROM_MAIL : JOURNEY))
      .map((a) => ({ ...a, cost_currency: saidCode(a.cost_currency, currency, heard) }))
      .map((a) => (emails.length && !foreignCode(a.cost_currency, currency) ? {
        ...a, cost: mailCost(a.cost, { emails, said, currency }),
      } : a)), currency);
    // The rule above is not enough on its own: a copy of the day is dropped here.
    const activities = onlyNew(priced, already);
    if (!activities.length) {
      const blank = entry({}, fallback);
      delete blank.cost_currency;
      activities.push(blank);
    }

    return Response.json({
      understood: true,
      activities,
      // A tab still running the last build reads one entry from here.
      activity: activities[0],
      // Numbers an email showed: the page treats them as typed (checkNewEntries).
      ...(emails.length ? { confirmed: numbersIn(activities, mailText(emails)) } : {}),
    });
  } catch (e) {
    if (e instanceof MailStop) return mailStopped(e);
    return aiFailure(e, 'parse');
  }
}
