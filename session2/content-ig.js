// MarketPulse on instagram.com: reads post and reel captions on pages you open (home feed,
// a profile, a hashtag page like /explore/tags/nifty/, or a single post) and forwards them to the
// background worker, which keeps the ones naming your keywords, watchlist or tracked accounts.
// Instagram has no free API, so nothing runs unless you open Instagram. It never scrolls or clicks;
// for grid tiles it reads up to 15 captions per page from the post pages (see readGrid).
(() => {
  const seen = new Set();
  let queue = [];
  let timer = null;
  const POST_RE = /\/(?:[\w.]+\/)?(p|reel|reels)\/([\w-]+)/;
  const RESERVED = new Set(['p', 'reel', 'reels', 'explore', 'stories', 'direct', 'accounts', 'about', 'legal', '']);

  const handleFromPath = (path) => {
    const first = path.split('/')[1] || '';
    return RESERVED.has(first) ? '' : first;
  };
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();

  function push(code, kind, handle, text, ts, thumb) {
    if (!code || !text || seen.has(code)) return;
    seen.add(code);
    queue.push({
      id: code,
      handle: handle || 'instagram',
      text: clean(text).slice(0, 600),
      ts: ts || null,
      url: `https://www.instagram.com/${kind === 'p' ? 'p' : 'reel'}/${code}/`,
      thumb: thumb || '',
    });
  }

  // 1. Posts in the home feed (and the post a single post/reel page shows): <article> with a time link.
  function readArticle(article) {
    const timeEl = article.querySelector('time[datetime]');
    const link = timeEl?.closest('a[href]') || article.querySelector('a[href*="/p/"], a[href*="/reel/"]');
    const m = link?.getAttribute('href')?.match(POST_RE);
    if (!m) return;
    const userLink = [...article.querySelectorAll('a[href^="/"]')].find((a) => {
      const h = handleFromPath(a.getAttribute('href'));
      return h && clean(a.textContent) === h;
    });
    const handle = userLink ? handleFromPath(userLink.getAttribute('href')) : handleFromPath(location.pathname);
    // The caption is the longest text run in the post that is not the user name or a comment count.
    const caption = [...article.querySelectorAll('h1, span[dir="auto"], div[dir="auto"]')]
      .map((el) => clean(el.innerText))
      .filter((t) => t && t !== handle && !/^\d[\d,.]*\s*(likes?|comments?|views?)$/i.test(t))
      .sort((a, b) => b.length - a.length)[0];
    const img = article.querySelector('img[alt]:not([alt*="profile picture"])');
    push(m[2], m[1], handle, caption || img?.alt, Date.parse(timeEl?.getAttribute('datetime')) || null, img?.src);
  }

  // 2. Grids (a profile, or a hashtag page such as /explore/tags/crudeoil/): tiles carry no caption,
  // only "Photo by X on <date>", so read each visible tile's caption from its post page metadata.
  // Bounded: at most 15 tiles per page you open, one request every 1.2 s, each post once.
  const MAX_PER_PAGE = 15;
  let pageKey = location.pathname, fetchedOnPage = 0, fetching = false;
  const tileQueue = [];
  const decodeHtml = (s) => { const t = document.createElement('textarea'); t.innerHTML = s; return t.value; };

  function readGrid(root) {
    if (location.pathname !== pageKey) { pageKey = location.pathname; fetchedOnPage = 0; tileQueue.length = 0; }
    root.querySelectorAll?.('a[href*="/p/"], a[href*="/reel/"]').forEach((a) => {
      if (a.closest('article')) return;
      const href = a.getAttribute('href');
      const m = href.match(POST_RE);
      if (!m || seen.has(m[2]) || tileQueue.some((t) => t.code === m[2])) return;
      if (fetchedOnPage + tileQueue.length >= MAX_PER_PAGE) return;
      tileQueue.push({ code: m[2], kind: m[1], href, thumb: a.querySelector('img')?.src || '' });
    });
    pumpTiles();
  }

  async function pumpTiles() {
    if (fetching) return;
    fetching = true;
    while (tileQueue.length && fetchedOnPage < MAX_PER_PAGE) {
      const t = tileQueue.shift();
      if (seen.has(t.code)) continue;
      fetchedOnPage++;
      try {
        const html = await (await fetch(t.href, { credentials: 'include' })).text();
        const og = decodeHtml((html.match(/<meta property="og:description" content="([^"]*)"/) || [])[1] || '');
        // e.g. 88 likes, 3 comments - zerodhaonline on December 18, 2026: "Aftermarket Report ..."
        const m = og.match(/-\s*([\w.]+) on ([A-Z][a-z]+ \d{1,2}, \d{4}):\s*"([\s\S]*)"?\s*$/);
        if (m) {
          push(t.code, t.kind, m[1], m[3].replace(/"$/, ''), Date.parse(m[2]) || null, t.thumb);
          if (queue.length && !timer) timer = setTimeout(flush, 800);
        } else seen.add(t.code);
      } catch { seen.add(t.code); }
      await new Promise((r) => setTimeout(r, 1200));
    }
    fetching = false;
  }

  function flush() {
    timer = null;
    if (!queue.length) return;
    const posts = queue.splice(0, 50);
    chrome.runtime.sendMessage({ type: 'igposts', posts }).catch(() => {});
    if (queue.length) timer = setTimeout(flush, 500);
  }

  function scan(root) {
    const arts = new Set(root.querySelectorAll ? root.querySelectorAll('article') : []);
    const host = root.closest?.('article');
    if (host) arts.add(host);
    arts.forEach(readArticle);
    readGrid(root);
    if (queue.length && !timer) timer = setTimeout(flush, 1500);
  }

  // Instagram renders lazily, so rescan what changed, debounced.
  let pending = new Set();
  let raf = null;
  new MutationObserver((muts) => {
    for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) pending.add(n);
    if (!raf) raf = setTimeout(() => { raf = null; const nodes = pending; pending = new Set(); nodes.forEach(scan); }, 400);
  }).observe(document.body, { childList: true, subtree: true });
  scan(document);
})();
