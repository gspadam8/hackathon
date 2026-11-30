const logToSheet = require('../lib/sheet');

const SECTION_KEYS = ['title', 'executive_summary', 'challenge', 'solution', 'timeline', 'investment', 'next_steps'];

function clean(value, max = 4000) {
  return String(value ?? '').trim().slice(0, max);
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

  const brief = {
    client: clean(input.client, 200),
    audience: clean(input.audience, 200),
    type: clean(input.type, 100),
    pain: clean(input.pain),
    scope: clean(input.scope),
    timeline: clean(input.timeline, 200),
    pricing: clean(input.pricing, 1000),
    tone: ['formal', 'friendly', 'direct'].includes(input.tone) ? input.tone : 'formal'
  };
  if (!brief.client || !brief.scope) {
    return res.status(400).json({ error: 'Client name and scope are required.' });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    console.error('GEMINI_API_KEY is not set');
    return res.status(500).json({ error: 'Server is not configured. Please contact the site owner.' });
  }

  const model = process.env.GEMINI_MODEL || 'gemini-3.8-flash';

  const prompt = [
    'You write B2B proposals. Return ONLY a JSON object with these string keys:',
    'title, executive_summary, challenge, solution, timeline, investment, next_steps.',
    'Use "\\n" for line breaks inside a value. Use "• " for bullet points. No markdown.',
    '',
    `Client: ${brief.client}`,
    `Audience: ${brief.audience}`,
    `Proposal type: ${brief.type}`,
    `Pain points and goals: ${brief.pain}`,
    `Deliverables and scope: ${brief.scope}`,
    `Timeline: ${brief.timeline}`,
    `Pricing notes: ${brief.pricing}`,
    `Tone: ${brief.tone}`,
    '',
    'Rules:',
    '- Write the challenge section from the client\'s pain points and goals.',
    '- Do not invent prices, dates, guarantees, or client facts.',
    '- If pricing is missing, write "[Pricing to be confirmed.]" in the investment section.',
    '- Keep each section concise and specific to this client.'
  ].join('\n');

  // Try the main model first, then any fallbacks listed in GEMINI_FALLBACK_MODEL
  // (comma-separated). Stops before the 60s function limit.
  const fallbacks = (process.env.GEMINI_FALLBACK_MODEL || '').split(',').map(s => s.trim()).filter(Boolean);
  const models = [model, ...fallbacks];
  const deadline = Date.now() + 50000;
  const RETRYABLE = new Set([429, 500, 503]);
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  let aiRes = null;
  let lastError = '';

  outer:
  for (const m of models) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const remaining = deadline - Date.now();
      if (remaining < 8000) break outer;
      try {
        aiRes = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.6 }
          }),
          signal: AbortSignal.timeout(Math.min(20000, remaining))
        });
      } catch (err) {
        lastError = `${m}: ${err.message}`;
        aiRes = null;
        break; // timeout or network error: skip to the next model
      }

      if (aiRes && aiRes.ok) break outer;
      if (aiRes) {
        lastError = `${m} status ${aiRes.status}: ${(await aiRes.text()).slice(0, 300)}`;
        if (!RETRYABLE.has(aiRes.status)) break; // e.g. 404 model retired: try next model
      }
      if (attempt < 2 && deadline - Date.now() > 4000) await sleep(2000);
    }
  }

  if (!aiRes || !aiRes.ok) {
    console.error('Gemini failed after retries and fallbacks:', lastError);
    return res.status(502).json({ error: 'The AI is busy right now. Please wait a moment and try again.' });
  }

  const data = await aiRes.json();
  let text = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
  text = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();

  const parsed = safeJson(text);
  if (!parsed || typeof parsed !== 'object') {
    console.error('Gemini returned non-JSON text:', text.slice(0, 300));
    return res.status(502).json({ error: 'Could not read the AI response. Please try again.' });
  }

  const result = {};
  for (const key of SECTION_KEYS) {
    result[key] = typeof parsed[key] === 'string' ? parsed[key] : '';
  }
  if (!result.executive_summary) {
    return res.status(502).json({ error: 'The AI response was incomplete. Please try again.' });
  }

  const sheetSaved = await logToSheet('generated', {
    client: brief.client,
    audience: brief.audience,
    type: brief.type,
    tone: brief.tone,
    timeline: brief.timeline,
    pricing: brief.pricing,
    title: result.title,
    status: 'draft'
  });

  return res.status(200).json({ ...result, sheetSaved });
};
