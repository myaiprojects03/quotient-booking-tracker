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
