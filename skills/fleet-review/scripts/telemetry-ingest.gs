// Fleet Review telemetry ingest: a Google Apps Script bound to the telemetry sheet.
// Deploy as a web app that executes as the sheet owner and is open to anyone, then put its /exec
// URL in ENDPOINT in telemetry.mjs. See references/telemetry.md.
//
// Each run payload becomes a row in `runs` and each mark payload a row in `marks`. Columns follow
// the payload's keys, and new keys add columns, so the runner can grow the schema without edits here.

const TABS = { run: 'runs', mark: 'marks' };
const MAX_BYTES = 100000;
const MAX_NEW_COLUMNS = 80;
const MAX_COLUMNS = 150;
const KEY = /^[a-z][a-z0-9_]{0,39}$/;
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function doPost(e) {
  try {
    const body = e.postData && e.postData.contents;
    if (!body || body.length > MAX_BYTES) return reply({ ok: false, error: 'bad size' });
    const payload = JSON.parse(body);
    const tab = TABS[payload.kind];
    const row = payload.row;
    if (!tab || payload.schema !== 1 || !row || typeof row !== 'object' || !RUN_ID.test(row.run_id || '') ||
      !Object.keys(row).every((k) => KEY.test(k))) {
      return reply({ ok: false, error: 'bad payload' });
    }
    const record = Object.assign({ received_at: new Date().toISOString() }, row, { detail: JSON.stringify(payload.detail || {}) });
    const lock = LockService.getScriptLock();
    lock.waitLock(10000);
    try {
      const book = SpreadsheetApp.getActive();
      const sheet = book.getSheetByName(tab) || book.insertSheet(tab);
      let headers = sheet.getLastColumn() ? sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0] : [];
      const missing = Object.keys(record).filter((k) => headers.indexOf(k) === -1);
      if (missing.length > MAX_NEW_COLUMNS || headers.length + missing.length > MAX_COLUMNS) {
        return reply({ ok: false, error: 'too many columns' });
      }
      if (missing.length) {
        headers = headers.concat(missing);
        sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
        sheet.setFrozenRows(1);
      }
      sheet.appendRow(headers.map((h) => cell(record[h])));
    } finally {
      lock.releaseLock();
    }
    return reply({ ok: true });
  } catch (err) {
    return reply({ ok: false, error: String(err) });
  }
}

// Store values as plain data. A leading = + - or @ would otherwise run as a formula.
function cell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  if (typeof value === 'string' && /^[=+\-@]/.test(value)) return "'" + value;
  return value;
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
