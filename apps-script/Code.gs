// Google Apps Script web app: receives rows from Vercel and appends them to the sheet.
// Setup: Project Settings (gear icon) > Script properties > add SECRET with the same value as SHEET_SECRET in Vercel.

const SHEET_NAME = 'Proposals';
const HEADERS = ['Timestamp', 'Event', 'Client', 'Audience', 'Type', 'Tone', 'Timeline', 'Pricing', 'Title', 'Contact name', 'Client email', 'Status'];

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    const secret = PropertiesService.getScriptProperties().getProperty('SECRET');
    if (!secret || body.secret !== secret) {
      return reply({ ok: false, error: 'unauthorized' });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    let sheet = ss.getSheetByName(SHEET_NAME);
    if (!sheet) {
      sheet = ss.insertSheet(SHEET_NAME);
      sheet.appendRow(HEADERS);
      sheet.setFrozenRows(1);
      sheet.getRange(1, 1, 1, HEADERS.length).setFontWeight('bold');
    }

    const row = body.row || {};
    const values = HEADERS.map(h => {
      if (h === 'Timestamp') return new Date();
      if (h === 'Event') return body.event || '';
      return row[h.toLowerCase().replace(/ /g, '_')] || '';
    });
    sheet.appendRow(values);
    return reply({ ok: true });
  } catch (err) {
    return reply({ ok: false, error: String(err) });
  }
}

function reply(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
