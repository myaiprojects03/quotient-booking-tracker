// Sends the sample Quotient events to your deployed web app, as Quotient's own webhooks would.
// Usage: node tools/send-samples.js "<web app URL>" "<Webhook token>"

const [url, token] = process.argv.slice(2);
if (!url || !token) {
  console.error('Usage: node tools/send-samples.js "<web app URL>" "<Webhook token>"');
  process.exit(1);
}
const { make } = require('../samples/build');
// Dates start 10 days ago, so the open documents show as awaiting and due for follow-up.
const base = new Date(Date.now() - 10 * 86400000);
base.setUTCHours(0, 0, 0, 0);
const samples = make(base);

(async () => {
  for (const [account, payload] of samples) {
    const f = `${account} ${payload.event_name} #${payload.quote_number}`;
    const target = `${url}?account=${encodeURIComponent(account)}&token=${encodeURIComponent(token)}`;
    const res = await fetch(target, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const textBody = await res.text();
    let out;
    try { out = JSON.parse(textBody); } catch { out = { ok: false, error: textBody.slice(0, 120) }; }
    console.log(`${f.padEnd(48)} ${out.ok ? 'ok' : 'FAILED: ' + out.error}`);
    await new Promise((r) => setTimeout(r, Number(process.env.SEND_DELAY_MS || 1000)));
  }
})();
