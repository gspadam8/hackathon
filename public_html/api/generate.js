const logToSheet = require('../lib/sheet');

const SECTION_KEYS = ['title', 'executive_summary', 'challenge', 'solution', 'timeline', 'investment', 'next_steps'];
const RETRYABLE = new Set([500, 502, 503, 504]);

function clean(value, max = 4000) {
  return String(value ?? '').trim().slice(0, max);
}

function safeJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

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

function toResult(raw) {
  const parsed = parseLoose(raw);
  if (!parsed) return null;
  const result = {};
  for (const key of SECTION_KEYS) {
    result[key] = typeof parsed[key] === 'string' ? parsed[key] : '';
  }
  return result.executive_summary ? result : null;
}

// Last resort: build the proposal from the brief only. No invented facts.
function templateResult(b) {
  const bullets = s => {
    const items = String(s || '').split(/\n|;/).map(x => x.trim()).filter(Boolean);
    return items.length ? items.map(x => '• ' + x.replace(/^[•\-*]\s*/, '')).join('\n') : '[Scope to be confirmed.]';
  };
  const type = b.type || 'Proposal';
  return {
    title: `${type} for ${b.client}`,
    executive_summary: `This proposal outlines how we can support ${b.client}${b.audience ? ' (' + b.audience + ')' : ''} with the work described below. It covers the challenge, our proposed solution, timeline, investment and next steps.`,
    challenge: b.pain ? b.pain : '[Challenges and goals to be confirmed with the client.]',
    solution: bullets(b.scope),
    timeline: b.timeline ? b.timeline : '[Timeline to be confirmed.]',
    investment: b.pricing ? b.pricing : '[Pricing to be confirmed.]',
    next_steps: '• Review this proposal\n• Share feedback or questions\n• Confirm scope, timeline and investment\n• Agree on a start date'
  };
}

async function callGemini(model, key, prompt, timeoutMs) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json', temperature: 0.6, maxOutputTokens: 8192 }
    }),
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!r.ok) return { status: r.status, err: (await r.text()).slice(0, 200) };
  const data = await r.json();
  const cand = data?.candidates?.[0];
  const text = (cand?.content?.parts || []).filter(p => !p.thought).map(p => p.text || '').join('');
  return { status: 200, text, finish: cand?.finishReason };
}

async function callGroq(model, key, prompt, timeoutMs) {
  const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${key}` },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      response_format: { type: 'json_object' },
      temperature: 0.6,
      max_tokens: 4000
    }),
    signal: AbortSignal.timeout(timeoutMs)
  });
  if (!r.ok) return { status: r.status, err: (await r.text()).slice(0, 200) };
  const data = await r.json();
  return { status: 200, text: data?.choices?.[0]?.message?.content ?? '' };
}

async function listGroqModels(key) {
  try {
    const r = await fetch('https://api.groq.com/openai/v1/models', {
      headers: { 'Authorization': `Bearer ${key}` },
      signal: AbortSignal.timeout(5000)
    });
    if (!r.ok) return [];
    const data = await r.json();
    return (data?.data || [])
      .map(m => m.id)
      .filter(id => id && !/whisper|guard|tts|orpheus|playai|prompt|embed/i.test(id));
  } catch { return []; }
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
  const errors = [];
  let result = null;
  let provider = '';

  // 1) Gemini: every model in [GEMINI_MODEL, ...GEMINI_FALLBACK_MODEL]. Any failure -> next model.
  const geminiKey = process.env.GEMINI_API_KEY;
  if (geminiKey) {
    const models = [process.env.GEMINI_MODEL || 'gemini-4-hydrogen',
      ...(process.env.GEMINI_FALLBACK_MODEL || '').split(',')]
      .map(s => s.trim()).filter(Boolean);
    const geminiDeadline = start + 30000;

    for (const m of [...new Set(models)]) {
      for (let attempt = 1; attempt <= 2 && !result; attempt++) {
        const remaining = geminiDeadline - Date.now();
        if (remaining < 5000) break;
        try {
          const r = await callGemini(m, geminiKey, prompt, Math.min(15000, remaining));
          if (r.status === 200) {
            result = toResult(r.text);
            if (result) { provider = `gemini:${m}`; break; }
            errors.push(`gemini ${m}: unusable output (finish ${r.finish}, ${r.text.length} chars)`);
            break;
          }
          errors.push(`gemini ${m} ${r.status}: ${r.err}`);
          if (!RETRYABLE.has(r.status)) break; // 429 quota, 404, 400: go to next model now
          await sleep(1000);
        } catch (err) {
          errors.push(`gemini ${m}: ${err.message}`);
          break; // timeout/network: next model
        }
      }
      if (result) break;
    }
  }

  // 2) Groq: GROQ_MODEL (comma list ok), then defaults, then models the key can actually use.
  const groqKey = process.env.GROQ_API_KEY;
  if (!result && groqKey) {
    const groqDeadline = start + 52000;
    const tried = new Set();
    let queue = [...(process.env.GROQ_MODEL || '').split(','), 'llama-3.3-70b-versatile', 'llama-3.1-8b-instant']
      .map(s => s.trim()).filter(Boolean);
    let listed = false;

    while (!result && queue.length && tried.size < 4) {
      const m = queue.shift();
      if (tried.has(m)) continue;
      tried.add(m);
      const remaining = groqDeadline - Date.now();
      if (remaining < 5000) break;
      try {
        const r = await callGroq(m, groqKey, prompt, Math.min(20000, remaining));
        if (r.status === 200) {
          result = toResult(r.text);
          if (result) { provider = `groq:${m}`; break; }
          errors.push(`groq ${m}: unusable output`);
        } else {
          errors.push(`groq ${m} ${r.status}: ${r.err}`);
          if ((r.status === 404 || r.status === 400) && !listed) {
            listed = true;
            queue = queue.concat(await listGroqModels(groqKey));
          }
        }
      } catch (err) {
        errors.push(`groq ${m}: ${err.message}`);
      }
    }
  }

  // 3) Last resort: template from the brief, so the user always gets a proposal.
  if (!result) {
    console.error('All AI providers failed, using template:', errors.join(' | ') || 'no API keys configured');
    result = templateResult(brief);
    provider = 'template';
  } else if (errors.length) {
    console.warn('Fallback used:', provider, '| earlier errors:', errors.join(' | '));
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