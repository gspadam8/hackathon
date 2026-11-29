const logToSheet = require('../lib/sheet');

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function block(heading, text) {
  return (
    `<h2 style="font-size:16px;color:#1d4ed8;text-transform:uppercase;margin:24px 0 6px;">${escapeHtml(heading)}</h2>` +
    `<p style="font-size:15px;line-height:1.6;color:#111827;margin:0;">${escapeHtml(text).replace(/\n/g, '<br>')}</p>`
  );
}

function safeJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json');

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Use POST.' });
  }

  const input = typeof req.body === 'string' ? safeJson(req.body) : (req.body || {});
  if (!input) {
    return res.status(400).json({ error: 'Invalid request.' });
  }

  const toEmail = String(input.to_email || '').trim();
  const toName = String(input.to_name || '').trim().slice(0, 200);
  const title = String(input.title || 'Proposal').trim().slice(0, 200) || 'Proposal';
  const s = input.sections || {};

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(toEmail)) {
    return res.status(400).json({ error: 'Enter a valid client email address.' });
  }
  if (!s.executive_summary || typeof s.executive_summary !== 'string') {
    return res.status(400).json({ error: 'The proposal is empty. Generate it first.' });
  }

  const apiKey = process.env.BREVO_API_KEY;
  const senderEmail = process.env.BREVO_SENDER_EMAIL;
  const senderName = process.env.BREVO_SENDER_NAME || 'ProposalForge AI';
  if (!apiKey || !senderEmail) {
    console.error('BREVO_API_KEY or BREVO_SENDER_EMAIL is not set');
    return res.status(500).json({ error: 'Server is not configured. Please contact the site owner.' });
  }

  const html =
    '<div style="font-family:Arial,Helvetica,sans-serif;max-width:640px;margin:0 auto;padding:24px;color:#111827;">' +
    `<h1 style="font-size:24px;border-bottom:3px solid #1d4ed8;padding-bottom:10px;">${escapeHtml(title)}</h1>` +
    block('Executive Summary', s.executive_summary) +
    block('Understanding Your Challenge', s.challenge || '') +
    block('Proposed Solution', s.solution || '') +
    block('Phased Timeline', s.timeline || '') +
    block('Investment & Terms', s.investment || '') +
    block('Recommended Next Steps', s.next_steps || '') +
    '<p style="font-size:12px;color:#6b7280;margin-top:32px;">Sent with ProposalForge AI</p>' +
    '</div>';

  let brevoRes;
  try {
    brevoRes = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'accept': 'application/json', 'api-key': apiKey },
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        to: [{ email: toEmail, name: toName || toEmail }],
        subject: `Proposal: ${title}`,
        htmlContent: html
      }),
      signal: AbortSignal.timeout(25000)
    });
  } catch (err) {
    console.error('Brevo connection error:', err.message);
    return res.status(502).json({ error: 'Could not reach the email service. Please try again.' });
  }

  if (!brevoRes.ok) {
    console.error('Brevo error', brevoRes.status, await brevoRes.text());
    return res.status(502).json({ error: 'The email could not be sent. Check that the sender is verified and try again.' });
  }

  const sheetSaved = await logToSheet('sent', {
    title,
    contact_name: toName,
    client_email: toEmail,
    status: 'sent'
  });

  return res.status(200).json({ ok: true, message: `Proposal sent to ${toEmail}`, sheetSaved });
};
