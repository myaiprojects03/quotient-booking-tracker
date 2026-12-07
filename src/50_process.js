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
