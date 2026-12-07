const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./harness');
const { events: SAMPLES, people, quote } = require('../samples/build');

const NOW = new Date('2027-01-11T09:00:00Z');
const LABEL = { proposals: 'Client proposals', enquiries: 'Talent enquiries', contracts: 'Talent contracts' };

function setup() {
  const env = load();
  const events = env.ss.getSheetByName('Events');
  events.appendRow(['EVT-0142', 'Spring Gala', new Date('2027-03-20T00:00:00Z'), 'Hart & Co Events', 'Riverside Hall', '']);
  events.appendRow(['EVT-0157', 'Product launch', new Date('2027-02-14T00:00:00Z'), 'Northwind Ltd', 'Studio 4', '']);
  return env;
}

/** Writes a sample as a Zapier row would (Zapier maps the same Quotient fields into the columns). */
function logRow(env, account, payload, source = 'zapier') {
  const row = env.g.webhookToRow(payload, LABEL[account], new Date('2027-01-11T08:00:00Z'));
  row.Source = source;
  env.g.appendRow(env.ss, 'Events Log', env.g.LOG_COLUMNS, row);
}

function rows(env, tab) { return env.ss.getSheetByName(tab).objects(); }
function byQuote(env, tab, n) { return rows(env, tab).find((r) => String(r['Quote Number']) === String(n)); }
function logResults(env) { return rows(env, 'Events Log').map((r) => r.Result); }

test('setup creates every tab, column and a webhook token, and is safe to run twice', () => {
  const env = setup();
  env.g.setupSheets(env.ss);
  for (const tab of ['Settings', 'Events', 'Events Log', 'Client Proposals', 'Talent Enquiries', 'Talent Contracts', 'Errors']) {
    assert.ok(env.ss.getSheetByName(tab), tab);
  }
  const header = env.ss.getSheetByName('Events Log').data[0];
  assert.deepEqual([...header], [...env.g.LOG_COLUMNS]);
  const settings = env.ss.getSheetByName('Settings').data.map((r) => r[0]);
  assert.equal(settings.filter((k) => k === 'Webhook token').length, 1);
  assert.equal(env.g.readSettings(env.ss).webhookToken.length, 32);
});

test('the full sample booking lands on the right tabs with the right statuses', () => {
  const env = setup();
  SAMPLES.forEach(([account, payload]) => logRow(env, account, payload));
  const summary = env.g.processPending(env.ss, NOW);
  assert.deepEqual({ ...summary }, { recorded: 16, duplicate: 0, error: 0, rows: 16 });

  const p = byQuote(env, 'Client Proposals', 1001);
  assert.equal(p.Status, 'Accepted');
  assert.equal(p['Event Ref'], 'EVT-0142');
  assert.equal(p['Event Name'], 'Spring Gala');
  assert.equal(p.Views, 2);
  assert.equal(p.Questions, 1);
  assert.equal(p.Contact, 'Olivia Hart');
  assert.equal(p.Value, 7800);
  assert.equal(p.Confirmation, 'Accepted by client');
  assert.equal(p['Response Date'].toISOString(), '2027-01-08T16:45:00.000Z');
  assert.match(p.Notes, /Question 2027-01-06: Can the band play until midnight\?/);
  assert.match(p.Notes, /Accepted 2027-01-08: Approved by finance\./);

  const enq = rows(env, 'Talent Enquiries').filter((r) => r['Event Ref'] === 'EVT-0142');
  assert.equal(enq.length, 3, 'three enquiries linked to one event');
  assert.deepEqual(enq.map((r) => r.Status).sort(), ['Available', 'Awaiting reply', 'Unavailable']);

  assert.equal(byQuote(env, 'Talent Contracts', 3001).Status, 'Confirmed');
  assert.equal(byQuote(env, 'Talent Contracts', 3002).Status, 'Accepted on behalf, check');
  assert.equal(byQuote(env, 'Talent Contracts', 3002).Confirmation, 'Accepted on behalf by Sam (bookings)');

  const open = byQuote(env, 'Client Proposals', 1002);
  assert.equal(open.Status, 'Awaiting response');
  assert.equal(open['Days Open'], 9);
  assert.equal(open['Follow-up Due'], 'Yes');
  assert.equal(open['Event Name'], 'Product launch');
});

test('a repeated event is recorded once, whichever route delivered it', () => {
  const env = setup();
  const accepted = SAMPLES.find(([a, p]) => a === 'proposals' && p.event_name === 'quote_accepted')[1];
  logRow(env, 'proposals', accepted, 'zapier');
  logRow(env, 'proposals', accepted, 'webhook');
  env.g.processPending(env.ss, NOW);
  logRow(env, 'proposals', accepted, 'zapier'); // a Zap replay later on
  env.g.processPending(env.ss, NOW);
  assert.deepEqual(logResults(env), ['Recorded', 'Duplicate', 'Duplicate']);
  assert.match(rows(env, 'Events Log')[2].Note, /Same event as log row 2/);
  assert.equal(rows(env, 'Client Proposals').length, 1);
});

test('events arriving out of order never move a document backwards', () => {
  const env = setup();
  const sent = quote('quote_sent', 1001, 'EVT-0142 Gala', people.client, 100, '2027-01-05T10:00:00Z');
  const viewed = quote('customer_viewed', 1001, 'EVT-0142 Gala', people.client, 100, '2027-01-05T10:00:00Z', { body: { viewed: { when: '2027-01-09T10:00:00Z', total_views: 3 } } });
  const accepted = quote('quote_accepted', 1001, 'EVT-0142 Gala', people.client, 100, '2027-01-05T10:00:00Z', { body: { accepted: { accepted_on_behalf: false, when: '2027-01-08T10:00:00Z' } } });
  logRow(env, 'proposals', accepted);
  logRow(env, 'proposals', sent);
  logRow(env, 'proposals', viewed);
  env.g.processPending(env.ss, NOW);
  const p = byQuote(env, 'Client Proposals', 1001);
  assert.equal(p.Stage, 'Accepted');
  assert.equal(p.Issued.toISOString(), '2027-01-05T10:00:00.000Z');
  assert.equal(p.Views, 3);
  assert.equal(p['Last Event'], 'Viewed 2027-01-09');
});

test('accepted then declined: the later decision wins, an older one arriving late does not', () => {
  const env = setup();
  const mk = (type, when) => quote(type, 2001, 'EVT-0142 DJ', people.dj, 900, '2027-01-04T09:00:00Z',
    { body: type === 'quote_accepted' ? { accepted: { when } } : { declined: { when, comments: 'Clash' } } });
  logRow(env, 'enquiries', mk('quote_accepted', '2027-01-05T10:00:00Z'));
  logRow(env, 'enquiries', mk('quote_declined', '2027-01-06T10:00:00Z'));
  env.g.processPending(env.ss, NOW);
  assert.equal(byQuote(env, 'Talent Enquiries', 2001).Status, 'Unavailable');

  const env2 = setup();
  logRow(env2, 'enquiries', mk('quote_declined', '2027-01-06T10:00:00Z'));
  logRow(env2, 'enquiries', mk('quote_accepted', '2027-01-05T10:00:00Z'));
  env2.g.processPending(env2.ss, NOW);
  assert.equal(byQuote(env2, 'Talent Enquiries', 2001).Status, 'Unavailable');
});

test('completed moves an accepted document on and keeps who confirmed it', () => {
  const env = setup();
  const base = (type, body) => quote(type, 3001, 'EVT-0142 contract: DJ', people.dj, 900, '2027-01-09T10:00:00Z', { body });
  logRow(env, 'contracts', base('quote_accepted', { accepted: { accepted_on_behalf: false, when: '2027-01-10T09:00:00Z' } }));
  logRow(env, 'contracts', base('quote_completed', { accepted: { accepted_on_behalf: false, when: '2027-01-10T09:00:00Z' } }));
  env.g.processPending(env.ss, NOW);
  const c = byQuote(env, 'Talent Contracts', 3001);
  assert.equal(c.Status, 'Completed');
  assert.equal(c.Confirmation, 'Accepted by talent');
});

test('the same quote number on two accounts stays two separate documents', () => {
  const env = setup();
  logRow(env, 'enquiries', quote('quote_sent', 500, 'EVT-0142 availability', people.dj, 1, '2027-01-04T09:00:00Z'));
  logRow(env, 'contracts', quote('quote_sent', 500, 'EVT-0142 contract', people.dj, 1, '2027-01-04T09:00:00Z'));
  env.g.processPending(env.ss, NOW);
  assert.equal(byQuote(env, 'Talent Enquiries', 500)['Record Key'], 'enquiries:500');
  assert.equal(byQuote(env, 'Talent Contracts', 500)['Record Key'], 'contracts:500');
});

test('a bad row is logged as an error, and is recorded once the row is fixed and retried', () => {
  const env = setup();
  logRow(env, 'proposals', quote('quote_sent', 1001, 'EVT-0142 Gala', people.client, 1, '2027-01-05T10:00:00Z'));
  const log = env.ss.getSheetByName('Events Log');
  log.data[1][1] = 'Client proposal'; // a Zap with a typo in the account name
  env.g.processPending(env.ss, NOW);
  assert.deepEqual(logResults(env), ['Error']);
  assert.match(rows(env, 'Events Log')[0].Note, /Unknown account "Client proposal"/);
  assert.equal(rows(env, 'Errors').length, 1);

  log.data[1][1] = 'Client proposals';
  const result = env.g.retryErrors(env.ss, NOW);
  assert.equal(result.retried, 1);
  assert.deepEqual(logResults(env), ['Recorded']);
  assert.equal(rows(env, 'Client Proposals').length, 1);
});

test('missing quote numbers and unknown events are reported in plain words', () => {
  const g = load().g;
  assert.throws(() => g.parseLogRow({ Account: 'Talent contracts', Event: 'Quote Accepted', 'Quote Number': '' }), /Quote Number "" is missing/);
  assert.throws(() => g.parseLogRow({ Account: 'Talent contracts', Event: 'Quote Archived', 'Quote Number': '7' }), /Unknown event "Quote Archived"/);
  const ev = g.parseLogRow({ Account: 'talent CONTRACTS ', Event: 'Quote Accepted', 'Quote Number': '#0042', Total: '£1,250.50', 'Accepted On Behalf': 'Yes' });
  assert.equal(ev.account, 'contracts');
  assert.equal(ev.type, 'quote_accepted');
  assert.equal(ev.quoteNumber, '42');
  assert.equal(ev.total, 1250.5);
  assert.equal(ev.onBehalf, true);
});

test('a title without an event reference is still recorded and flagged', () => {
  const env = setup();
  logRow(env, 'proposals', quote('quote_sent', 1009, 'Spring Gala package', people.client, 1, '2027-01-05T10:00:00Z'));
  env.g.processPending(env.ss, NOW);
  assert.equal(rows(env, 'Events Log')[0].Note, 'No event reference in the title.');
  assert.equal(byQuote(env, 'Client Proposals', 1009)['Event Ref'], '');
});

test('statuses age: awaiting after 2 days, follow-up after 4, from Settings', () => {
  const env = setup();
  logRow(env, 'contracts', quote('quote_sent', 3005, 'EVT-0142 contract: host', people.singer, 1, '2027-01-10T09:00:00Z'));
  env.g.processPending(env.ss, new Date('2027-01-11T09:00:00Z'));
  let c = byQuote(env, 'Talent Contracts', 3005);
  assert.deepEqual([c.Status, c['Days Open'], c['Follow-up Due']], ['Issued', 1, '']);

  env.g.refreshStatuses(env.ss, new Date('2027-01-12T09:00:00Z'));
  c = byQuote(env, 'Talent Contracts', 3005);
  assert.deepEqual([c.Status, c['Follow-up Due']], ['Pending acceptance', '']);

  env.g.refreshStatuses(env.ss, new Date('2027-01-14T09:00:00Z'));
  assert.equal(byQuote(env, 'Talent Contracts', 3005)['Follow-up Due'], 'Yes');

  env.g.setSetting(env.ss, 'Follow-up after (days)', 10);
  env.g.refreshStatuses(env.ss, new Date('2027-01-14T09:00:00Z'));
  assert.equal(byQuote(env, 'Talent Contracts', 3005)['Follow-up Due'], '');
});

test('running again with nothing new changes nothing', () => {
  const env = setup();
  SAMPLES.forEach(([account, payload]) => logRow(env, account, payload));
  env.g.processPending(env.ss, NOW);
  const before = JSON.stringify(rows(env, 'Client Proposals'));
  const again = env.g.processPending(env.ss, NOW);
  assert.equal(again.rows, 0);
  assert.equal(JSON.stringify(rows(env, 'Client Proposals')), before);
});

test('columns can be moved or added in the sheet without breaking anything', () => {
  const env = setup();
  const sh = env.ss.getSheetByName('Client Proposals');
  sh.data[0] = sh.data[0].slice().reverse().concat(['My own column']);
  logRow(env, 'proposals', quote('quote_sent', 1001, 'EVT-0142 Gala', people.client, 10, '2027-01-05T10:00:00Z'));
  env.g.processPending(env.ss, NOW);
  const p = byQuote(env, 'Client Proposals', 1001);
  assert.equal(p['Event Ref'], 'EVT-0142');
  assert.equal(p.Value, 12);
});

test('only one run at a time: a second run while one is busy is skipped', () => {
  const env = setup();
  env.setLocked(true);
  assert.deepEqual({ ...env.g.processPending(env.ss, NOW) }, { skipped: 'busy' });
});

test('direct webhook: wrong token rejected, right token recorded straight away', () => {
  const env = setup();
  const token = env.g.readSettings(env.ss).webhookToken;
  const body = JSON.stringify(SAMPLES[0][1]);
  let res = JSON.parse(env.g.doPost({ parameter: { account: 'proposals', token: 'nope' }, postData: { contents: body } }).text);
  assert.equal(res.ok, false);
  assert.match(rows(env, 'Errors')[0].Reason, /wrong token/);

  res = JSON.parse(env.g.doPost({ parameter: { account: 'proposals', token }, postData: { contents: body } }).text);
  assert.equal(res.ok, true);
  assert.equal(res.summary.recorded, 1);
  assert.equal(rows(env, 'Events Log')[0].Source, 'webhook');
  assert.equal(byQuote(env, 'Client Proposals', 1001).Status, 'Sent');

  res = JSON.parse(env.g.doPost({ parameter: { account: 'proposals', token }, postData: { contents: '{oops' } }).text);
  assert.equal(res.error, 'bad json');
  res = JSON.parse(env.g.doPost({ parameter: { account: 'billing', token }, postData: { contents: body } }).text);
  assert.equal(res.error, 'unknown account');
});

test('the minute timer only does the full run when a new row is waiting', () => {
  const env = setup();
  assert.equal(env.g.hasPending(env.ss), false);
  logRow(env, 'proposals', SAMPLES[0][1]);
  assert.equal(env.g.hasPending(env.ss), true);
  env.g.timerProcess();
  assert.equal(env.g.hasPending(env.ss), false);
  assert.equal(rows(env, 'Client Proposals').length, 1);
});

test('the pasted file (dist/Code.gs) is up to date and behaves the same', () => {
  const fs = require('fs');
  const path = require('path');
  const built = fs.readFileSync(path.join(__dirname, '..', 'dist', 'Code.gs'), 'utf8');
  for (const f of fs.readdirSync(path.join(__dirname, '..', 'src')).filter((f) => f.endsWith('.js'))) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8').trim();
    assert.ok(built.includes(src), `${f} changed since the last build: run npm run build`);
  }
  const env = load({ bundle: true });
  env.ss.getSheetByName('Events').appendRow(['EVT-0142', 'Spring Gala', new Date('2027-03-20T00:00:00Z'), '', '', '']);
  SAMPLES.forEach(([account, payload]) => logRow(env, account, payload));
  assert.equal(env.g.processPending(env.ss, NOW).recorded, 16);
  assert.equal(byQuote(env, 'Talent Contracts', 3002).Status, 'Accepted on behalf, check');
});
