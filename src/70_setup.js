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
