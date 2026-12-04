// ProposalForge AI: Google Apps Script web app.
// Writes rows (GET ?action=write) and returns rows for the dashboard (GET ?action=rows).
// Setup: Project Settings > Script properties > SECRET (same value as SHEET_SECRET in Vercel).

const SHEET_ID = '1x7PenvN6unGNLAWnZZs1QGJ1HS4Wu8woFT1R-M3oblo';
const SHEET_NAME = 'Proposals';
const HEADERS = ['Timestamp', 'Event', 'Client', 'Audience', 'Type', 'Tone', 'Timeline', 'Pricing', 'Title', 'Contact name', 'Client email', 'Status'];

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (!p.action) {
    return reply({ ok: true, message: 'ProposalForge sheet endpoint is running.' });
  }

  const secret = PropertiesService.getScriptProperties().getProperty('SECRET');
  if (!secret || p.secret !== secret) {
    return reply({ ok: false, error: 'unauthorized' });
  }

  if (p.action === 'write') {
    try {
      const body = JSON.parse(p.data || '{}');
      return writeRow(body);
    } catch (err) {
      return reply({ ok: false, error: String(err) });
    }
  }

  if (p.action === 'rows') {
    return readRows();
  }

  return reply({ ok: false, error: 'unknown action' });
}

// POST is still accepted for older callers.
function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    const secret = PropertiesService.getScriptProperties().getProperty('SECRET');
    if (!secret || body.secret !== secret) {
      return reply({ ok: false, error: 'unauthorized' });
    }
    return writeRow(body);
  } catch (err) {
    return reply({ ok: false, error: String(err) });
  }
}

function writeRow(body) {
  const sheet = getOrCreateSheet();
  const row = body.row || {};
  const values = HEADERS.map(h => {
    if (h === 'Timestamp') return new Date();
    if (h === 'Event') return body.event || '';
    return row[h.toLowerCase().replace(/ /g, '_')] || '';
  });
  sheet.appendRow(values);
  return reply({ ok: true });
}

function readRows() {
  const values = getOrCreateSheet().getDataRange().getValues();
  if (values.length < 2) {
    return reply({ ok: true, rows: [] });
  }
  const keys = values[0].map(h => String(h).toLowerCase().replace(/ /g, '_'));
  const rows = values.slice(1)
    .filter(r => r.some(cell => cell !== ''))
    .map(r => {
      const o = {};
      keys.forEach((k, i) => {
        const v = r[i];
        o[k] = v instanceof Date ? v.toISOString() : String(v == null ? '' : v);
      });
      return o;
    });
  return reply({ ok: true, rows: rows });
}

// Run once from the editor to grant permission and check the sheet is reachable.
function testWrite() {
  const sheet = getOrCreateSheet();
  sheet.appendRow([new Date(), 'test', 'Test client', '', '', '', '', '', 'Test row from testWrite()', '', '', 'test']);
  Logger.log('Row written to ' + SHEET_NAME);
}

function getOrCreateSheet() {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  let sheet = ss.getSheetByName(SHEET_NAME);
  if (!sheet) {
    sheet = ss.insertSheet(SHEET_NAME);
    sheet.appendRow(HEADERS);
    sheet.setFrozenRows(1);
    sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
  }
  return sheet;
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
