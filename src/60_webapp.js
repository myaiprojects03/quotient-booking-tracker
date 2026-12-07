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
