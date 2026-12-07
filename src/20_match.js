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
