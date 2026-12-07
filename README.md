# Quotient to Google Sheets booking tracker

Tracks client proposals, talent availability enquiries and talent contracts from three Quotient accounts in one Google Sheet.

Each Quotient event (sent, viewed, question, accepted, declined, completed) arrives through Zapier, or straight from Quotient's webhooks. It is recorded once against its document, which is linked to its event by the event reference in the quote title.

## How it works

1. **Zapier** (or a Quotient webhook) appends each event to the **Events Log** tab.
2. **Apps Script** reads new log rows every minute and does the following:
   - reads and checks each row
   - skips anything already recorded (duplicate prevention)
   - updates or creates the document's row on Client Proposals, Talent Enquiries or Talent Contracts
3. **Statuses** only move forward, so late or repeated events can't undo newer ones. Open documents turn into "awaiting" and "follow-up due" after the number of days set on the Settings tab.
4. **Contracts** that staff mark as accepted on the talent's behalf show as "Accepted on behalf, check", not as confirmed.

## Project layout

| Path | What it is |
|---|---|
| `src/` | Apps Script source, one file per concern |
| `dist/Code.gs` | All of `src/` in one file, to paste into the Apps Script editor (`npm run build`) |
| `tests/` | Node tests that run the script against an in-memory Google Sheet |
| `samples/` | Sample Quotient webhook payloads for one full booking |
| `tools/send-samples.js` | Sends the samples to the deployed web app |
| `docs/SETUP.md` | Step-by-step setup |

## Tests

```bash
npm test
```

No packages to install; it needs Node 20 or newer.
