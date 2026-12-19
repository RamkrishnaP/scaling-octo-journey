import { DEFAULT_SETTINGS, loadSettings } from './sources.js';
import { PROVIDERS, loadAiConfig, generateJSON } from './llm.js';
import { makeBriefJob } from './brief.js';

if (!globalThis.chrome?.runtime?.id) await import('./dev/mock.js');

const $ = (s) => document.querySelector(s);
const say = (el, msg, cls = 'muted') => { el.textContent = msg; el.className = cls; };
const lines = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean);
const handles = (s) => [...new Set(lines(s).map((x) => x.replace(/^https?:\/\/(www\.)?(x|twitter|instagram)\.com\//, '').replace(/^@/, '').replace(/\/.*$/, '')))];

let S = await loadSettings();
let channels = [...S.channels];
let feeds = S.feeds.map((f) => ({ ...f }));

// ------------------------------------------------------------------ fill
function fill() {
  $('#watchlist').value = S.watchlist.map((w) => [w.symbol, w.name, (w.aliases || []).join(', ')].join(' | ')).join('\n');
  $('#keywords').value = (S.keywords || []).join('\n');
  $('#gnewsKw').checked = !!S.googleNewsPerKeyword;
  $('#xHandles').value = S.xHandles.join('\n');
  $('#igHandles').value = S.igHandles.join('\n');
  $('#xAny').checked = !!S.xCaptureAnyMarketTweet;
  $('#igAny').checked = !!S.igCaptureAnyMarketPost;
  $('#refreshMin').value = String(S.refreshMin);
  $('#gnews').checked = !!S.googleNewsPerStock;
  $('#notify').checked = !!S.notify;
  renderChannels();
  renderFeeds();
}

async function sourceStatus() {
  const { meta = {} } = await chrome.storage.local.get('meta');
  return meta.status || {};
}
const stLabel = (st) => !st ? h('span', { class: 'st muted' }, 'not fetched yet')
  : st.ok ? h('span', { class: 'st good' }, `✓ ${st.count} items`) : h('span', { class: 'st bad', title: st.error }, `✗ ${st.error}`);

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'checked') el.checked = v;
    else el.setAttribute(k, v);
  }
  el.append(...kids.filter((k) => k != null));
  return el;
}

async function renderChannels() {
  const st = await sourceStatus();
  $('#channels').replaceChildren(...channels.map((c, i) => h('div', { class: 'src' },
    h('span', {}, '📺'),
    h('span', {}, h('a', { href: `https://www.youtube.com/channel/${c.id}`, target: '_blank', style: 'color:var(--text)' }, c.name), ' ', stLabel(st['yt:' + c.id])),
    h('span', { class: 'row' },
      h('label', { class: 'muted', style: 'font-size:12px' }, h('input', { type: 'checkbox', checked: c.marketsOnly, onchange: (e) => (c.marketsOnly = e.target.checked) }), ' markets only'),
      h('button', { onclick: () => { channels.splice(i, 1); renderChannels(); } }, 'Remove')))));
}

async function renderFeeds() {
  const st = await sourceStatus();
  $('#feeds').replaceChildren(...feeds.map((f) => h('div', { class: 'src' },
    h('input', { type: 'checkbox', checked: f.enabled, onchange: (e) => (f.enabled = e.target.checked) }),
    h('span', {}, f.name, f.watchlistOnly ? h('span', { class: 'muted' }, ' (watchlist companies only)') : null, ' ', stLabel(st['feed:' + f.id])),
    h('a', { href: f.url, target: '_blank', class: 'muted', style: 'font-size:12px' }, 'feed ↗'))));
}

// Resolve @handle → channel id and name by reading the channel page (same as YouTube's own RSS discovery).
$('#addCh').addEventListener('submit', async (e) => {
  e.preventDefault();
  const raw = $('#chHandle').value.trim();
  if (!raw) return;
  const st = $('#chStatus');
  say(st, 'Looking up…');
  try {
    let url = raw.startsWith('http') ? raw : `https://www.youtube.com/@${raw.replace(/^@/, '')}`;
    const direct = raw.match(/(UC[\w-]{22})/);
    if (direct) url = `https://www.youtube.com/channel/${direct[1]}`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(res.status === 404 ? 'No such channel' : `HTTP ${res.status}`);
    const html = await res.text();
    const id = (html.match(/"externalId":"(UC[\w-]{22})"/) || html.match(/channel_id=(UC[\w-]{22})/) || [])[1];
    const name = (html.match(/<meta property="og:title" content="([^"]*)"/) || [])[1]?.replace(/&amp;/g, '&');
    if (!id) throw new Error('Could not find the channel id');
    if (channels.some((c) => c.id === id)) return say(st, `${name} is already on the list`, 'muted');
    channels.push({ id, name: name || raw, marketsOnly: false });
    $('#chHandle').value = '';
    renderChannels();
    say(st, `Added "${name}". Check it's the right channel, then Save.`, 'good');
  } catch (err) {
    say(st, err.message, 'bad');
  }
});

// ------------------------------------------------------------------ save
function readSettings() {
  const watchlist = lines($('#watchlist').value).map((l) => {
    const [sym, name, aliases] = l.split('|').map((x) => (x || '').trim());
    const symbol = sym.toUpperCase().replace(/\.NS$/, '');
    return { symbol, name: name || symbol, aliases: (aliases || '').split(',').map((a) => a.trim()).filter(Boolean) };
  }).filter((w) => /^[A-Z0-9&-]{1,20}$/.test(w.symbol));
  return {
    ...S,
    watchlist,
    channels,
    feeds,
    keywords: [...new Set(lines($('#keywords').value).map((k) => k.replace(/^#/, '').toUpperCase()))].slice(0, 20),
    googleNewsPerKeyword: $('#gnewsKw').checked,
    xHandles: handles($('#xHandles').value),
    igHandles: handles($('#igHandles').value),
    xCaptureAnyMarketTweet: $('#xAny').checked,
    igCaptureAnyMarketPost: $('#igAny').checked,
    refreshMin: Number($('#refreshMin').value),
    googleNewsPerStock: $('#gnews').checked,
    notify: $('#notify').checked,
  };
}
async function save() {
  S = readSettings();
  await chrome.storage.local.set({ settings: S });
  say($('#saveStatus'), `Saved · ${S.keywords.length} keywords, ${S.watchlist.length} stocks, ${S.channels.length} channels, ${S.xHandles.length} X and ${S.igHandles.length} Instagram accounts`, 'good');
}
$('#save').onclick = save;
$('#refreshNow').onclick = async () => {
  await save();
  say($('#saveStatus'), 'Refreshing all sources…');
  await chrome.runtime.sendMessage({ type: 'refresh' });
  say($('#saveStatus'), 'Refreshed. Status shown next to each source.', 'good');
  renderChannels();
  renderFeeds();
};
$('#reset').onclick = () => {
  S = { ...DEFAULT_SETTINGS };
  channels = [...S.channels];
  feeds = S.feeds.map((f) => ({ ...f }));
  fill();
  say($('#saveStatus'), 'Defaults restored. Click Save to keep them.');
};

// ------------------------------------------------------------------ AI
const { raw } = await loadAiConfig();
for (const [p, info] of Object.entries(PROVIDERS)) {
  $(`#list-${p}`).replaceChildren(...info.models.map((m) => h('option', { value: m })));
  $(`#model-${p}`).value = raw.models?.[p] || info.defaultModel;
  $(`#key-${p}`).value = raw.keys?.[p] || '';
}
document.querySelector(`input[name=provider][value=${raw.provider || 'anthropic'}]`).checked = true;
$('#structured').checked = raw.structured !== false;

function readAi() {
  const ai = { provider: document.querySelector('input[name=provider]:checked').value, models: {}, keys: {}, structured: $('#structured').checked };
  for (const p of Object.keys(PROVIDERS)) {
    ai.models[p] = $(`#model-${p}`).value.trim() || PROVIDERS[p].defaultModel;
    ai.keys[p] = $(`#key-${p}`).value.trim();
  }
  return ai;
}
$('#saveAi').onclick = async () => {
  await chrome.storage.local.set({ ai: readAi() });
  say($('#aiStatus'), 'Saved.', 'good');
};

// A real, tiny brief: 4 sample headlines, 1 watchlist stock, through the same validate-and-retry path.
$('#test').onclick = async () => {
  await chrome.storage.local.set({ ai: readAi() });
  const cfg = await loadAiConfig();
  if (!cfg.apiKey) return say($('#aiStatus'), `Add a ${PROVIDERS[cfg.provider].label} key first.`, 'bad');
  const now = Date.now();
  const items = [
    { n: 1, source: 'news', sourceName: 'Sample', title: 'Nifty ends higher as IT stocks gain', ts: now },
    { n: 2, source: 'news', sourceName: 'Sample', title: 'Infosys shares rise after deal win', ts: now, symbols: ['INFY'] },
    { n: 3, source: 'youtube', sourceName: 'Sample', title: 'Market closing bell: IT leads, banks flat', ts: now },
    { n: 4, source: 'news', sourceName: 'Sample', title: 'Rupee steady against the dollar', ts: now },
  ];
  const live = $('#testLive');
  live.hidden = false;
  live.textContent = '';
  say($('#aiStatus'), `Calling ${cfg.model}…`);
  try {
    const r = await generateJSON(cfg, makeBriefJob(items, [{ symbol: 'INFY', name: 'Infosys' }]), {
      onText: (c) => { live.textContent += c; live.scrollTop = live.scrollHeight; },
      onAttempt: (n) => { if (n > 1) live.textContent += '\n── retry ──\n'; },
    });
    say($('#aiStatus'), r.ok
      ? `✓ Works · ${r.attempts.length} attempt(s) · first token ${Math.round(r.ttftMs)} ms · ${(r.ms / 1000).toFixed(1)} s${r.cost != null ? ` · $${r.cost.toFixed(5)}` : ''}`
      : `✗ Reply failed validation twice: ${r.attempts.at(-1).errors[0]}`, r.ok ? 'good' : 'bad');
  } catch (e) {
    say($('#aiStatus'), '✗ ' + e.message, 'bad');
  }
};

fill();
