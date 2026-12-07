// Builds sample Quotient webhook payloads (field names as in Quotient's webhook documentation)
// for one realistic booking: a client proposal, three talent enquiries and two contracts for
// event EVT-0142, plus a second event. Run: node samples/build.js
const fs = require('fs');
const path = require('path');

const people = {
  client: { name_first: 'Olivia', name_last: 'Hart', email: 'olivia.hart@example.com', company_name: 'Hart & Co Events' },
  dj: { name_first: 'Marcus', name_last: 'Lee', email: 'marcus.lee@example.com', company_name: '' },
  singer: { name_first: 'Aisha', name_last: 'Khan', email: 'aisha.khan@example.com', company_name: '' },
  band: { name_first: 'Tom', name_last: 'Reyes', email: 'bookings@thereyestrio.example.com', company_name: 'The Reyes Trio' },
  client2: { name_first: 'Ben', name_last: 'Shaw', email: 'ben.shaw@example.com', company_name: 'Northwind Ltd' },
};

let BASE = new Date('2027-01-01T00:00:00Z');

/** A time `days` after the base date, at HH:MM UTC, as Quotient sends it (ISO 8601). */
function at(days, hm) {
  const [h, m] = hm.split(':').map(Number);
  const d = new Date(BASE.getTime() + days * 86400000);
  d.setUTCHours(h, m, 0, 0);
  return d.toISOString();
}

function quote(event, number, title, who, total, firstSent, extra = {}) {
  return {
    event_name: event,
    quote_number: number,
    title,
    quote_url: `https://go.quotientapp.com/q/sample-${number}`,
    from: 'Bookings Team',
    for: `${who.name_first} ${who.name_last}`,
    quote_for: who,
    first_sent: firstSent,
    valid_until: at(58, '00:00'),
    quote_status: extra.status || 'awaiting_acceptance',
    currency: 'GBP',
    amounts_are: 'tax_exclusive',
    total_includes_tax: total * 1.2,
    total_excludes_tax: total,
    ...extra.body,
  };
}

function make(base) {
  if (base) BASE = base;
  return [
  // Client proposal 1001 for EVT-0142
  ['proposals', quote('quote_sent', 1001, 'EVT-0142 Spring Gala: entertainment package', people.client, 6500, at(4, '10:00'))],
  ['proposals', quote('customer_viewed', 1001, 'EVT-0142 Spring Gala: entertainment package', people.client, 6500, at(4, '10:00'), { body: { viewed: { when: at(4, '14:20'), total_views: 1, by: people.client } } })],
  ['proposals', quote('customer_question', 1001, 'EVT-0142 Spring Gala: entertainment package', people.client, 6500, at(4, '10:00'), { body: { question: { when: at(5, '09:10'), text: 'Can the band play until midnight?', by: people.client } } })],
  ['proposals', quote('customer_viewed', 1001, 'EVT-0142 Spring Gala: entertainment package', people.client, 6500, at(4, '10:00'), { body: { viewed: { when: at(6, '11:00'), total_views: 2, by: people.client } } })],
  ['proposals', quote('quote_accepted', 1001, 'EVT-0142 Spring Gala: entertainment package', people.client, 6500, at(4, '10:00'), { status: 'accepted', body: { accepted: { accepted_on_behalf: false, accepted_on_behalf_who: '', order_number: 'PO-7781', comments: 'Approved by finance.', when: at(7, '16:45'), by: people.client } } })],

  // Talent enquiries for EVT-0142: three acts asked, one available, one not, one silent.
  ['enquiries', quote('quote_sent', 2001, 'EVT-0142 availability: DJ set', people.dj, 900, at(3, '09:00'))],
  ['enquiries', quote('quote_sent', 2002, 'EVT-0142 availability: vocalist', people.singer, 1200, at(3, '09:05'))],
  ['enquiries', quote('quote_sent', 2003, 'EVT-0142 availability: live trio', people.band, 2400, at(3, '09:10'))],
  ['enquiries', quote('quote_accepted', 2001, 'EVT-0142 availability: DJ set', people.dj, 900, at(3, '09:00'), { status: 'accepted', body: { accepted: { accepted_on_behalf: false, when: at(3, '18:30'), by: people.dj } } })],
  ['enquiries', quote('quote_declined', 2002, 'EVT-0142 availability: vocalist', people.singer, 1200, at(3, '09:05'), { status: 'declined', body: { declined: { marked_as_declined: false, comments: 'Already booked that night.', when: at(4, '08:00'), by: people.singer } } })],

  // Talent contracts for EVT-0142: the DJ accepts personally, the trio is marked accepted by staff.
  ['contracts', quote('quote_sent', 3001, 'EVT-0142 contract: DJ set', people.dj, 900, at(8, '10:00'))],
  ['contracts', quote('customer_viewed', 3001, 'EVT-0142 contract: DJ set', people.dj, 900, at(8, '10:00'), { body: { viewed: { when: at(8, '12:00'), total_views: 1, by: people.dj } } })],
  ['contracts', quote('quote_accepted', 3001, 'EVT-0142 contract: DJ set', people.dj, 900, at(8, '10:00'), { status: 'accepted', body: { accepted: { accepted_on_behalf: false, when: at(9, '09:00'), by: people.dj } } })],
  ['contracts', quote('quote_sent', 3002, 'EVT-0142 contract: live trio', people.band, 2400, at(8, '10:30'))],
  ['contracts', quote('quote_accepted', 3002, 'EVT-0142 contract: live trio', people.band, 2400, at(8, '10:30'), { status: 'accepted', body: { accepted: { accepted_on_behalf: true, accepted_on_behalf_who: 'Sam (bookings)', when: at(9, '15:00'), by: people.band } } })],

  // A second event, still open.
  ['proposals', quote('quote_sent', 1002, 'EVT-0157 Product launch: host and DJ', people.client2, 3200, at(1, '09:00'))],
];
}

// Fixed dates for the tests. tools/send-samples.js calls make() with a recent date instead.
const events = make(new Date('2027-01-01T00:00:00Z'));

if (require.main === module) {
const out = path.join(__dirname, 'payloads');
fs.mkdirSync(out, { recursive: true });
events.forEach(([account, body], i) => {
  const name = `${String(i + 1).padStart(2, '0')}-${account}-${body.event_name}-${body.quote_number}.json`;
  fs.writeFileSync(path.join(out, name), JSON.stringify({ account, payload: body }, null, 2) + '\n');
});
console.log(`${events.length} sample payloads written to samples/payloads/`);
}
module.exports = { events, people, quote, make };
