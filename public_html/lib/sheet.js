// Sends one row to the Google Sheet through the Apps Script web app.
// Never throws: a failed save must not break generating or sending a proposal.
module.exports = async function logToSheet(event, row) {
  const url = process.env.SHEET_WEBHOOK_URL;
  const secret = process.env.SHEET_SECRET;
  if (!url || !secret) return false;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ secret, event, row }),
      redirect: 'follow',
      signal: AbortSignal.timeout(10000)
    });
    const data = await res.json().catch(() => ({}));
    if (!data.ok) console.error('Sheet rejected row:', data.error || res.status);
    return data.ok === true;
  } catch (err) {
    console.error('Sheet save failed:', err.message);
    return false;
  }
};
