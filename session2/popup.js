import { loadSettings, marketStatus, hashtagOf } from './sources.js';
import { loadAiConfig, PROVIDERS } from './llm.js';
import { runBrief, selectForBrief } from './brief.js';

// Opened as a plain page (design work)? Use the fake chrome with sample data.
if (!globalThis.chrome?.runtime?.id) await import('./dev/mock.js');

const $ = (s) => document.querySelector(s);
function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}
const timeAgo = (ts) => {
  const s = Math.max(0, (Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m`;
  if (s < 86400) return `${Math.floor(s / 3600)}h`;
  return `${Math.floor(s / 86400)}d`;
};
const fmt = (n, d = 2) => n == null ? '—' : n.toLocaleString('en-IN', { minimumFractionDigits: d, maximumFractionDigits: d });
const ICON = { youtube: '📺', x: '𝕏', instagram: '📸', news: '📰', nse: '🏛️' };
let toastT;
const toast = (m) => { const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => (t.hidden = true), 2200); };

let S, items = [], quotes = {}, meta = {}, read = {}, lastSeen = 0, filter = 'all';

async function load() {
  S = await loadSettings();
  ({ items = [], quotes = {}, meta = {}, read = {}, lastSeen = 0 } = await chrome.storage.local.get(['items', 'quotes', 'meta', 'read', 'lastSeen']));
}

// ------------------------------------------------------------------ header
function renderHeader() {
  const ms = marketStatus();
  const upd = meta.lastRefresh ? `updated ${timeAgo(meta.lastRefresh)} ago` : 'not refreshed yet';
  $('#status').replaceChildren(h('span', { class: 'dot', style: '' }), `${ms.label} · ${upd}`);
  $('#status .dot').style.background = ms.open ? 'var(--up)' : '#64748b';
  $('#ticker').replaceChildren(...S.indices.map((ix) => {
    const q = quotes[ix.symbol];
    const cls = !q ? '' : q.change >= 0 ? 'up' : 'down';
    return h('div', { class: 'tk', title: q ? `as of ${new Date(q.time).toLocaleTimeString('en-IN')}` : 'no price yet' },
      h('div', { class: 'n' }, ix.name),
      h('div', { class: 'p' }, q ? fmt(q.price) : '—'),
      h('div', { class: 'c ' + cls }, q ? `${q.change >= 0 ? '▲' : '▼'} ${fmt(Math.abs(q.pct))}%` : ''));
  }));
  const fresh = items.filter((x) => x.addedAt > lastSeen).length;
  $('#newCount').textContent = fresh ? `${fresh} new` : '';
}

// ------------------------------------------------------------------ feed
function itemRow(x, { compact = false } = {}) {
  const unread = !read[x.id];
  return h('li', {
    class: 'it' + (unread ? ' unread' : ''),
    onclick: async () => {
      read[x.id] = Date.now();
      await chrome.storage.local.set({ read });
      chrome.tabs.create({ url: x.url });
    },
  },
    x.thumb && !compact && x.source === 'youtube' ? h('img', { class: 'thumb', src: x.thumb, alt: '', onerror: (e) => e.target.replaceWith(h('span', { class: 'src' }, '📺')) }) : h('span', { class: 'src' }, ICON[x.source] || '📰'),
    h('div', { class: 'main' },
      h('div', { class: 't' }, x.title),
      h('div', { class: 'm' }, `${x.sourceName} · ${timeAgo(x.ts || x.addedAt)}`, ...(x.symbols || []).map((s) => h('span', { class: 'sym' }, s)), ...(x.kw || []).map((k) => h('span', { class: 'kwtag' }, k)))));
}

function renderFeed() {
  const q = $('#q').value.trim().toLowerCase();
  const list = items.filter((x) => {
    if (filter === 'watch' && !x.symbols?.length) return false;
    if (filter === 'kw' && !x.kw?.length) return false;
    if (['youtube', 'x', 'instagram', 'nse'].includes(filter) && x.source !== filter) return false;
    if (filter === 'news' && x.source !== 'news') return false;
    return !q || `${x.title} ${x.sourceName} ${(x.symbols || []).join(' ')}`.toLowerCase().includes(q);
  });

  // Search launchers: X and Instagram have no free API, so their posts arrive from pages you open.
  const hint = $('#xhint');
  hint.hidden = !['x', 'instagram', 'kw'].includes(filter);
  const kwBtn = (k, fn) => h('button', { class: 'kwbtn', onclick: () => fn(k) }, k);
  if (filter === 'x' || filter === 'kw') {
    hint.replaceChildren(h('div', {}, '𝕏 Latest posts for: '),
      h('div', { class: 'kwrow' }, h('button', { class: 'kwbtn all', onclick: () => openXSearch(S.keywords) }, 'All keywords'),
        ...S.keywords.map((k) => kwBtn(k, (x) => openXSearch([x]))),
        h('button', { class: 'kwbtn', onclick: openXWatch }, `Tracked accounts (${S.xHandles.length})`)));
  }
  if (filter === 'instagram' || filter === 'kw') {
    hint.append(h('div', { style: 'margin-top:6px' }, '📸 Instagram hashtags: '),
      h('div', { class: 'kwrow' }, ...S.keywords.map((k) => kwBtn('#' + hashtagOf(k), () => openIgTag(k))),
        h('button', { class: 'kwbtn', onclick: openIgProfiles }, `Tracked accounts (${S.igHandles.length})`)));
    if (filter === 'instagram') hint.prepend(h('div', { class: 'muted' }, 'Captions are read from Instagram pages you open while signed in.'));
  }

  $('#feed').replaceChildren(...(list.length ? list.slice(0, 150).map((x) => itemRow(x)) : [h('li', { class: 'empty' },
    items.length ? (filter === 'nse' && !$('#q').value ? 'No NSE filings from your watchlist companies yet. Filings for other companies are skipped.' : 'Nothing matches.') : 'Fetching the first batch of videos, news and filings… this takes a few seconds.')]));
}

// X search syntax: ("CRUDE OIL" OR NIFTY) lang:en, newest first.
function openXSearch(kws) {
  const q = kws.map((k) => (/\s/.test(k) ? `"${k}"` : k)).join(' OR ');
  chrome.tabs.create({ url: `https://x.com/search?q=${encodeURIComponent(kws.length > 1 ? `(${q})` : q)}&f=live` });
}
function openIgTag(k) {
  chrome.tabs.create({ url: `https://www.instagram.com/explore/tags/${hashtagOf(k)}/` });
}
function openXWatch() {
  const q = S.xHandles.map((x) => `from:${x.replace(/^@/, '')}`).join(' OR ');
  chrome.tabs.create({ url: `https://x.com/search?q=${encodeURIComponent(`(${q})`)}&f=live` });
}
function openIgProfiles() {
  for (const hdl of S.igHandles.slice(0, 6)) chrome.tabs.create({ url: `https://www.instagram.com/${hdl.replace(/^@/, '')}/`, active: false });
  toast(`Opened ${Math.min(6, S.igHandles.length)} profiles in background tabs`);
}

$('#chips').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  filter = b.dataset.f;
  document.querySelectorAll('#chips button').forEach((x) => x.classList.toggle('active', x === b));
  renderFeed();
});
$('#q').addEventListener('input', renderFeed);

// ------------------------------------------------------------------ watchlist
let openSym = null;
function renderWatch() {
  $('#watch').replaceChildren(...S.watchlist.map((w) => {
    const q = quotes[w.symbol];
    const mine = items.filter((x) => x.symbols?.includes(w.symbol));
    const today = mine.filter((x) => Date.now() - (x.ts || x.addedAt) < 86400e3).length;
    const row = h('li', { class: 'wrow' },
      h('div', { class: 'head', onclick: () => { openSym = openSym === w.symbol ? null : w.symbol; renderWatch(); } },
        h('span', { class: 's' }, w.symbol),
        h('span', { class: 'nm' }, w.name),
        h('span', { class: 'cnt' }, `${today} today`),
        h('span', { class: 'px' }, q ? `₹${fmt(q.price)}` : '—'),
        h('span', { class: q ? (q.change >= 0 ? 'up' : 'down') : '' }, q ? `${q.change >= 0 ? '+' : ''}${fmt(q.pct)}%` : ''),
        h('button', { class: 'x', title: 'Remove', onclick: async (e) => {
          e.stopPropagation();
          S.watchlist = S.watchlist.filter((x) => x.symbol !== w.symbol);
          await saveSettings();
          renderWatch();
        } }, '✕')),
      openSym === w.symbol && h('ul', { class: 'list news' }, ...(mine.length ? mine.slice(0, 8).map((x) => itemRow(x, { compact: true })) : [h('li', { class: 'empty' }, 'No coverage collected yet.')])));
    return row;
  }));
}
async function saveSettings() {
  const { settings = {} } = await chrome.storage.local.get('settings');
  await chrome.storage.local.set({ settings: { ...settings, watchlist: S.watchlist } });
}
$('#addForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const symbol = $('#addSym').value.trim().toUpperCase().replace(/\.NS$/, '');
  const name = $('#addName').value.trim() || symbol;
  if (!/^[A-Z0-9&-]{2,20}$/.test(symbol)) return toast('Use the NSE symbol, e.g. TATASTEEL');
  if (S.watchlist.some((w) => w.symbol === symbol)) return toast(`${symbol} is already on the list`);
  S.watchlist.push({ symbol, name, aliases: name !== symbol ? [name] : [] });
  await saveSettings();
  $('#addSym').value = $('#addName').value = '';
  toast(`Added ${symbol}. Fetching its news…`);
  renderWatch();
});

// ------------------------------------------------------------------ AI brief
let abort = null;
async function renderBriefHeader() {
  const cfg = await loadAiConfig();
  $('#aiModel').textContent = `${PROVIDERS[cfg.provider].label} · ${cfg.model} · ${cfg.structured ? 'native JSON schema' : 'schema in prompt'}`;
  if (!cfg.apiKey) $('#briefStatus').textContent = 'Add an API key in Settings to use the AI brief.';
  return cfg;
}

$('#briefRun').onclick = async () => {
  if (abort) return abort.abort();
  const cfg = await renderBriefHeader();
  if (!cfg.apiKey) return chrome.runtime.openOptionsPage();
  const chosen = selectForBrief(items);
  if (chosen.length < 3) return ($('#briefStatus').textContent = 'Not enough items yet. Refresh first.');
  const live = $('#briefLive');
  live.hidden = false;
  live.textContent = '';
  $('#briefOut').replaceChildren();
  abort = new AbortController();
  $('#briefRun').textContent = '■ Stop';
  $('#briefRun').classList.add('stop');
  try {
    const r = await runBrief(cfg, chosen, S.watchlist, {
      signal: abort.signal,
      onAttempt: (n, errs) => {
        $('#briefStatus').textContent = n === 1 ? `Reading ${chosen.length} items with ${cfg.model}…` : `Attempt 1 failed validation (${errs.length}). Retrying with the errors…`;
        if (n > 1) live.textContent += '\n\n──── retry ────\n';
      },
      onText: (c) => { live.textContent += c; live.scrollTop = live.scrollHeight; },
    });
    $('#briefStatus').textContent = '';
    renderBrief(r, chosen);
    if (r.ok) await chrome.storage.local.set({ lastBrief: { at: Date.now(), r: { ...r, attempts: r.attempts.map((a) => ({ errors: a.errors })) }, chosen } });
  } catch (e) {
    $('#briefStatus').textContent = e.name === 'AbortError' ? 'Stopped.' : '⚠️ ' + e.message;
  } finally {
    abort = null;
    $('#briefRun').classList.remove('stop');
    $('#briefRun').textContent = '✨ Brief me on the last 24 hours';
  }
};

function renderBrief(r, chosen, at) {
  const out = $('#briefOut');
  const byN = new Map(chosen.map((x) => [x.n, x]));
  const refs = (ids) => h('div', { class: 'refs' }, ...ids.map((n) => byN.get(n)).filter(Boolean).slice(0, 4)
    .map((x) => h('a', { href: x.url, target: '_blank', title: x.title }, `${ICON[x.source] || ''} ${x.title}`)));
  const retry = r.attempts.length > 1 && h('div', { class: 'retry' + (r.ok ? ' ok' : '') },
    (r.ok ? '↻ Fixed on retry. ' : '✗ Still invalid after retry. ') + 'First attempt: ' + r.attempts[0].errors.slice(0, 2).join('; '));
  const metrics = r.ms != null && h('div', { class: 'metrics' },
    `${r.attempts.length} attempt(s) · first token ${Math.round(r.ttftMs ?? 0)} ms · ${(r.ms / 1000).toFixed(1)} s · ${r.inTok} in / ${r.outTok} out · ${r.cost == null ? '' : '$' + r.cost.toFixed(4)}`);
  if (!r.ok) return out.replaceChildren(retry || '', h('div', { class: 'retry' }, r.attempts.at(-1).errors.join('\n')), metrics || '');
  $('#briefLive').hidden = true;
  const b = r.result;
  out.replaceChildren(
    at ? h('div', { class: 'hint' }, `Last brief, ${timeAgo(at)} ago`) : '',
    h('div', { class: 'bhead' }, h('span', { class: 'mood ' + b.mood }, b.mood), b.headline),
    retry || '',
    b.themes.length ? h('h4', {}, 'Themes') : '',
    ...b.themes.map((t) => h('div', { class: 'theme' }, h('b', {}, t.title), t.summary, refs(t.item_ids))),
    h('h4', {}, 'Your watchlist'),
    ...b.watchlist.map((w) => h('div', { class: 'wt' }, h('b', {}, w.symbol), h('span', { class: 'tone ' + w.tone }, w.tone.replace('_', ' ')), h('span', {}, w.note, w.item_ids.length ? refs(w.item_ids) : ''))),
    b.must_read.length ? h('h4', {}, 'Worth opening') : '',
    ...b.must_read.map((m) => { const x = byN.get(m.item_id); return x ? itemRow({ ...x, title: `${x.title}: ${m.why}` }, { compact: true }) : ''; }),
    metrics || '',
  );
}

// ------------------------------------------------------------------ nav + refresh
const renderers = { feed: renderFeed, watch: renderWatch, brief: renderBriefHeader };
document.querySelectorAll('nav button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('nav button').forEach((x) => x.classList.toggle('active', x === b));
  document.querySelectorAll('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + b.dataset.view));
  renderers[b.dataset.view]();
}));
$('#btnSettings').onclick = () => chrome.runtime.openOptionsPage();

async function doRefresh() {
  $('#btnRefresh').classList.add('spin');
  await chrome.runtime.sendMessage({ type: 'refresh' });
  $('#btnRefresh').classList.remove('spin');
}
$('#btnRefresh').onclick = doRefresh;

chrome.storage.onChanged.addListener(async (ch, area) => {
  if (area !== 'local' || !(ch.items || ch.quotes || ch.meta || ch.settings)) return;
  await load();
  renderHeader();
  if ($('#view-feed').classList.contains('active')) renderFeed();
  if ($('#view-watch').classList.contains('active')) renderWatch();
});

// ------------------------------------------------------------------ boot
await load();
renderHeader();
renderFeed();
const { lastBrief } = await chrome.storage.local.get('lastBrief');
if (lastBrief && Date.now() - lastBrief.at < 6 * 3600e3) renderBrief(lastBrief.r, lastBrief.chosen, lastBrief.at);
// Badge counts what arrived since the popup was last opened; "new" highlighting stays for this visit.
chrome.runtime.sendMessage({ type: 'seen' });
if (!meta.lastRefresh || Date.now() - meta.lastRefresh > 5 * 60e3) doRefresh();
