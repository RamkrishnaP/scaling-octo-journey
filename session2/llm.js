// MarketPulse LLM layer (adapted from TabZen's ai.js): Claude or Gemini, streamed,
// JSON-schema output, every reply validated, and one retry that includes the validation errors.

export const PROVIDERS = {
  anthropic: { label: 'Claude', defaultModel: 'claude-haiku-5-5', models: ['claude-haiku-5-5', 'claude-sonnet-5-5'] },
  gemini: { label: 'Gemini', defaultModel: 'gemini-3.8-flash', models: ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite'] },
};

// USD per 1M tokens, standard tier (checked 2026-12-19). Output includes thinking tokens.
const PRICES = {
  'claude-haiku-5-5': { in: 0.10, out: 0.50 },
  'claude-sonnet-5-5': { in: 2.00, out: 10.00 },
  'gemini-3.8-flash': { in: 0.75, out: 3.75, from2027: { in: 1.50, out: 7.50 } },
  'gemini-3.6-flash': { in: 0.75, out: 3.75, from2027: { in: 1.50, out: 7.50 } },
  'gemini-3.5-flash-lite': { in: 0.30, out: 2.50 },
};
export function costUSD(model, inTok, outTok, at = new Date()) {
  let p = PRICES[model];
  if (!p) return null;
  if (p.from2027 && at >= new Date('2027-01-01T00:00:00Z')) p = p.from2027;
  return (inTok * p.in + outTok * p.out) / 1e6;
}

// Minimal JSON-Schema checker: type, enum, properties, required, additionalProperties:false, items.
export function checkSchema(v, s, path = '$', errs = []) {
  const t = Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v;
  const ok = s.type === 'integer' ? Number.isInteger(v) : s.type === 'number' ? typeof v === 'number' : t === s.type;
  if (!ok) { errs.push(`${path}: expected ${s.type}, got ${t}`); return errs; }
  if (s.enum && !s.enum.includes(v)) errs.push(`${path}: "${v}" is not one of ${s.enum.join('|')}`);
  if (s.type === 'object') {
    for (const k of s.required || []) if (!(k in v)) errs.push(`${path}.${k}: missing required field`);
    for (const [k, val] of Object.entries(v)) {
      if (s.properties[k]) checkSchema(val, s.properties[k], `${path}.${k}`, errs);
      else if (s.additionalProperties === false) errs.push(`${path}.${k}: unexpected field`);
    }
  }
  if (s.type === 'array') v.forEach((item, i) => checkSchema(item, s.items, `${path}[${i}]`, errs));
  return errs;
}

// ------------------------------------------------------------------ streaming transport
async function* sseEvents(res, signal) {
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  while (true) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    let i;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const chunk = buf.slice(0, i);
      buf = buf.slice(i + 2);
      const data = chunk.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
      if (data && data !== '[DONE]') yield JSON.parse(data);
    }
  }
}

async function httpError(res) {
  let msg = `${res.status} ${res.statusText}`;
  try {
    const body = await res.json();
    msg += ': ' + (body.error?.message || JSON.stringify(body.error || body));
  } catch {}
  const e = new Error(msg);
  e.status = res.status;
  return e;
}

// messages: [{role:'user', text}]
async function streamAnthropic({ model, apiKey, structured, system, schema, messages, onText, signal }) {
  const body = {
    model,
    max_tokens: 8000,
    stream: true,
    system,
    messages: messages.map((m) => ({ role: m.role, content: m.text })),
    output_config: { effort: 'low' },
  };
  if (structured) body.output_config.format = { type: 'json_schema', schema };
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal,
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2026-10-21',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw await httpError(res);
  let text = '', inTok = 0, outTok = 0, stop = null;
  for await (const ev of sseEvents(res, signal)) {
    if (ev.type === 'message_start') {
      const u = ev.message.usage || {};
      inTok = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
    } else if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
      text += ev.delta.text;
      onText?.(ev.delta.text);
    } else if (ev.type === 'message_delta') {
      outTok = ev.usage?.output_tokens ?? outTok;
      stop = ev.delta?.stop_reason ?? stop;
    } else if (ev.type === 'error') {
      throw new Error(ev.error?.message || 'stream error');
    }
  }
  if (stop === 'refusal') throw new Error('Model declined the request (refusal)');
  return { text, inTok, outTok, stop };
}

async function streamGemini({ model, apiKey, structured, system, schema, messages, onText, signal }) {
  const generationConfig = { thinkingConfig: { thinkingLevel: 'LOW' }, maxOutputTokens: 8000 };
  if (structured) {
    generationConfig.responseMimeType = 'application/json';
    generationConfig.responseJsonSchema = schema;
  }
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
    {
      method: 'POST',
      signal,
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.text }] })),
        generationConfig,
      }),
    },
  );
  if (!res.ok) throw await httpError(res);
  let text = '', inTok = 0, outTok = 0, stop = null;
  for await (const ev of sseEvents(res, signal)) {
    if (ev.error) throw new Error(ev.error.message || 'stream error');
    const cand = ev.candidates?.[0];
    for (const part of cand?.content?.parts || []) {
      if (part.text && !part.thought) {
        text += part.text;
        onText?.(part.text);
      }
    }
    if (cand?.finishReason) stop = cand.finishReason;
    const u = ev.usageMetadata;
    if (u) {
      inTok = u.promptTokenCount || inTok;
      outTok = (u.candidatesTokenCount || 0) + (u.thoughtsTokenCount || 0) || outTok;
    }
  }
  if (stop && !['STOP', 'MAX_TOKENS'].includes(stop)) throw new Error(`Gemini stopped: ${stop}`);
  return { text, inTok, outTok, stop };
}

// Accepts bare JSON, or JSON wrapped in one ```json fence. Anything else is invalid.
export function parseJson(text) {
  let t = text.trim();
  const fence = t.match(/^```(?:json)?\s*\n([\s\S]*?)\n?```$/);
  if (fence) t = fence[1].trim();
  return JSON.parse(t);
}


/**
 * cfg: { provider, model, apiKey, structured }
 * job: { system, user, schema, validate(obj) -> string[] }
 * hooks: { onText(chunk, attempt), onAttempt(attempt, prevErrors), signal }
 */
export async function generateJSON(cfg, job, hooks = {}) {
  const stream = cfg.provider === 'gemini' ? streamGemini : streamAnthropic;
  let user = job.user;
  const attempts = [];
  const t0 = performance.now();
  let result = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    hooks.onAttempt?.(attempt, attempts.at(-1)?.errors);
    const ta = performance.now();
    let ttft = null;
    const r = await stream({
      ...cfg, system: job.system, schema: job.schema, signal: hooks.signal,
      messages: [{ role: 'user', text: user }],
      onText: (c) => { if (ttft == null) ttft = performance.now() - ta; hooks.onText?.(c, attempt); },
    });
    const rec = { text: r.text, inTok: r.inTok, outTok: r.outTok, ttftMs: ttft, ms: performance.now() - ta, jsonOk: false, errors: [] };
    attempts.push(rec);
    let obj;
    try {
      obj = parseJson(r.text);
      rec.jsonOk = true;
      rec.errors = checkSchema(obj, job.schema);
      if (!rec.errors.length && job.validate) rec.errors = job.validate(obj);
    } catch (e) {
      rec.errors = [`Reply is not valid JSON: ${e.message}`];
    }
    rec.errors = rec.errors.slice(0, 12);
    if (!rec.errors.length) { result = obj; break; }
    // One retry, as a fresh user turn: the original request, the bad reply, and exactly what was wrong.
    user = `${job.user}\n\nYour previous reply was:\n${(r.text || '(empty reply)').slice(0, 12000)}\n\n` +
      `It failed validation:\n- ${rec.errors.join('\n- ')}\n\nReturn the corrected JSON object only, following every rule.`;
  }
  const inTok = attempts.reduce((a, x) => a + x.inTok, 0);
  const outTok = attempts.reduce((a, x) => a + x.outTok, 0);
  return { ok: !!result, result, attempts, ttftMs: attempts[0].ttftMs, ms: performance.now() - t0, inTok, outTok, cost: costUSD(cfg.model, inTok, outTok) };
}

export async function loadAiConfig() {
  const { ai = {} } = await chrome.storage.local.get('ai');
  const provider = ai.provider || 'anthropic';
  return {
    provider,
    model: ai.models?.[provider] || PROVIDERS[provider].defaultModel,
    apiKey: ai.keys?.[provider] || '',
    structured: ai.structured !== false,
    raw: ai,
  };
}
