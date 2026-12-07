// Booking tracker for Quotient + Google Sheets. Built from src/ by tools/build.js; edit src/, not this file.

// ---- 00_config.js ----
/**
 * Booking tracker: configuration shared by every module.
 *
 * Apps Script loads all .gs files into one global scope, so modules talk through plain
 * top-level names. The Node tests load the same files into one sandbox the same way.
 */

var SHEETS = {
  settings: 'Settings',
  events: 'Events',
  log: 'Events Log',
  proposals: 'Client Proposals',
  enquiries: 'Talent Enquiries',
  contracts: 'Talent Contracts',
  errors: 'Errors',
};

/** The three Quotient accounts. `label` is what each Zap writes into the Account column. */
var ACCOUNTS = {
  proposals: { label: 'Client proposals', sheet: SHEETS.proposals, contact: 'Client' },
  enquiries: { label: 'Talent enquiries', sheet: SHEETS.enquiries, contact: 'Talent' },
  contracts: { label: 'Talent contracts', sheet: SHEETS.contracts, contact: 'Talent' },
};

/** Quotient event names (webhook `event_name`) and the Zapier trigger names that map to them. */
var EVENT_TYPES = {
  quote_sent: ['quote sent', 'sent', 'new quote sent'],
  customer_viewed: ['customer viewed quote', 'viewed', 'quote viewed'],
  customer_question: ['customer asked question', 'question', 'question asked'],
  quote_accepted: ['quote accepted', 'accepted'],
  quote_declined: ['quote declined', 'declined'],
  quote_completed: ['quote completed', 'completed'],
};

/**
 * Lifecycle stages. A stage only moves forward (higher rank), so a late or repeated event
 * can never undo a later one. Two different outcomes at the same rank (accepted, declined)
 * are settled by whichever happened last.
 */
var STAGES = {
  sent: 1,
  viewed: 2,
  accepted: 4,
  declined: 4,
  completed: 5,
};

/** What each stage is called on each tab. */
var STAGE_LABELS = {
  proposals: { sent: 'Sent', viewed: 'Viewed', accepted: 'Accepted', declined: 'Declined', completed: 'Completed' },
  enquiries: { sent: 'Enquiry sent', viewed: 'Viewed', accepted: 'Available', declined: 'Unavailable', completed: 'Completed' },
  contracts: { sent: 'Issued', viewed: 'Viewed', accepted: 'Confirmed', declined: 'Declined', completed: 'Completed' },
};

/** Shown instead of Sent/Viewed once nobody has answered for the configured number of days. */
var WAITING_LABELS = {
  proposals: 'Awaiting response',
  enquiries: 'Awaiting reply',
  contracts: 'Pending acceptance',
};

/** A contract marked accepted by staff on the talent's behalf is not a confirmed booking yet. */
var ON_BEHALF_LABEL = 'Accepted on behalf, check';

/** Columns Zapier (or the webhook) writes, then the columns the script fills in. */
var LOG_COLUMNS = [
  'Received At', 'Account', 'Event', 'Quote Number', 'Title', 'Quote URL', 'Quote Status',
  'First Name', 'Last Name', 'Email', 'Company', 'Total', 'Currency', 'First Sent', 'Valid Until',
  'Event Time', 'Accepted On Behalf', 'Accepted On Behalf Who', 'Comments', 'Total Views', 'Question',
  'Source', 'Fingerprint', 'Result', 'Processed At', 'Note',
];

/** One row per Quotient document, on each of the three account tabs. */
var RECORD_COLUMNS = [
  'Record Key', 'Event Ref', 'Event Date', 'Event Name', 'Quote Number', 'Title', 'Contact', 'Email', 'Company',
  'Value', 'Currency', 'Issued', 'Valid Until', 'Views', 'Last Viewed', 'Questions', 'Response Date',
  'Stage', 'Status', 'Confirmation', 'Days Open', 'Follow-up Due', 'Link', 'Last Event', 'Last Updated', 'Notes',
];

var EVENT_COLUMNS = ['Event Ref', 'Event Name', 'Event Date', 'Client', 'Venue', 'Notes'];

var ERROR_COLUMNS = ['When', 'Where', 'Log Row', 'Reason', 'Details'];

var SETTINGS_DEFAULTS = [
  ['Awaiting response after (days)', 2, 'Sent or viewed with no answer for this long shows as awaiting.'],
  ['Follow-up after (days)', 4, 'Open documents older than this are flagged for follow-up.'],
  ['Event reference pattern', 'EVT-\\d{3,6}', 'How an event reference looks inside a Quotient title.'],
  ['Alert email', '', 'Where error alerts go. Empty means the sheet owner.'],
  ['Webhook token', '', 'Secret for the direct webhook URL. Filled in by Setup.'],
];

// ---- 10_parse.js ----
/**
 * Turns one Events Log row (written by Zapier or by the direct webhook) into a clean event.
 * Anything that cannot be understood throws a ParseError with a reason a person can act on.
 */

function ParseError(message) {
  this.name = 'ParseError';
  this.message = message;
}
ParseError.prototype = Object.create(Error.prototype);

/** "Client proposals", "proposals", "Client Proposals " -> "proposals". */
function accountKey(value) {
  var v = String(value == null ? '' : value).trim().toLowerCase();
  if (!v) throw new ParseError('Account is empty. Each Zap must write the account name in the Account column.');
  for (var key in ACCOUNTS) {
    if (v === key || v === ACCOUNTS[key].label.toLowerCase()) return key;
  }
  throw new ParseError('Unknown account "' + value + '". Use one of: ' +
    Object.keys(ACCOUNTS).map(function (k) { return ACCOUNTS[k].label; }).join(', ') + '.');
}

/** "Quote Accepted", "quote_accepted", "accepted" -> "quote_accepted". */
function eventType(value) {
  var v = String(value == null ? '' : value).trim().toLowerCase();
  if (!v) throw new ParseError('Event is empty. Each Zap must write the event name in the Event column.');
  var snake = v.replace(/[\s-]+/g, '_');
  if (EVENT_TYPES[snake]) return snake;
  for (var key in EVENT_TYPES) {
    if (EVENT_TYPES[key].indexOf(v) >= 0) return key;
  }
  throw new ParseError('Unknown event "' + value + '".');
}

function text(value) {
  return value == null ? '' : String(value).trim();
}

/** Dates arrive as Date objects (from the sheet) or as ISO strings (from Quotient). */
function toDate(value) {
  if (value == null || value === '') return null;
  if (Object.prototype.toString.call(value) === '[object Date]') return isNaN(value.getTime()) ? null : value;
  var d = new Date(String(value).trim());
  return isNaN(d.getTime()) ? null : d;
}

/** "1,250.00", "$1250", 1250 -> 1250. Empty -> null. */
function toNumber(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return isFinite(value) ? value : null;
  var cleaned = String(value).replace(/[^0-9.\-]/g, '');
  if (!cleaned || cleaned === '-' || cleaned === '.') return null;
  var n = Number(cleaned);
  return isFinite(n) ? n : null;
}

function toBool(value) {
  if (value === true) return true;
  var v = text(value).toLowerCase();
  return v === 'true' || v === 'yes' || v === '1';
}

/** Quotient quote numbers are whole numbers, per account. "#1249" -> "1249". */
function quoteNumber(value) {
  var v = text(value).replace(/^#/, '');
  if (!/^\d+$/.test(v)) throw new ParseError('Quote Number "' + value + '" is missing or not a number.');
  return String(Number(v));
}

/** One log row (an object keyed by LOG_COLUMNS) -> a clean event. */
function parseLogRow(row) {
  var type = eventType(row['Event']);
  var ev = {
    account: accountKey(row['Account']),
    type: type,
    quoteNumber: quoteNumber(row['Quote Number']),
    title: text(row['Title']),
    url: text(row['Quote URL']),
    quoteStatus: text(row['Quote Status']),
    firstName: text(row['First Name']),
    lastName: text(row['Last Name']),
    email: text(row['Email']).toLowerCase(),
    company: text(row['Company']),
    total: toNumber(row['Total']),
    currency: text(row['Currency']).toUpperCase(),
    firstSent: toDate(row['First Sent']),
    validUntil: toDate(row['Valid Until']),
    when: toDate(row['Event Time']),
    onBehalf: toBool(row['Accepted On Behalf']),
    onBehalfWho: text(row['Accepted On Behalf Who']),
    comments: text(row['Comments']),
    views: toNumber(row['Total Views']),
    question: text(row['Question']),
    receivedAt: toDate(row['Received At']),
  };
  if (!ev.when && type === 'quote_sent') ev.when = ev.firstSent;
  return ev;
}

/**
 * A Quotient webhook payload -> a log row, so both routes share one processing path.
 * Field names follow Quotient's webhook documentation.
 */
function webhookToRow(payload, account, receivedAt) {
  if (!payload || typeof payload !== 'object') throw new ParseError('Webhook body is not JSON.');
  var p = payload;
  var who = p.quote_for || p.for || {};
  if (typeof who !== 'object') who = {};
  var detail = p.accepted || p.declined || p.viewed || p.question || {};
  return {
    'Received At': receivedAt || new Date(),
    'Account': account,
    'Event': p.event_name,
    'Quote Number': p.quote_number,
    'Title': p.title,
    'Quote URL': p.quote_url,
    'Quote Status': p.quote_status,
    'First Name': who.name_first,
    'Last Name': who.name_last,
    'Email': who.email,
    'Company': who.company_name,
    'Total': p.total_includes_tax != null ? p.total_includes_tax : p.total_excludes_tax,
    'Currency': p.currency,
    'First Sent': p.first_sent,
    'Valid Until': p.valid_until,
    'Event Time': detail.when || (p.event_name === 'quote_sent' ? p.first_sent : ''),
    'Accepted On Behalf': p.accepted ? p.accepted.accepted_on_behalf : '',
    'Accepted On Behalf Who': p.accepted ? p.accepted.accepted_on_behalf_who : '',
    'Comments': detail.comments || '',
    'Total Views': p.viewed ? p.viewed.total_views : '',
    'Question': p.question ? p.question.text : '',
    'Source': 'webhook',
  };
}

// ---- 20_match.js ----
/**
 * Links documents to events and recognises repeats.
 */

/** The event reference inside a Quotient title, e.g. "EVT-0142 Spring Gala: DJ" -> "EVT-0142". */
function extractEventRef(title, pattern) {
  var re = new RegExp('\\b(' + (pattern || 'EVT-\\d{3,6}') + ')\\b', 'i');
  var m = re.exec(text(title));
  return m ? m[1].toUpperCase() : '';
}

/** One Quotient document on one account. Quote numbers repeat across accounts, so both are needed. */
function recordKey(ev) {
  return ev.account + ':' + ev.quoteNumber;
}

function isoOrEmpty(d) {
  return d ? d.toISOString() : '';
}

/**
 * Identity of one real-world event. The same event delivered twice (a Zap replay, a webhook
 * retry, or both routes switched on) gets the same fingerprint and is recorded once.
 */
function fingerprint(ev) {
  var parts = [ev.account, ev.type, ev.quoteNumber, isoOrEmpty(ev.when)];
  if (ev.type === 'customer_viewed') parts.push(ev.views == null ? '' : String(ev.views));
  if (ev.type === 'customer_question') parts.push(ev.question.slice(0, 200));
  return parts.join('|');
}

// ---- 30_status.js ----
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

// ---- 40_store.js ----
/**
 * Reads and writes whole tabs. Columns are found by their header text, so moving or
 * adding columns in the sheet does not break anything.
 */

function getSheet(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh) throw new Error('The "' + name + '" tab is missing. Run Booking tracker > Set up sheets.');
  return sh;
}

/** Reads a tab into { sheet, header, index, rows }, where each row is an object keyed by header. */
function readTable(ss, name, columns) {
  var sh = getSheet(ss, name);
  var lastRow = sh.getLastRow();
  var lastCol = Math.max(sh.getLastColumn(), 1);
  var values = lastRow >= 1 ? sh.getRange(1, 1, lastRow, lastCol).getValues() : [[]];
  var header = values[0].map(function (h) { return text(h); });
  var missing = columns.filter(function (c) { return header.indexOf(c) < 0; });
  if (missing.length) {
    throw new Error('The "' + name + '" tab is missing column(s): ' + missing.join(', ') + '. Run Booking tracker > Set up sheets.');
  }
  var rows = [];
  for (var i = 1; i < values.length; i++) {
    var row = { _row: i + 1 };
    var blank = true;
    for (var j = 0; j < header.length; j++) {
      if (!header[j]) continue;
      row[header[j]] = values[i][j];
      if (values[i][j] !== '' && values[i][j] != null) blank = false;
    }
    if (!blank) rows.push(row);
  }
  return { sheet: sh, header: header, rows: rows, name: name, raw: values };
}

/** Writes rows back under the header, in the sheet's own column order. */
function writeTable(table) {
  var sh = table.sheet;
  var width = table.header.length;
  var old = sh.getLastRow() - 1;
  if (table.rows.length) {
    var out = table.rows.map(function (row) {
      return table.header.map(function (h) { return h && row[h] != null ? row[h] : ''; });
    });
    sh.getRange(2, 1, out.length, width).setValues(out);
  }
  if (old > table.rows.length) {
    sh.getRange(table.rows.length + 2, 1, old - table.rows.length, width).clearContent();
  }
}

/**
 * Writes the given columns back for every row that existed when the tab was read, one call
 * per column. Rows added afterwards (by a Zap running at the same time) are left alone.
 */
function writeColumns(table, columns) {
  var count = table.raw.length - 1;
  if (count < 1) return;
  var byRow = {};
  table.rows.forEach(function (r) { byRow[r._row] = r; });
  columns.forEach(function (c) {
    var col = table.header.indexOf(c);
    var out = [];
    for (var i = 1; i <= count; i++) {
      var row = byRow[i + 1];
      var v = row ? row[c] : table.raw[i][col];
      out.push([v == null ? '' : v]);
    }
    table.sheet.getRange(2, col + 1, count, 1).setValues(out);
  });
}

function appendRow(ss, name, columns, obj) {
  var sh = getSheet(ss, name);
  var header = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0].map(text);
  sh.appendRow(header.map(function (h) { return obj[h] == null ? '' : obj[h]; }));
}

function readSettings(ss) {
  var sh = ss.getSheetByName(SHEETS.settings);
  var map = {};
  if (sh && sh.getLastRow() >= 1) {
    sh.getRange(1, 1, sh.getLastRow(), 2).getValues().forEach(function (r) { map[text(r[0])] = r[1]; });
  }
  function num(key, fallback) {
    var n = Number(map[key]);
    return isFinite(n) && map[key] !== '' && map[key] != null ? n : fallback;
  }
  return {
    awaitingDays: num('Awaiting response after (days)', 2),
    followUpDays: num('Follow-up after (days)', 4),
    eventRefPattern: text(map['Event reference pattern']) || 'EVT-\\d{3,6}',
    alertEmail: text(map['Alert email']),
    webhookToken: text(map['Webhook token']),
  };
}

function readEvents(ss) {
  var byRef = {};
  readTable(ss, SHEETS.events, EVENT_COLUMNS).rows.forEach(function (r) {
    var ref = text(r['Event Ref']).toUpperCase();
    if (ref) byRef[ref] = r;
  });
  return byRef;
}

// ---- 50_process.js ----
/**
 * Processes new Events Log rows into the three account tabs.
 *
 * Every log row is handled exactly once and gets a Result:
 *   Recorded   the event updated (or created) its document's row
 *   Duplicate  the same event was already recorded, nothing changed
 *   Error      it could not be read; the reason is in Note and on the Errors tab
 * Safe to run any number of times, from the timer, the menu and the webhook at once.
 */

var PROCESS_COLUMNS = ['Fingerprint', 'Result', 'Processed At', 'Note'];

function processPending(ss, now) {
  ss = ss || SpreadsheetApp.getActive();
  now = now || new Date();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { skipped: 'busy' };
  try {
    return processLocked(ss, now);
  } finally {
    lock.releaseLock();
  }
}

function processLocked(ss, now) {
  var settings = readSettings(ss);
  var eventsByRef = readEvents(ss);
  var log = readTable(ss, SHEETS.log, LOG_COLUMNS);
  var tables = {};
  var indexes = {};
  Object.keys(ACCOUNTS).forEach(function (key) {
    tables[key] = readTable(ss, ACCOUNTS[key].sheet, RECORD_COLUMNS);
    indexes[key] = {};
    tables[key].rows.forEach(function (r, i) { indexes[key][text(r['Record Key'])] = i; });
  });

  var seen = {};
  log.rows.forEach(function (row) {
    var fp = text(row['Fingerprint']);
    if (fp && text(row['Result']) && text(row['Result']) !== 'Error' && !seen[fp]) seen[fp] = row._row;
  });

  var pending = log.rows.filter(function (row) { return !text(row['Result']); });
  var summary = { recorded: 0, duplicate: 0, error: 0, rows: pending.length };
  var errors = [];

  pending.forEach(function (row) {
    row['Processed At'] = now;
    try {
      var ev = parseLogRow(row);
      var fp = fingerprint(ev);
      row['Fingerprint'] = fp;
      if (seen[fp]) {
        row['Result'] = 'Duplicate';
        row['Note'] = 'Same event as log row ' + seen[fp] + '.';
        summary.duplicate++;
        return;
      }
      var table = tables[ev.account];
      var key = recordKey(ev);
      var at = indexes[ev.account][key];
      var before = at == null ? {} : table.rows[at];
      var after = applyEvent(before, ev, settings.eventRefPattern, now);
      if (at == null) {
        indexes[ev.account][key] = table.rows.length;
        table.rows.push(after);
      } else {
        table.rows[at] = after;
      }
      seen[fp] = row._row;
      row['Result'] = 'Recorded';
      row['Note'] = after['Event Ref'] ? '' : 'No event reference in the title.';
      summary.recorded++;
    } catch (err) {
      row['Result'] = 'Error';
      row['Note'] = err.message;
      errors.push({ 'When': now, 'Where': 'Events Log', 'Log Row': row._row, 'Reason': err.message,
        'Details': [row['Account'], row['Event'], row['Quote Number']].map(text).join(' | ') });
      summary.error++;
    }
  });

  Object.keys(ACCOUNTS).forEach(function (key) {
    tables[key].rows.forEach(function (r) { deriveRecord(r, key, settings, eventsByRef, now); });
    writeTable(tables[key]);
  });
  if (pending.length) writeColumns(log, PROCESS_COLUMNS);
  errors.forEach(function (e) { appendRow(ss, SHEETS.errors, ERROR_COLUMNS, e); });
  return summary;
}

/** Recomputes time-based columns (Status, Days Open, Follow-up Due) without new events. */
function refreshStatuses(ss, now) {
  ss = ss || SpreadsheetApp.getActive();
  now = now || new Date();
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return { skipped: 'busy' };
  try {
    var settings = readSettings(ss);
    var eventsByRef = readEvents(ss);
    Object.keys(ACCOUNTS).forEach(function (key) {
      var t = readTable(ss, ACCOUNTS[key].sheet, RECORD_COLUMNS);
      t.rows.forEach(function (r) { deriveRecord(r, key, settings, eventsByRef, now); });
      writeTable(t);
    });
    return { ok: true };
  } finally {
    lock.releaseLock();
  }
}

/**
 * Sends an Error row back for another try (after the cause is fixed, for example a Zap that
 * wrote the wrong account name was corrected in the row).
 */
function retryErrors(ss, now) {
  ss = ss || SpreadsheetApp.getActive();
  var log = readTable(ss, SHEETS.log, LOG_COLUMNS);
  var count = 0;
  log.rows.forEach(function (row) {
    if (text(row['Result']) === 'Error') {
      PROCESS_COLUMNS.forEach(function (c) { row[c] = ''; });
      count++;
    }
  });
  if (count) writeColumns(log, PROCESS_COLUMNS);
  var result = processPending(ss, now);
  result.retried = count;
  return result;
}

// ---- 60_webapp.js ----
/**
 * Direct webhook route: Quotient can post events straight to this web app, without Zapier.
 * Used as a backup route and for testing. Each Quotient account gets its own URL:
 *   <web app URL>?account=proposals&token=<Webhook token>
 * Quotient webhooks are not signed, so the token in the URL is what keeps strangers out.
 */

function doPost(e) {
  var ss = SpreadsheetApp.getActive();
  var settings = readSettings(ss);
  var params = (e && e.parameter) || {};
  if (!settings.webhookToken || params.token !== settings.webhookToken) {
    appendRow(ss, SHEETS.errors, ERROR_COLUMNS, { 'When': new Date(), 'Where': 'Webhook',
      'Reason': 'Rejected: missing or wrong token.', 'Details': 'account=' + text(params.account) });
    return reply({ ok: false, error: 'unauthorised' });
  }
  var payload;
  try {
    payload = JSON.parse((e.postData && e.postData.contents) || '');
  } catch (err) {
    appendRow(ss, SHEETS.errors, ERROR_COLUMNS, { 'When': new Date(), 'Where': 'Webhook',
      'Reason': 'Body is not valid JSON.', 'Details': text(e.postData && e.postData.contents).slice(0, 300) });
    return reply({ ok: false, error: 'bad json' });
  }
  var account = params.account;
  try {
    accountKey(account);
  } catch (err) {
    appendRow(ss, SHEETS.errors, ERROR_COLUMNS, { 'When': new Date(), 'Where': 'Webhook', 'Reason': err.message, 'Details': '' });
    return reply({ ok: false, error: 'unknown account' });
  }
  appendRow(ss, SHEETS.log, LOG_COLUMNS, webhookToRow(payload, ACCOUNTS[accountKey(account)].label, new Date()));
  var summary = processPending(ss);
  return reply({ ok: true, summary: summary });
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ---- 70_setup.js ----
/**
 * Menu, one-click setup and timers.
 */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Booking tracker')
    .addItem('Process new events now', 'menuProcess')
    .addItem('Refresh statuses', 'menuRefresh')
    .addItem('Retry errors', 'menuRetry')
    .addSeparator()
    .addItem('Set up sheets', 'menuSetup')
    .addItem('Install timers', 'installTriggers')
    .addItem('Show webhook URLs', 'menuWebhookUrls')
    .addToUi();
}

function menuProcess() {
  var s = processPending();
  toast(s.skipped ? 'Another run is in progress, try again in a moment.'
    : s.rows + ' new: ' + s.recorded + ' recorded, ' + s.duplicate + ' duplicate, ' + s.error + ' error.');
}

function menuRefresh() {
  refreshStatuses();
  toast('Statuses refreshed.');
}

function menuRetry() {
  var s = retryErrors();
  toast(s.retried + ' retried: ' + s.recorded + ' recorded, ' + s.error + ' still failing.');
}

function menuSetup() {
  setupSheets(SpreadsheetApp.getActive());
  toast('Sheets are ready.');
}

function toast(msg) {
  SpreadsheetApp.getActive().toast(msg, 'Booking tracker', 6);
}

/**
 * Creates any missing tab and any missing column. Never deletes or reorders anything,
 * so it is safe to run again on a sheet that already has data.
 */
function setupSheets(ss) {
  ensureTab(ss, SHEETS.events, EVENT_COLUMNS);
  ensureTab(ss, SHEETS.log, LOG_COLUMNS);
  Object.keys(ACCOUNTS).forEach(function (k) { ensureTab(ss, ACCOUNTS[k].sheet, RECORD_COLUMNS); });
  ensureTab(ss, SHEETS.errors, ERROR_COLUMNS);

  var settings = ss.getSheetByName(SHEETS.settings) || ss.insertSheet(SHEETS.settings);
  var have = settings.getLastRow() >= 1
    ? settings.getRange(1, 1, settings.getLastRow(), 1).getValues().map(function (r) { return text(r[0]); }) : [];
  if (have.indexOf('Setting') < 0 && settings.getLastRow() === 0) settings.appendRow(['Setting', 'Value', 'What it does']);
  SETTINGS_DEFAULTS.forEach(function (row) {
    if (have.indexOf(row[0]) < 0) settings.appendRow(row);
  });
  var token = readSettings(ss).webhookToken;
  if (!token) setSetting(ss, 'Webhook token', newToken());
}

function ensureTab(ss, name, columns) {
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  var width = Math.max(sh.getLastColumn(), 1);
  var header = sh.getLastRow() >= 1 ? sh.getRange(1, 1, 1, width).getValues()[0].map(text) : [];
  var missing = columns.filter(function (c) { return header.indexOf(c) < 0; });
  if (!missing.length) return sh;
  var start = header.filter(Boolean).length + 1;
  sh.getRange(1, start, 1, missing.length).setValues([missing]);
  if (sh.setFrozenRows) {
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, start + missing.length - 1).setFontWeight('bold');
  }
  return sh;
}

function setSetting(ss, key, value) {
  var sh = ss.getSheetByName(SHEETS.settings);
  var keys = sh.getRange(1, 1, sh.getLastRow(), 1).getValues().map(function (r) { return text(r[0]); });
  var at = keys.indexOf(key);
  if (at < 0) sh.appendRow([key, value]);
  else sh.getRange(at + 1, 2, 1, 1).setValues([[value]]);
}

function newToken() {
  return Utilities.getUuid().replace(/-/g, '');
}

/** Process new log rows every minute; refresh time-based statuses every morning. */
function installTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (['timerProcess', 'timerRefresh'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('timerProcess').timeBased().everyMinutes(1).create();
  ScriptApp.newTrigger('timerRefresh').timeBased().everyDays(1).atHour(7).create();
  toast('Timers installed: new events every minute, statuses every morning.');
}

/** Runs every minute, so it first checks cheaply whether anything is waiting. */
function timerProcess() {
  var ss = SpreadsheetApp.getActive();
  if (hasPending(ss)) processPending(ss);
}

/** True when some log row has an Account but no Result yet. Reads two columns only. */
function hasPending(ss) {
  var sh = ss.getSheetByName(SHEETS.log);
  var last = sh ? sh.getLastRow() : 0;
  if (last < 2) return false;
  var header = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(text);
  var account = sh.getRange(2, header.indexOf('Account') + 1, last - 1, 1).getValues();
  var result = sh.getRange(2, header.indexOf('Result') + 1, last - 1, 1).getValues();
  for (var i = 0; i < account.length; i++) {
    if (text(account[i][0]) && !text(result[i][0])) return true;
  }
  return false;
}

function timerRefresh() {
  refreshStatuses();
}

function menuWebhookUrls() {
  var url = ScriptApp.getService().getUrl();
  var token = readSettings(SpreadsheetApp.getActive()).webhookToken;
  var ui = SpreadsheetApp.getUi();
  if (!url) {
    ui.alert('Deploy the script as a web app first (Deploy > New deployment > Web app), then run this again.');
    return;
  }
  ui.alert('Webhook URLs (one per Quotient account):\n\n' + Object.keys(ACCOUNTS).map(function (k) {
    return ACCOUNTS[k].label + ':\n' + url + '?account=' + k + '&token=' + token;
  }).join('\n\n'));
}
