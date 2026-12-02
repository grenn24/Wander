/*
 * /trips/<id> has no screen of its own. It is where an existing trip is opened
 * from (the trip list, the globe), and the trip layout sends it straight on to
 * the tab that trip was last left on — or the Assistant, the trip's front door,
 * when there is none. That choice lives in this browser's storage, which is why
 * it is made on the client rather than redirected here.
 */
export default function TripIndex() {
  return null;
}
