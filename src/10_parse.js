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
