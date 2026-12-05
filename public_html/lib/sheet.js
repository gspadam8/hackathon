// Sends one row to the Google Sheet through the Apps Script web app.
// Uses GET because Apps Script redirects POST requests.
// Never throws: a failed save must not break generating or sending a proposal.
module.exports = async function logToSheet(event, row) {
  const url = process.env.SHEET_WEBHOOK_URL;
  const secret = process.env.SHEET_SECRET;
  if (!url || !secret) {
    console.error('Sheet not configured: SHEET_WEBHOOK_URL or SHEET_SECRET missing');
    return false;
  }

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

    const text = await res.text();
    let data = {};
    try { data = JSON.parse(text); } catch { /* not JSON: Google returned a page */ }

    if (!data.ok) {
      // Log only the host and the start of the reply. Never log the secret or the full URL.
      let host = 'unknown';
      try { host = res.url ? new URL(res.url).host : 'unknown'; } catch { /* ignore */ }
      console.error(
        'SHEET-V3 rejected row:',
        data.error || `HTTP ${res.status}`,
        '| final host:', host,
        '| content-type:', res.headers.get('content-type') || 'none',
        '| body:', text.slice(0, 200).replace(/\s+/g, ' ')
      );
    }
    return data.ok === true;
  } catch (err) {
    console.error('Sheet save failed:', err.message);
    return false;
  }
};
