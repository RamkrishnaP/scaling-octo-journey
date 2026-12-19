The preview harness (`dev/mock.js`) reads saved RSS feeds from this folder. They aren't committed, because they are copies of news sites' content. To recreate them:

```bash
UA="Mozilla/5.0 (Macintosh) Chrome/131"
curl -sA "$UA" -o moneycontrol.xml https://www.moneycontrol.com/rss/latestnews.xml
curl -sA "$UA" -o mcbuzz.xml https://www.moneycontrol.com/rss/buzzingstocks.xml
curl -sA "$UA" -o etmarkets.xml https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms
curl -sA "$UA" -o etstocks.xml https://economictimes.indiatimes.com/markets/stocks/rssfeeds/2146842.cms
curl -sA "$UA" -o mint.xml https://www.livemint.com/rss/markets
curl -sA "$UA" -o bs.xml https://www.business-standard.com/rss/markets-106.rss
curl -sA "$UA" -o nse.xml https://nsearchives.nseindia.com/content/RSS/Online_announcements.xml
curl -sA "$UA" -o gnews.xml "https://news.google.com/rss/search?q=%22Reliance+Industries%22+stock&hl=en-IN&gl=IN&ceid=IN:en"
curl -sA "$UA" -o yt.xml "https://www.youtube.com/feeds/videos.xml?channel_id=UCe3qdG0A_gr-sEdat5y2twQ"
```
