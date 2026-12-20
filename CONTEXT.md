# portfolio-web-watch-gas

Portfolio sample: Google Apps Script that fetches a few list pages of the scraping practice site Books to Scrape once a day, records title/price/stock, diffs against the previous run, and notifies Slack only on change (test mode by default).

Human docs: `README.md` (ja) and `README.en.md` (en). This file is the glossary and implementation traps for agents. Read it plus `docs/agents/` before non-trivial work.

---

## Domain Language

**Snapshot**: list of `{ id, title, priceText, pricePence, availability }`. `id` is the book's URL slug (e.g. `a-light-in-the-attic_1000`).

**Diff**: `{ priceChanged, stockChanged, added, removed }` from `diffSnapshots(prev, curr)`.

**Test mode**: "Slackに送る" is not "はい". Messages go to the "通知ログ" sheet only.

## Implementation traps

- Never add code or URLs that access any host other than `books.toscrape.com`. `buildPageUrls` enforces this; keep the test for look-alike hosts.
- Keep the page cap (5) and the minimum interval (3 s). Do not fetch detail pages.
- Record only title, price and stock. No body text or images.
- On any fetch/parse failure, do not rewrite the "最新" sheet; notify the error instead.
- The first run records only (no notification).
- Prices are compared as integer pence. `getContentText('UTF-8')` is used because the site's header has no charset; the parser also accepts a garbled `Â£`.
- The webhook URL lives only in the script property `SLACK_WEBHOOK_URL`. Never log it, never put it in README or screenshots.
- All data is fictional / from a practice site.
