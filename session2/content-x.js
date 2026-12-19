// MarketPulse on x.com: passively reads posts already rendered on pages you open
// (your timeline, a List, or the "X watch" search MarketPulse opens) and forwards them to
// the background worker, which keeps the ones from tracked traders or about markets.
// It never scrolls, clicks, loads extra pages or sends anything except to MarketPulse itself.
(() => {
  const seen = new Set();
  let queue = [];
  let timer = null;

  function readTweet(article) {
    const timeEl = article.querySelector('time[datetime]');
    const link = timeEl?.closest('a[href*="/status/"]');
    const textEl = article.querySelector('[data-testid="tweetText"]');
    if (!link || !textEl) return null;
    const path = new URL(link.href, location.origin).pathname; // /handle/status/123
    const [, handle, , id] = path.split('/');
    if (!handle || !id || seen.has(id)) return null;
    seen.add(id);
    const nameEl = article.querySelector('[data-testid="User-Name"] span');
    return {
      id,
      handle,
      name: nameEl?.textContent?.trim() || handle,
      text: textEl.innerText.trim(),
      ts: Date.parse(timeEl.getAttribute('datetime')) || Date.now(),
      url: `https://x.com/${handle}/status/${id}`,
    };
  }

  function flush() {
    timer = null;
    if (!queue.length) return;
    const tweets = queue.splice(0, 50);
    chrome.runtime.sendMessage({ type: 'tweets', tweets }).catch(() => {});
    if (queue.length) timer = setTimeout(flush, 500);
  }

  const SEL = 'article[data-testid="tweet"]';
  function scan(root) {
    // The added node may be the post itself, sit inside one (text rendered late), or contain several.
    const found = new Set(root.querySelectorAll ? root.querySelectorAll(SEL) : []);
    const host = root.closest?.(SEL);
    if (host) found.add(host);
    found.forEach((a) => {
      const t = readTweet(a);
      if (t) queue.push(t);
    });
    if (queue.length && !timer) timer = setTimeout(flush, 1500);
  }

  new MutationObserver((muts) => {
    for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) scan(n);
  }).observe(document.body, { childList: true, subtree: true });
  scan(document);
})();
