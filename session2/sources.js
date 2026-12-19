// MarketPulse sources: defaults, an RSS/Atom parser that works in a service worker
// (no DOMParser there), fetchers, and watchlist matching. No API keys needed.

// ------------------------------------------------------------------ defaults
// YouTube channel ids were resolved from their @handles and checked by name on 2026-12-19.
export const DEFAULT_SETTINGS = {
  refreshMin: 15,
  notify: true,
  googleNewsPerStock: true,
  googleNewsPerKeyword: true,
  // Topics to follow everywhere: tagged in all sources, searched on Google News,
  // and used for one-click live searches on X and Instagram hashtags.
  keywords: ['NIFTY', 'SENSEX', 'BANK NIFTY', 'CRUDE OIL', 'GOLD', 'RUPEE', 'RBI', 'FII', 'IPO'],
  xCaptureAnyMarketTweet: true,
  indices: [
    { symbol: '^NSEI', name: 'NIFTY 50' },
    { symbol: '^BSESN', name: 'SENSEX' },
    { symbol: '^NSEBANK', name: 'BANK NIFTY' },
    { symbol: '^INDIAVIX', name: 'INDIA VIX' },
  ],
  watchlist: [
    { symbol: 'RELIANCE', name: 'Reliance Industries', aliases: ['Reliance', 'RIL'] },
    { symbol: 'HDFCBANK', name: 'HDFC Bank', aliases: ['HDFC Bank'] },
    { symbol: 'TCS', name: 'Tata Consultancy Services', aliases: ['TCS'] },
    { symbol: 'INFY', name: 'Infosys', aliases: ['Infosys'] },
    { symbol: 'ICICIBANK', name: 'ICICI Bank', aliases: ['ICICI Bank'] },
    { symbol: 'SBIN', name: 'State Bank of India', aliases: ['SBI', 'State Bank of India'] },
  ],
  channels: [
    { id: 'UCmRbHAgG2k2vDUvb3xsEunQ', name: 'CNBC-TV18', marketsOnly: true },
    { id: 'UCI_mwTKUhicNzFrhm33MzBQ', name: 'ET Now', marketsOnly: true },
    { id: 'UC3uJIdRFTGgLWrUziaHbzrg', name: 'NDTV Profit', marketsOnly: true },
    { id: 'UCkXopQ3ubd-rnXnStZqCl2w', name: 'Zee Business', marketsOnly: true },
    { id: 'UCQIycDaLsBpMKjOCeaKUYVg', name: 'CNBC Awaaz', marketsOnly: true },
    { id: 'UC59YUBhNLMkS2Q8NBWBGHAA', name: 'Zerodha', marketsOnly: false },
    { id: 'UCe3qdG0A_gr-sEdat5y2twQ', name: 'CA Rachana Ranade', marketsOnly: false },
    { id: 'UCwAdQUuPT6laN-AQR17fe1g', name: 'Pranjal Kamra', marketsOnly: false },
    { id: 'UCTcRR6rGIf6gsUF0aGclOpw', name: 'Akshat Shrivastava', marketsOnly: false },
    { id: 'UCBnG19e3YPT3OTMY7uFfu7A', name: 'Vivek Bajaj', marketsOnly: false },
    { id: 'UCMec1m9iUC3agiEK-nsndSg', name: 'Elearnmarkets', marketsOnly: false },
    { id: 'UCAWzocY-z36BGgbSrYMCsZQ', name: 'Groww', marketsOnly: false },
  ],
  feeds: [
    { id: 'mc-latest', name: 'Moneycontrol', url: 'https://www.moneycontrol.com/rss/latestnews.xml', enabled: true },
    { id: 'mc-reports', name: 'Moneycontrol Markets', url: 'https://www.moneycontrol.com/rss/marketreports.xml', enabled: true },
    { id: 'mc-buzz', name: 'Moneycontrol Buzzing', url: 'https://www.moneycontrol.com/rss/buzzingstocks.xml', enabled: true },
    { id: 'et-markets', name: 'ET Markets', url: 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms', enabled: true },
    { id: 'et-stocks', name: 'ET Stocks', url: 'https://economictimes.indiatimes.com/markets/stocks/rssfeeds/2146842.cms', enabled: true },
    { id: 'mint', name: 'Mint Markets', url: 'https://www.livemint.com/rss/markets', enabled: true },
    { id: 'bs', name: 'Business Standard', url: 'https://www.business-standard.com/rss/markets-106.rss', enabled: true },
    // Thousands of filings a day: only those for watchlist companies are kept.
    { id: 'nse', name: 'NSE filings', url: 'https://nsearchives.nseindia.com/content/RSS/Online_announcements.xml', enabled: true, watchlistOnly: true },
  ],
  // Starter list. Check and edit these in Options.
  xHandles: ['NSEIndia', 'BSEIndia', 'ETMarkets', 'moneycontrolcom', 'CNBCTV18Live', 'ETNOWlive', 'Nithin0dha', 'deepakshenoy'],
  // Starter list of Indian finance accounts on Instagram. Check and edit these in Options.
  igHandles: ['zerodhaonline', 'cnbctv18india', 'moneycontrolcom', 'economictimes', 'ca_rachanaranade', 'pranjalkamra', 'groww_official', 'finology.in'],
  igCaptureAnyMarketPost: false,
};

export async function loadSettings() {
  const { settings } = await chrome.storage.local.get('settings');
  return { ...DEFAULT_SETTINGS, ...(settings || {}) };
}

// ------------------------------------------------------------------ text helpers
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
export function decode(s = '') {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
      if (e[0] === '#') return String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
      return ENT[e.toLowerCase()] ?? m;
    });
}
const stripTags = (s) => s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

export function hashId(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

// NSE uses "19-Dec-2026 11:49:17" in IST.
function parseDate(s) {
  if (!s) return null;
  const nse = s.match(/^(\d{1,2})-(\w{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2})$/);
  if (nse) {
    const t = Date.parse(`${nse[2]} ${nse[1]}, ${nse[3]} ${nse[4]}:${nse[5]}:${nse[6]} GMT+0530`);
    return Number.isNaN(t) ? null : t;
  }
  const t = Date.parse(s);
  return Number.isNaN(t) ? null : t;
}

// ------------------------------------------------------------------ RSS / Atom parser
const tag = (xml, name) => {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? decode(m[1]).trim() : '';
};
const attr = (xml, name, a) => {
  const m = xml.match(new RegExp(`<${name}\\s[^>]*${a}="([^"]*)"`, 'i'));
  return m ? decode(m[1]) : '';
};

export function parseFeed(xml) {
  const blocks = [...xml.matchAll(/<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi)].map((m) => m[2]);
  return blocks.map((b) => {
    const rawDesc = tag(b, 'description') || tag(b, 'media:description') || tag(b, 'summary') || tag(b, 'content');
    const link = tag(b, 'link') || attr(b, 'link', 'href');
    const thumb = attr(b, 'media:thumbnail', 'url') || attr(b, 'enclosure', 'url') || (rawDesc.match(/<img[^>]+src="([^"]+)"/i) || [])[1] || '';
    return {
      title: stripTags(decode(tag(b, 'title'))),
      url: link,
      summary: stripTags(decode(rawDesc)).slice(0, 400),
      ts: parseDate(tag(b, 'pubDate') || tag(b, 'published') || tag(b, 'updated') || tag(b, 'dc:date')),
      author: tag(b, 'name') || tag(b, 'dc:creator') || '',
      videoId: tag(b, 'yt:videoId'),
      thumb,
    };
  }).filter((x) => x.title && x.url);
}

// ------------------------------------------------------------------ matching
const MARKET_WORDS = /\b(nifty|sensex|bank ?nifty|stock|stocks|share|shares|market|markets|trading|trader|ipo|f&o|options?|futures|rbi|sebi|nse|bse|fii|dii|q[1-4]|earnings|results|dividend|budget|rupee|gold|crude|mutual funds?|smallcap|midcap|largecap|portfolio|invest(ing|ment|or)?)\b/i;
export const isMarketText = (s) => MARKET_WORDS.test(s);

// "BANK NIFTY" also matches "Bank Nifty", "BankNifty" and "#banknifty"; "CRUDE OIL" matches "#crudeoil".
export function keywordMatcher(keywords) {
  const rules = (keywords || []).filter(Boolean).map((k) => ({
    k,
    re: new RegExp(`(^|[^A-Za-z0-9])#?${k.trim().split(/\s+/).map(esc).join('[\\s_-]*')}(?![A-Za-z0-9])`, 'i'),
  }));
  return (text) => rules.filter((r) => r.re.test(text)).map((r) => r.k);
}
export const hashtagOf = (k) => k.toLowerCase().replace(/[^a-z0-9]+/g, '');

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export function watchlistMatcher(watchlist) {
  const rules = watchlist.map((w) => ({
    symbol: w.symbol,
    // Everything matches case-sensitively, so "Reliance" the company is not "reliance on imports".
    // Symbols also match as a $cashtag; names also match in ALL CAPS headlines.
    sym: new RegExp(`(^|[^A-Za-z0-9])\\$?${esc(w.symbol)}(?![A-Za-z0-9])`),
    names: [w.name, ...(w.aliases || [])].filter(Boolean)
      .flatMap((n) => [n, n.toUpperCase()]).map((n) => new RegExp(`\\b${esc(n)}\\b`)),
  }));
  return (text) => rules.filter((r) => r.sym.test(text) || r.names.some((n) => n.test(text))).map((r) => r.symbol);
}

// ------------------------------------------------------------------ fetchers
async function getText(url) {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`);
  return res.text();
}

export async function fetchChannel(ch) {
  const xml = await getText(`https://www.youtube.com/feeds/videos.xml?channel_id=${ch.id}`);
  return parseFeed(xml)
    .filter((v) => !ch.marketsOnly || isMarketText(v.title + ' ' + v.summary))
    .map((v) => ({
      source: 'youtube',
      sourceName: ch.name,
      title: v.title,
      url: v.url || `https://www.youtube.com/watch?v=${v.videoId}`,
      summary: v.summary.slice(0, 240),
      ts: v.ts,
      thumb: v.videoId ? `https://i.ytimg.com/vi/${v.videoId}/mqdefault.jpg` : v.thumb,
    }));
}

export async function fetchNewsFeed(feed) {
  const xml = await getText(feed.url);
  return parseFeed(xml).map((n) => {
    const item = { source: feed.id === 'nse' ? 'nse' : 'news', sourceName: feed.name, title: n.title, url: n.url, summary: n.summary, ts: n.ts, thumb: n.thumb };
    if (feed.id === 'nse') {
      // Filing PDFs are named SYMBOL_ddmmyyyy..., the most reliable way to match the watchlist.
      item.nseSymbol = (n.url.match(/\/corporate\/([A-Z0-9&-]+)_\d/) || [])[1] || '';
      item.title = `${n.title}: ${(n.summary.split('|SUBJECT:')[1] || n.summary).trim()}`;
    }
    return item;
  });
}

// Latest news for a topic keyword ("CRUDE OIL"), last 2 days, Indian edition.
export async function fetchKeywordNews(keyword) {
  const q = encodeURIComponent(`"${keyword}" when:2d`);
  const xml = await getText(`https://news.google.com/rss/search?q=${q}&hl=en-IN&gl=IN&ceid=IN:en`);
  return parseFeed(xml).slice(0, 15).map((n) => {
    const parts = n.title.split(' - ');
    const publisher = parts.length > 1 ? parts.pop() : 'Google News';
    return { source: 'news', sourceName: publisher, title: parts.join(' - '), url: n.url, summary: '', ts: n.ts, forKeyword: keyword, gn: true };
  });
}

export async function fetchGoogleNews(stock) {
  const q = encodeURIComponent(`"${stock.name}" stock`);
  const xml = await getText(`https://news.google.com/rss/search?q=${q}&hl=en-IN&gl=IN&ceid=IN:en`);
  return parseFeed(xml).slice(0, 12).map((n) => {
    const parts = n.title.split(' - ');
    const publisher = parts.length > 1 ? parts.pop() : 'Google News';
    return { source: 'news', sourceName: publisher, title: parts.join(' - '), url: n.url, summary: '', ts: n.ts, forSymbol: stock.symbol, gn: true };
  });
}

// Yahoo Finance chart endpoint: no key; NSE stocks use the .NS suffix.
export async function fetchQuote(symbol) {
  const y = symbol.startsWith('^') ? symbol : `${symbol}.NS`;
  const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(y)}?range=1d&interval=15m`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${res.status}`);
  const m = (await res.json()).chart.result[0].meta;
  const prev = m.chartPreviousClose ?? m.previousClose;
  return {
    symbol,
    price: m.regularMarketPrice,
    prev,
    change: m.regularMarketPrice - prev,
    pct: ((m.regularMarketPrice - prev) / prev) * 100,
    time: m.regularMarketTime * 1000,
  };
}

// NSE equity session, Mon–Fri 09:15–15:30 IST. Exchange holidays are not modelled.
export function marketStatus(now = new Date()) {
  const ist = new Date(now.getTime() + (330 + now.getTimezoneOffset()) * 60e3);
  const mins = ist.getHours() * 60 + ist.getMinutes();
  const day = ist.getDay();
  if (day === 0 || day === 6) return { open: false, label: 'Closed · weekend' };
  if (mins < 9 * 60) return { open: false, label: 'Pre-open at 9:00 IST' };
  if (mins < 9 * 60 + 15) return { open: false, label: 'Pre-open session' };
  if (mins <= 15 * 60 + 30) return { open: true, label: 'Market open' };
  return { open: false, label: 'Closed · opens 9:15 IST' };
}
