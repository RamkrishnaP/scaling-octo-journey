// MarketPulse background worker: scheduled refresh of every source, de-duplication,
// watchlist tagging, notifications, badge, and posts captured by the x.com and instagram.com content scripts.
import { loadSettings, fetchChannel, fetchNewsFeed, fetchGoogleNews, fetchKeywordNews, fetchQuote, watchlistMatcher, keywordMatcher, hashId, isMarketText } from './sources.js';

const MAX_ITEMS = 900;
const KEEP_MS = 7 * 86400e3;

// Serialise every write to `items` so the refresh and incoming posts never race.
let chain = Promise.resolve();
const serial = (fn) => (chain = chain.then(fn).catch((e) => console.warn('MarketPulse:', e)));

const titleKey = (t) => t.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 90);

async function mergeItems(fresh, { notify }) {
  const { items = [] } = await chrome.storage.local.get('items');
  const byId = new Set(items.map((x) => x.id));
  const byTitle = new Set(items.map((x) => titleKey(x.title)));
  const now = Date.now();
  const added = [];
  for (const it of fresh) {
    const k = titleKey(it.title);
    if (byId.has(it.id) || byTitle.has(k)) continue; // same story from two feeds
    if (it.ts && now - it.ts > KEEP_MS) continue; // old entries still listed in a feed
    byId.add(it.id);
    byTitle.add(k);
    added.push({ ...it, ts: it.ts || now, addedAt: now });
  }
  if (!added.length) return [];
  const merged = [...added, ...items]
    .filter((x) => now - (x.ts || x.addedAt) < KEEP_MS)
    .sort((a, b) => (b.ts || 0) - (a.ts || 0))
    .slice(0, MAX_ITEMS);
  await chrome.storage.local.set({ items: merged });
  if (notify) await notifyHits(added);
  await updateBadge();
  return added;
}

async function notifyHits(added) {
  const s = await loadSettings();
  if (!s.notify) return;
  const hits = added.filter((x) => x.symbols?.length && !x.gn).slice(0, 3);
  const { notifUrls = {} } = await chrome.storage.session.get('notifUrls');
  for (const x of hits) {
    const nid = 'item:' + x.id;
    notifUrls[nid] = x.url;
    const icon = { youtube: '📺', x: '𝕏', instagram: '📸', nse: '🏛️', news: '📰' }[x.source] || '📰';
    chrome.notifications.create(nid, {
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: `⭐ ${x.symbols.join(', ')} · ${icon} ${x.sourceName}`,
      message: x.title.slice(0, 180),
    });
  }
  await chrome.storage.session.set({ notifUrls });
}

async function updateBadge() {
  const { items = [], lastSeen = 0 } = await chrome.storage.local.get(['items', 'lastSeen']);
  const n = items.filter((x) => x.addedAt > lastSeen).length;
  const hits = items.some((x) => x.addedAt > lastSeen && x.symbols?.length);
  await chrome.action.setBadgeText({ text: n ? (n > 99 ? '99+' : String(n)) : '' });
  await chrome.action.setBadgeBackgroundColor({ color: hits ? '#f59e0b' : '#16a34a' });
  if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ color: '#ffffff' });
}

// ------------------------------------------------------------------ refresh
let running = null;
async function refresh() {
  if (running) return running;
  running = (async () => {
    const s = await loadSettings();
    const match = watchlistMatcher(s.watchlist);
    const kwMatch = keywordMatcher(s.keywords);
    const symbols = new Set(s.watchlist.map((w) => w.symbol));
    const jobs = [
      ...s.channels.map((ch) => ({ key: 'yt:' + ch.id, name: ch.name, run: () => fetchChannel(ch) })),
      ...s.feeds.filter((f) => f.enabled).map((f) => ({ key: 'feed:' + f.id, name: f.name, feed: f, run: () => fetchNewsFeed(f) })),
      ...(s.googleNewsPerStock ? s.watchlist.map((w) => ({ key: 'gn:' + w.symbol, name: 'Google News · ' + w.symbol, run: () => fetchGoogleNews(w) })) : []),
      ...(s.googleNewsPerKeyword ? (s.keywords || []).map((k) => ({ key: 'gk:' + k, name: 'Google News · ' + k, run: () => fetchKeywordNews(k) })) : []),
    ];

    const status = {};
    const fresh = [];
    for (let i = 0; i < jobs.length; i += 6) {
      const batch = jobs.slice(i, i + 6);
      const res = await Promise.allSettled(batch.map((j) => j.run()));
      res.forEach((r, k) => {
        const j = batch[k];
        if (r.status === 'rejected') { status[j.key] = { name: j.name, ok: false, error: String(r.reason?.message || r.reason), at: Date.now() }; return; }
        let list = r.value.map((x) => {
          const tags = new Set(match(`${x.title} ${x.summary || ''}`));
          if (x.nseSymbol && symbols.has(x.nseSymbol)) tags.add(x.nseSymbol);
          if (x.forSymbol) tags.add(x.forSymbol);
          const kw = new Set(kwMatch(`${x.title} ${x.summary || ''}`));
          if (x.forKeyword) kw.add(x.forKeyword);
          const { nseSymbol, forSymbol, forKeyword, ...rest } = x;
          return { ...rest, id: hashId(x.url), symbols: [...tags], kw: [...kw] };
        });
        if (j.feed?.watchlistOnly) list = list.filter((x) => x.symbols.length);
        status[j.key] = { name: j.name, ok: true, count: list.length, at: Date.now() };
        fresh.push(...list);
      });
    }

    const { items: before = [] } = await chrome.storage.local.get('items');
    await serial(() => mergeItems(fresh, { notify: before.length > 0 }));

    // Prices: indices + watchlist.
    const quoteSyms = [...s.indices.map((x) => x.symbol), ...s.watchlist.map((w) => w.symbol)];
    const qr = await Promise.allSettled(quoteSyms.map(fetchQuote));
    const { quotes: oldQuotes = {} } = await chrome.storage.local.get('quotes');
    const quotes = { ...oldQuotes };
    qr.forEach((r, i) => { if (r.status === 'fulfilled') quotes[quoteSyms[i]] = r.value; });
    const quoteErr = qr.filter((r) => r.status === 'rejected').length;
    status.quotes = { name: 'Prices (Yahoo Finance)', ok: quoteErr < quoteSyms.length, count: quoteSyms.length - quoteErr, error: quoteErr ? `${quoteErr} failed` : '', at: Date.now() };

    await chrome.storage.local.set({ quotes, meta: { lastRefresh: Date.now(), status } });
  })().finally(() => { running = null; });
  return running;
}

// ------------------------------------------------------------------ posts from x.com / instagram.com
async function acceptPosts(platform, posts) {
  const s = await loadSettings();
  const match = watchlistMatcher(s.watchlist);
  const kwMatch = keywordMatcher(s.keywords);
  const handles = platform === 'instagram' ? s.igHandles : s.xHandles;
  const anyMarket = platform === 'instagram' ? s.igCaptureAnyMarketPost : s.xCaptureAnyMarketTweet;
  const tracked = new Set((handles || []).map((h) => h.replace(/^@/, '').toLowerCase()));
  const keep = [];
  for (const t of posts) {
    if (!t.text) continue;
    const symbols = match(t.text);
    const kw = kwMatch(t.text);
    const isTracked = tracked.has(t.handle.toLowerCase());
    const markety = symbols.length || kw.length || /\$[A-Z]{3,}/.test(t.text) || isMarketText(t.text);
    // Kept: anything naming a keyword or watchlist stock, from any account (this is what keyword
    // searches collect); market posts from tracked accounts; and, if enabled, any market post.
    // On Instagram, tracked accounts must still be on-topic, since lifestyle posts are common there.
    const keepIt = kw.length || symbols.length || (isTracked && (platform === 'x' || markety)) || (anyMarket && markety);
    if (!keepIt) continue;
    keep.push({
      id: hashId(t.url), source: platform, sourceName: '@' + t.handle, author: t.name || t.handle,
      title: t.text.replace(/\s+/g, ' ').slice(0, 280), url: t.url, summary: '', ts: t.ts || Date.now(), symbols, kw, tracked: isTracked,
      thumb: t.thumb || '',
    });
  }
  if (keep.length) await serial(() => mergeItems(keep, { notify: true }));
  return keep.length;
}

// ------------------------------------------------------------------ wiring
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg.type === 'refresh') { refresh().then(() => reply({ ok: true }), (e) => reply({ ok: false, error: String(e) })); return true; }
  if (msg.type === 'tweets') { acceptPosts('x', msg.tweets).then((n) => reply({ ok: true, kept: n })); return true; }
  if (msg.type === 'igposts') { acceptPosts('instagram', msg.posts).then((n) => reply({ ok: true, kept: n })); return true; }
  if (msg.type === 'seen') { chrome.storage.local.set({ lastSeen: Date.now() }).then(updateBadge).then(() => reply({ ok: true })); return true; }
  return false;
});

chrome.notifications.onClicked.addListener(async (nid) => {
  const { notifUrls = {} } = await chrome.storage.session.get('notifUrls');
  if (notifUrls[nid]) chrome.tabs.create({ url: notifUrls[nid] });
  chrome.notifications.clear(nid);
});

chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'refresh') refresh(); });

async function schedule() {
  const s = await loadSettings();
  await chrome.alarms.create('refresh', { periodInMinutes: Math.max(5, Number(s.refreshMin) || 15) });
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.settings) { schedule(); refresh(); }
});

chrome.runtime.onInstalled.addListener(async () => { await schedule(); refresh(); });
chrome.runtime.onStartup.addListener(async () => { await schedule(); refresh(); });
