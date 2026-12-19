// Dev harness: lets popup.html / options.html run as plain web pages (served from 127.0.0.1)
// with the REAL background.js running in the page. Network calls are answered from
// dev/fixtures (real RSS saved on 2026-12-19) and the LLM APIs are faked with real SSE.
// Never loaded inside the installed extension.
const now = Date.now();
const mem = {
  ai: { provider: 'anthropic', models: {}, keys: { anthropic: 'demo', gemini: 'demo' }, structured: true },
  settings: { igCaptureAnyMarketPost: true },
};
const listeners = { msg: [], changed: [], alarm: [], installed: [], startup: [], notif: [] };
const ev = (k) => ({ addListener: (fn) => listeners[k].push(fn) });
const pick = (keys) => {
  if (keys == null) return structuredClone(mem);
  if (typeof keys === 'string') keys = [keys];
  return Object.fromEntries(keys.filter((k) => k in mem).map((k) => [k, structuredClone(mem[k])]));
};
const session = {};
globalThis.chrome = {
  runtime: {
    id: undefined,
    onMessage: ev('msg'), onInstalled: ev('installed'), onStartup: ev('startup'),
    openOptionsPage: () => window.open('options.html'),
    sendMessage: (m) => new Promise((resolve) => {
      for (const fn of listeners.msg) if (fn(m, {}, resolve) === true) return;
      resolve(undefined);
    }),
  },
  storage: {
    local: {
      get: async (k) => pick(k),
      set: async (o) => {
        const changes = Object.fromEntries(Object.entries(o).map(([k, v]) => [k, { oldValue: mem[k], newValue: v }]));
        Object.assign(mem, structuredClone(o));
        listeners.changed.forEach((fn) => fn(changes, 'local'));
      },
    },
    session: { get: async (k) => ({ [k]: session[k] }), set: async (o) => Object.assign(session, o) },
    onChanged: ev('changed'),
  },
  alarms: { create: async () => {}, onAlarm: ev('alarm') },
  notifications: { create: (id, o) => console.log('[mock] notification', o.title, '—', o.message), clear: () => {}, onClicked: ev('notif') },
  action: { setBadgeText: async ({ text }) => (document.title = (text ? `(${text}) ` : '') + document.title.replace(/^\(\S+\) /, '')), setBadgeBackgroundColor: async () => {}, setBadgeTextColor: async () => {} },
  tabs: { create: ({ url }) => window.open(url, '_blank') },
};
globalThis.__mem = mem;

// ------------------------------------------------------------------ network
const base = new URL('./fixtures/', import.meta.url);
const FIX = [
  [/moneycontrol\.com\/rss\/latestnews/, 'moneycontrol.xml'],
  [/moneycontrol\.com\/rss\/buzzingstocks/, 'mcbuzz.xml'],
  [/economictimes.*1977021501/, 'etmarkets.xml'],
  [/economictimes.*2146842/, 'etstocks.xml'],
  [/livemint/, 'mint.xml'],
  [/business-standard/, 'bs.xml'],
  [/nsearchives/, 'nse.xml'],
  [/news\.google\.com/, 'gnews.xml'],
  [/channel_id=UCe3qdG0A_gr-sEdat5y2twQ/, 'yt.xml'],
];
const atom = (ch, vids) => `<?xml version="1.0"?><feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom"><title>${ch}</title>${vids.map(([id, t, h]) =>
  `<entry><yt:videoId>${id}</yt:videoId><title>${t}</title><link rel="alternate" href="https://www.youtube.com/watch?v=${id}"/><published>${new Date(now - h * 3600e3).toISOString()}</published><media:group><media:description>${t}</media:description></media:group></entry>`).join('')}</feed>`;
// Placeholder videos for channels without a saved fixture (sample titles, not real uploads).
const SAMPLE_YT = {
  UCmRbHAgG2k2vDUvb3xsEunQ: atom('CNBC-TV18', [['s1', 'Sample: Closing Bell — Nifty, Sensex end week higher; IT stocks lead', 2], ['s2', 'Sample: Which bank stocks are in focus after RBI policy?', 7], ['s3', 'Sample: Navy drug bust explained', 9]]),
  UC59YUBhNLMkS2Q8NBWBGHAA: atom('Zerodha', [['s4', 'Sample: How F&O margins work, explained simply', 20]]),
  UCI_mwTKUhicNzFrhm33MzBQ: atom('ET Now', [['s5', 'Sample: Infosys and TCS — what the latest deal wins mean for IT', 5]]),
};
const QUOTES = { '^NSEI': [25728.55, 25666.7], '^BSESN': [84210.4, 84002.1], '^NSEBANK': [57880.2, 58021.9], '^INDIAVIX': [11.42, 11.9], RELIANCE: [1416.3, 1428.1], HDFCBANK: [1002.6, 995.4], TCS: [3290.0, 3241.5], INFY: [1652.4, 1611.0], ICICIBANK: [1372.8, 1369.0], SBIN: [968.2, 971.5] };

const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = async (url, opts = {}) => {
  const u = String(url);
  if (u.startsWith('https://api.anthropic.com/') || u.startsWith('https://generativelanguage.googleapis.com/')) return fakeLLM(u, opts);
  const y = u.match(/finance\/chart\/([^?]+)/);
  if (y) {
    const sym = decodeURIComponent(y[1]).replace(/\.NS$/, '');
    const [p, prev] = QUOTES[sym] || [100, 100];
    return new Response(JSON.stringify({ chart: { result: [{ meta: { regularMarketPrice: p, chartPreviousClose: prev, regularMarketTime: Math.floor(now / 1000) - 600 } }] } }));
  }
  const yt = u.match(/channel_id=(UC[\w-]{22})/);
  if (yt && SAMPLE_YT[yt[1]]) return new Response(SAMPLE_YT[yt[1]]);
  const hit = FIX.find(([re]) => re.test(u));
  if (hit) return realFetch(new URL(hit[1], base));
  if (yt) return new Response(atom('empty', []));
  if (/moneycontrol\.com\/rss\/marketreports/.test(u)) return new Response('rate limited', { status: 503, statusText: 'Service Unavailable' });
  return realFetch(url, opts);
};

// ------------------------------------------------------------------ fake LLM (real SSE framing)
function fakeBrief(prompt) {
  const retry = prompt.includes('failed validation');
  const syms = [...(prompt.match(/^Watchlist: (.*)$/m)?.[1] || '').matchAll(/([A-Z0-9&-]+) \(/g)].map((m) => m[1]);
  const items = prompt.split('\n').filter((l) => /^\d+ \| /.test(l)).map((l) => {
    const [n, src] = l.split(' | ');
    return { n: Number(n), src, line: l, tags: (l.match(/\[([A-Z0-9&, -]+)\]$/)?.[1] || '').split(', ').filter(Boolean) };
  });
  const find = (re) => items.filter((x) => re.test(x.line)).map((x) => x.n).slice(0, 4);
  const themes = [
    ['Indices and the week', /nifty|sensex|market/i, 'Coverage tracks the benchmark indices and the session close, with IT names cited as the main movers.'],
    ['Banks and RBI', /bank|rbi/i, 'Banking stories focus on policy signals and lender-specific updates.'],
    ['IT services', /infosys|tcs|\bit\b/i, 'IT coverage centres on deal wins and what they mean for the sector.'],
  ].map(([title, re, summary]) => ({ title, summary, item_ids: find(re) })).filter((t) => t.item_ids.length >= 2);
  const watchlist = syms.map((s) => {
    const ids = items.filter((x) => x.tags.includes(s)).map((x) => x.n).slice(0, 3);
    return ids.length
      ? { symbol: s, tone: 'neutral', note: `${ids.length} item(s) mention ${s}; see the cited stories for details.`, item_ids: ids }
      : { symbol: s, tone: 'no_news', note: 'No coverage in the collected items.', item_ids: [] };
  });
  return JSON.stringify({
    // First attempt breaks the no-advice rule on purpose, so the validator + retry path is visible.
    headline: retry ? 'IT stocks lead a firmer close; banks mixed (sample brief)' : 'IT stocks lead a firmer close, investors should buy the dip (sample brief)',
    mood: 'mixed',
    themes,
    watchlist,
    must_read: items.slice(0, 3).map((x) => ({ item_id: x.n, why: 'Widely covered today' })),
  }, null, 1);
}

function fakeLLM(u, opts) {
  const isA = u.startsWith('https://api.anthropic.com/');
  const body = JSON.parse(opts.body);
  const prompt = isA ? body.messages.at(-1).content : body.contents.at(-1).parts[0].text;
  const out = fakeBrief(prompt);
  const enc = new TextEncoder();
  const sse = (o) => enc.encode(`${isA ? `event: ${o.type}\n` : ''}data: ${JSON.stringify(o)}\n\n`);
  const stream = new ReadableStream({
    async start(ctrl) {
      if (isA) ctrl.enqueue(sse({ type: 'message_start', message: { usage: { input_tokens: Math.round(prompt.length / 4) } } }));
      for (let i = 0; i < out.length; i += 24) {
        if (opts.signal?.aborted) return ctrl.error(new DOMException('Aborted', 'AbortError'));
        await new Promise((r) => setTimeout(r, globalThis.__mockDelay ?? 10));
        const text = out.slice(i, i + 24);
        ctrl.enqueue(isA ? sse({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }) : sse({ candidates: [{ content: { role: 'model', parts: [{ text }] } }] }));
      }
      const outTok = Math.round(out.length / 4);
      ctrl.enqueue(isA
        ? sse({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: outTok } })
        : sse({ candidates: [{ content: { parts: [] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: Math.round(prompt.length / 4), candidatesTokenCount: outTok } }));
      if (isA) ctrl.enqueue(sse({ type: 'message_stop' }));
      ctrl.close();
    },
  });
  return Promise.resolve(new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } }));
}

// ------------------------------------------------------------------ run the real worker in-page
await import('../background.js');
// Sample posts as the x.com / instagram.com content scripts would send them (made-up demo accounts).
const H = 3600e3;
chrome.runtime.sendMessage({ type: 'tweets', tweets: [
  { id: '1', handle: 'demo_trader', name: 'Demo Trader', text: 'Sample post: $NIFTY holding 25,700 into the close. Infosys strong after the deal news.', ts: now - 0.5 * H, url: 'https://x.com/demo_trader/status/1' },
  { id: '2', handle: 'demo_trader', name: 'Demo Trader', text: 'Sample post: weekend plans, see you all on Monday 👋', ts: now - 1 * H, url: 'https://x.com/demo_trader/status/2' },
  { id: '3', handle: 'demo_desk', name: 'Demo Desk', text: 'Sample post: Bank Nifty slips as HDFC Bank and SBI trade mixed ahead of RBI commentary.', ts: now - 2 * H, url: 'https://x.com/demo_desk/status/3' },
] });
chrome.runtime.sendMessage({ type: 'igposts', posts: [
  { id: 'A', handle: 'demo.markets', text: 'Sample reel: 3 things to know before Monday’s market open — Nifty levels, FII flows and Reliance.', ts: now - 3 * H, url: 'https://www.instagram.com/reel/A/' },
  { id: 'B', handle: 'demo.markets', text: 'Sample post: Sunday brunch 🥞', ts: now - 4 * H, url: 'https://www.instagram.com/p/B/' },
] });
