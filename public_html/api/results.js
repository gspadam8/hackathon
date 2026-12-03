// Server-side proxy: checks the dashboard key, then reads rows from the Apps Script web app.
// The sheet secret never leaves the server.
module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Use GET.' });
  }

  const dashboardKey = process.env.DASHBOARD_KEY;
  if (!dashboardKey) {
    console.error('DASHBOARD_KEY is not set');
    return res.status(500).json({ error: 'Dashboard is not configured. Please contact the site owner.' });
  }
  if ((req.headers['x-dashboard-key'] || '') !== dashboardKey) {
    return res.status(401).json({ error: 'Wrong dashboard key.' });
  }

  const url = process.env.SHEET_WEBHOOK_URL;
  const secret = process.env.SHEET_SECRET;
  if (!url || !secret) {
    console.error('SHEET_WEBHOOK_URL or SHEET_SECRET is not set');
    return res.status(500).json({ error: 'Sheet is not configured. Please contact the site owner.' });
  }

  try {
    const sheetRes = await fetch(`${url}?action=rows&secret=${encodeURIComponent(secret)}`, {
      redirect: 'follow',
      signal: AbortSignal.timeout(20000)
    });
    const data = await sheetRes.json().catch(() => ({}));
    if (!data.ok) {
      console.error('Sheet read rejected:', data.error || sheetRes.status);
      return res.status(502).json({
        error: data.error === 'unauthorized'
          ? 'The sheet rejected the request. Check that SHEET_SECRET matches the SECRET script property.'
          : 'Could not read the sheet. Try again.'
      });
    }
    return res.status(200).json({ rows: data.rows || [] });
  } catch (err) {
    console.error('Sheet read failed:', err.message);
    return res.status(502).json({ error: 'Could not reach the sheet. Try again.' });
  }
};
