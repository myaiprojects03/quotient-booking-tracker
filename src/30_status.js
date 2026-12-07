/**
 * Applies one event to a document's record, and works out the status shown on the dashboard.
 * Records are plain objects keyed by RECORD_COLUMNS.
 */

var EVENT_STAGE = {
  quote_sent: 'sent',
  customer_viewed: 'viewed',
  customer_question: null, // a question never changes the stage
  quote_accepted: 'accepted',
  quote_declined: 'declined',
  quote_completed: 'completed',
};

var EVENT_LABEL = {
  quote_sent: 'Sent',
  customer_viewed: 'Viewed',
  customer_question: 'Question',
  quote_accepted: 'Accepted',
  quote_declined: 'Declined',
  quote_completed: 'Completed',
};

var DAY_MS = 24 * 60 * 60 * 1000;

function stageKey(record) {
  return text(record['Stage']).toLowerCase();
}

function later(a, b) {
  if (!a) return b;
  if (!b) return a;
  return b.getTime() > a.getTime() ? b : a;
}

function earlier(a, b) {
  if (!a) return b;
  if (!b) return a;
  return b.getTime() < a.getTime() ? b : a;
}

function contactName(ev) {
  return [ev.firstName, ev.lastName].filter(Boolean).join(' ');
}

function appendNote(record, note) {
  var existing = text(record['Notes']);
  if (existing.indexOf(note) >= 0) return;
  record['Notes'] = existing ? existing + '\n' + note : note;
}

/** yyyy-mm-dd in the spreadsheet's time zone (UTC outside Apps Script, e.g. in tests). */
function shortDate(d) {
  if (!d) return 'unknown date';
  if (typeof Utilities !== 'undefined' && Utilities.formatDate && typeof SpreadsheetApp !== 'undefined') {
    var tz = SpreadsheetApp.getActive().getSpreadsheetTimeZone();
    if (tz) return Utilities.formatDate(d, tz, 'yyyy-MM-dd');
  }
  return d.toISOString().slice(0, 10);
}

/**
 * Should `stage` (seen at `when`) replace the record's current stage?
 * Forward moves always win. A different outcome at the same rank (accepted vs declined)
 * wins only if it happened later. Nothing moves backwards.
 */
function stageWins(record, stage, when) {
  var current = stageKey(record);
  if (!current) return true;
  var rankNow = STAGES[current] || 0;
  var rankNew = STAGES[stage];
  if (rankNew > rankNow) return true;
  if (rankNew < rankNow || stage === current) return false;
  var decidedAt = toDate(record['Response Date']);
  return !!(when && (!decidedAt || when.getTime() > decidedAt.getTime()));
}

/**
 * Returns the record updated with `ev`. `record` may be empty (a new document).
 * Identity fields fill in from any event, so the record is complete even when events
 * arrive out of order (for example "accepted" before "sent").
 */
function applyEvent(record, ev, eventRefPattern, now) {
  var r = {};
  RECORD_COLUMNS.forEach(function (c) { r[c] = record[c] == null ? '' : record[c]; });

  r['Record Key'] = recordKey(ev);
  r['Quote Number'] = ev.quoteNumber;
  if (ev.title) r['Title'] = ev.title;
  var ref = extractEventRef(ev.title || r['Title'], eventRefPattern);
  if (ref) r['Event Ref'] = ref;
  if (contactName(ev)) r['Contact'] = contactName(ev);
  if (ev.email) r['Email'] = ev.email;
  if (ev.company) r['Company'] = ev.company;
  if (ev.total != null) r['Value'] = ev.total;
  if (ev.currency) r['Currency'] = ev.currency;
  if (ev.validUntil) r['Valid Until'] = ev.validUntil;
  if (ev.url) r['Link'] = ev.url;
  var issued = earlier(toDate(r['Issued']), ev.firstSent || (ev.type === 'quote_sent' ? ev.when : null));
  if (issued) r['Issued'] = issued;

  if (ev.type === 'customer_viewed') {
    var seen = Number(r['Views']) || 0;
    r['Views'] = ev.views != null ? Math.max(seen, ev.views) : seen + 1;
    var lastViewed = later(toDate(r['Last Viewed']), ev.when);
    if (lastViewed) r['Last Viewed'] = lastViewed;
  }

  if (ev.type === 'customer_question') {
    r['Questions'] = (Number(r['Questions']) || 0) + 1;
    if (ev.question) appendNote(r, 'Question ' + shortDate(ev.when) + ': ' + ev.question.slice(0, 300));
  }

  var stage = EVENT_STAGE[ev.type];
  if (stage && stageWins(r, stage, ev.when)) {
    r['Stage'] = stage.charAt(0).toUpperCase() + stage.slice(1);
    if (stage === 'accepted' || stage === 'declined') {
      if (ev.when) r['Response Date'] = ev.when;
      r['Confirmation'] = confirmationText(ev);
    }
  }
  if (ev.type === 'quote_completed' && !r['Response Date'] && ev.when) r['Response Date'] = ev.when;
  if ((ev.type === 'quote_declined' || ev.type === 'quote_accepted') && ev.comments) {
    appendNote(r, EVENT_LABEL[ev.type] + ' ' + shortDate(ev.when) + ': ' + ev.comments.slice(0, 300));
  }

  r['Last Event'] = EVENT_LABEL[ev.type] + (ev.when ? ' ' + shortDate(ev.when) : '');
  r['Last Updated'] = now;
  return r;
}

/** Who confirmed it. For contracts this decides whether the booking is really confirmed. */
function confirmationText(ev) {
  if (ev.type === 'quote_declined') return ev.onBehalf ? 'Declined on their behalf' : 'Declined by ' + (ACCOUNTS[ev.account].contact.toLowerCase());
  if (ev.onBehalf) return 'Accepted on behalf' + (ev.onBehalfWho ? ' by ' + ev.onBehalfWho : '');
  return 'Accepted by ' + ACCOUNTS[ev.account].contact.toLowerCase();
}

/**
 * Fills the columns that depend on time and on the Events tab: Status, Days Open,
 * Follow-up Due, Event Name and Event Date. Run after every batch and once a day.
 */
function deriveRecord(r, account, settings, eventsByRef, now) {
  var stage = stageKey(r);
  var labels = STAGE_LABELS[account];
  var open = stage === 'sent' || stage === 'viewed';
  var issued = toDate(r['Issued']);
  var days = open && issued ? Math.max(0, Math.floor((now.getTime() - issued.getTime()) / DAY_MS)) : '';

  var status = labels[stage] || r['Stage'];
  if (open && days !== '' && days >= settings.awaitingDays) status = WAITING_LABELS[account];
  if (stage === 'accepted' && account === 'contracts' && /on behalf/i.test(text(r['Confirmation']))) {
    status = ON_BEHALF_LABEL;
  }
  r['Status'] = status;
  r['Days Open'] = days;
  r['Follow-up Due'] = open && days !== '' && days >= settings.followUpDays ? 'Yes' : '';

  var ev = eventsByRef[text(r['Event Ref']).toUpperCase()];
  r['Event Name'] = ev ? ev['Event Name'] : '';
  r['Event Date'] = ev ? ev['Event Date'] : '';
  return r;
}
