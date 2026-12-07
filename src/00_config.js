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
