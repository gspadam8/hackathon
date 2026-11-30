const logToSheet = require('../lib/sheet');

const SECTION_KEYS = ['title', 'executive_summary', 'challenge', 'solution', 'timeline', 'investment', 'next_steps'];
const RETRYABLE = new Set([429, 500, 503]);

function clean(value, max = 4000) {
  return String(value ?? '').trim().slice(0, max);
}

function safeJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Tolerant JSON parser: strips code fences, cuts to the outer { }, and
// escapes raw newlines/tabs that appear inside string values.
function parseLoose(raw) {
  let t = String(raw || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  const a = t.indexOf('{');
  const b = t.lastIndexOf('}');
  if (a === -1 || b <= a) return null;
  t = t.slice(a, b + 1);

  let p = safeJson(t);
  if (p && typeof p === 'object') return p;

  let out = '';
  let inStr = false;
  let esc = false;
  for (const ch of t) {
    if (inStr) {
      if (esc) { out += ch; esc = false; continue; }
      if (ch === '\\') { out += ch; esc = true; continue; }
      if (ch === '"') { out += ch; inStr = false; continue; }
      if (ch === '\n') { out += '\\n'; continue; }
      if (ch === '\r') { continue; }
      if (ch === '\t') { out += '\\t'; continue; }
      out += ch;
    } else {
      if (ch === '"') inStr = true;
      out += ch;
    }
  }
  p = safeJson(out);
  return p && typeof p === 'object' ? p : null;
}

// Returns a result object with all section keys, or null if unusable.
function toResult(raw) {
  const parsed = parseLoose(raw);
  if (!parsed) return null;
  const result = {};
  for (const key of SECTION_KEYS) {
    result[key] = typeof parsed[key] === 'string' ? parsed[key] : '';
  }
  return result.executive_summary ? result : null;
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

  const start = Date.now();
  let result = null;
  let provider = '';
  let lastError = '';

  // 1) Gemini models (main, then GEMINI_FALLBACK_MODEL list). Stops by 35s so Groq can run.
  const geminiKey = process.env.GEMINI_API_KEY;
  if (geminiKey) {
    const main = process.env.GEMINI_MODEL || 'gemini-4-hydrogen';
    const fallbacks = (process.env.GEMINI_FALLBACK_MODEL || '').split(',').map(s => s.trim()).filter(Boolean);
    const geminiDeadline = start + 35000;

    outer:
    for (const m of [main, ...fallbacks]) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${m}:generateContent`;
      for (let attempt = 1; attempt <= 2; attempt++) {
        const remaining = geminiDeadline - Date.now();
        if (remaining < 8000) break outer;
        let aiRes = null;
        try {
          aiRes = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiKey },
            body: JSON.stringify({
              contents: [{ parts: [{ text: prompt }] }],
              generationConfig: {
                responseMimeType: 'application/json',
                temperature: 0.6,
                maxOutputTokens: 8192
              }
            }),
            signal: AbortSignal.timeout(Math.min(20000, remaining))
          });
        } catch (err) {
          lastError = `gemini ${m}: ${err.message}`;
          break; // timeout or network error: next model
        }

        if (aiRes.ok) {
          const data = await aiRes.json();
          const cand = data?.candidates?.[0];
          const parts = cand?.content?.parts || [];
          const text = parts.filter(p => !p.thought).map(p => p.text || '').join('');
          result = toResult(text);
          if (result) {
            provider = `gemini:${m}`;
            break outer;
          }
          lastError = `gemini ${m} unusable output (finishReason ${cand?.finishReason}, ${text.length} chars)`;
          console.error('Gemini output not usable:', m, cand?.finishReason, text.length, text.slice(0, 200), '...', text.slice(-120));
          break; // next model, then Groq
        }
        lastError = `gemini ${m} status ${aiRes.status}: ${(await aiRes.text()).slice(0, 300)}`;
        if (!RETRYABLE.has(aiRes.status)) break;
        if (attempt < 2) await sleep(2000);
      }
    }
  }

  // 2) Groq fallback. Runs if Gemini gave no usable proposal.
  const groqKey = process.env.GROQ_API_KEY;
  if (!result && groqKey) {
    const timeLeft = 56000 - (Date.now() - start);
    if (timeLeft > 8000) {
      const groqModel = process.env.GROQ_MODEL || 'llama-3.3-70b-versatile';
      try {
        const groqRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${groqKey}` },
          body: JSON.stringify({
            model: groqModel,
            messages: [{ role: 'user', content: prompt }],
            response_format: { type: 'json_object' },
            temperature: 0.6,
            max_tokens: 4000
          }),
          signal: AbortSignal.timeout(Math.min(25000, timeLeft))
        });
        if (groqRes.ok) {
          const data = await groqRes.json();
          const text = data?.choices?.[0]?.message?.content ?? '';
          result = toResult(text);
          if (result) {
            provider = `groq:${groqModel}`;
          } else {
            lastError += ` | groq unusable output: ${text.slice(0, 200)}`;
          }
        } else {
          lastError += ` | groq status ${groqRes.status}: ${(await groqRes.text()).slice(0, 300)}`;
        }
      } catch (err) {
        lastError += ` | groq: ${err.message}`;
      }
    }
  }

  if (!result) {
    console.error('All AI providers failed:', lastError || 'no API keys configured');
    return res.status(502).json({ error: 'The AI is busy right now. Please wait a moment and try again.' });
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

  return res.status(200).json({ ...result, sheetSaved, provider });
};