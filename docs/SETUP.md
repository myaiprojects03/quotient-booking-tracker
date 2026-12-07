# Setup

## Phase 1: the sheet and the script

Everything here is free: a Google account, Google Sheets and Apps Script.

### 1. Create the sheet

1. Go to sheets.google.com and create a blank spreadsheet. Name it **Booking Tracker**.
2. **File > Settings**, set **Time zone** to **(GMT+00:00) London**, then **Save settings**.

### 2. Add the script

1. **Extensions > Apps Script**. A new tab opens with a file called `Code.gs`.
2. Delete everything in `Code.gs`.
3. Open `dist/Code.gs` from this project in VS Code, select all (**Cmd + A**), copy, and paste it into the Apps Script editor.
4. Click the **Save** icon. Name the project **Booking Tracker** when asked.

### 3. Create the tabs

1. Go back to the sheet tab and reload the page. A **Booking tracker** menu appears after a few seconds.
2. **Booking tracker > Set up sheets.** Google asks for permission the first time:
   - **Continue**, then choose your account.
   - On "Google hasn't verified this app", click **Advanced**, then **Go to Booking Tracker (unsafe)**. It is your own script.
   - **Allow**.
3. Run **Set up sheets** once more after allowing. You now have these tabs: Events, Events Log, Client Proposals, Talent Enquiries, Talent Contracts, Errors, Settings.

### 4. Add two events

On the **Events** tab, add:

| Event Ref | Event Name | Event Date | Client | Venue |
|---|---|---|---|---|
| EVT-0142 | Spring Gala | a date about 3 months from today | Hart & Co Events | Riverside Hall |
| EVT-0157 | Product launch | a date about 2 months from today | Northwind Ltd | Studio 4 |

### 5. Turn on the web address (for testing)

1. In the Apps Script tab: **Deploy > New deployment**.
2. Click the gear next to "Select type" and choose **Web app**.
3. **Execute as: Me**. **Who has access: Anyone**. Click **Deploy**.
4. Copy the **Web app URL** into a private note.
5. Copy the **Webhook token** from the **Settings** tab into the same note. Don't paste either one in chat.

### 6. Send the test booking

In the VS Code terminal, in this project folder:

```bash
node tools/send-samples.js "<Web app URL>" "<Webhook token>"
```

Each of the 16 lines should end in `ok`. It sends one realistic booking: a client proposal, three talent enquiries and two contracts for EVT-0142, plus an open proposal for EVT-0157.

### 7. Check the result

| Tab | Quote | Status |
|---|---|---|
| Client Proposals | 1001 | Accepted (2 views, 1 question) |
| Client Proposals | 1002 | Awaiting response, Follow-up Due: Yes |
| Talent Enquiries | 2001 | Available |
| Talent Enquiries | 2002 | Unavailable |
| Talent Enquiries | 2003 | Awaiting reply, Follow-up Due: Yes |
| Talent Contracts | 3001 | Confirmed |
| Talent Contracts | 3002 | Accepted on behalf, check |

Every row shows its Event Ref, Event Name and Event Date. The **Events Log** shows `Recorded` for all 16 rows.

Run the same command a second time. All 16 new log rows show `Duplicate`, and nothing else changes.

### 8. Turn on the timer

**Booking tracker > Install timers.** New log rows are processed every minute, and statuses are refreshed every morning.
