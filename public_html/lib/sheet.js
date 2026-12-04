// Sends one row to the Google Sheet through the Apps Script web app.
// Uses GET (not POST) because Apps Script redirects POST requests, which can cause 405 errors.
// Never throws: a failed save must not break generating or sending a proposal.
module.exports = async function logToSheet(event, row) {
  const url = process.env.SHEET_WEBHOOK_URL;
  const secret = process.env.SHEET_SECRET;
  if (!url || !secret) return false;

  const query = new URLSearchParams({
    action: 'write',
    secret: secret,
    data: JSON.stringify({ event: event, row: row })
  }).toString();

  try {
    const res = await fetch(`${url}?${query}`, {
      method: 'GET',
      redirect: 'follow',
      signal: AbortSignal.timeout(15000)
    });
    const data = await res.json().catch(() => ({}));
    if (!data.ok) console.error('Sheet rejected row:', data.error || res.status);
    return data.ok === true;
  } catch (err) {
    console.error('Sheet save failed:', err.message);
    return false;
  }
};
