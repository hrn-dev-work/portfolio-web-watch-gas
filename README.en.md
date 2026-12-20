# Record prices and stock of fixed pages daily, and notify only when they change (sample app)

[![日本語](https://img.shields.io/badge/%E6%97%A5%E6%9C%AC%E8%AA%9E-57606a?style=for-the-badge)](./README.md) [![English](https://img.shields.io/badge/English-0969da?style=for-the-badge)](./README.en.md)

## What it is

Google Apps Script visits fixed web pages once a day, **records title, price and stock in a spreadsheet**, and **posts to Slack only when something changed** since the previous day.
It is a sample for people who check the same pages every morning. The only target is **[Books to Scrape](https://books.toscrape.com/)**, a fictional bookstore published for scraping practice.

**Measured on a real run**: 3 pages / 60 books fetched and recorded in **7.4 s** with a 3-second gap between pages (first run). After the trial menu shifted 2 previous prices, the second run took **8 s**, found 2 price drops, and wrote the message it would have sent to the "通知ログ" (notification log) sheet (December 2026).

| Target page (practice site) | "最新" (latest) sheet, changed rows colored | "通知ログ" (message that would have been sent) |
|---|---|---|
| ![Practice site list page](docs/screenshots/1-target-site.png) | ![Latest sheet with 2 price drops in green](docs/screenshots/2-latest.png) | ![Notification log in test mode](docs/screenshots/3-notice-log.png) |

Nothing was posted to Slack. Test mode is the default, and the message is kept in the 通知ログ sheet instead.

## What it does

1. **Daily fetch** of 3 list pages (60 books) with **3 seconds between requests**. Page count and interval are set in the settings sheet (max 5 pages, min 3 seconds).
2. **Records** to a history sheet (appended) and a latest sheet (current list).
3. **Compares** with the previous run: price changes, stock changes, new and removed books. The latest sheet colors price increases red, decreases green, stock changes yellow.
4. **Notifies only on change**: count plus the top 5 to Slack. Quiet days send nothing.
5. **Notifies on failure**: fetch errors or zero parsed items (site layout changed) send an error, and the latest sheet is left unchanged.
6. **Trial**: the practice site never changes prices, so the menu item "shift two previous prices" lets you see a change notification.

## What it does not do

- **No access outside the practice site.** Any other host is rejected before fetching.
- **Not all 50 pages**, only what is needed (3 by default).
- **No body text or images**, only title, price and stock text.
- **Notifications are off by default (test mode).** Until "Slackに送る" is set to "はい", the message is only written to the notice log sheet.
- For real work, these requests are declined: sites whose terms forbid scraping, pages behind login, collecting personal data, or fetching at a rate that burdens the server.

## Respecting terms and server load

| Measure | Detail |
|---|---|
| Practice site confirmed | The home page says "This is a demo website for web scraping purposes" and "Prices and ratings here were randomly assigned" (checked December 2026) |
| robots.txt | None exists (404 Not Found, checked December 2026). In real projects, robots.txt and terms are checked first, and forbidden sites are not fetched |
| Interval | 3 seconds between pages (cannot be set lower) |
| Minimal pages | Once a day, 3 list pages; no detail pages |
| Prefer APIs/RSS | Official APIs, RSS or CSV exports are proposed first when available |
| One retry only | Only on 429/5xx/network errors, after a longer wait; otherwise stop and notify |

## How it works

```mermaid
flowchart LR
    T[Time-driven trigger<br>daily, 9am hour] --> G[Apps Script]
    S[Settings sheet] --> G
    G -->|3 pages, 3s apart| W[Books to Scrape<br>practice site]
    W --> G
    G --> H[History sheet]
    G --> L[Latest sheet<br>changes colored]
    G -->|only when changed| N{Send to Slack?}
    N -->|yes| K[Slack]
    N -->|no, test mode| O[Notice log sheet]
```

## Cost

Apps Script, Sheets and Slack Incoming Webhooks are free for this use.

## Safety

| Measure | Why |
|---|---|
| Webhook URL in script property `SLACK_WEBHOOK_URL` | Never in code, sheets or GitHub (anyone with the URL can post) |
| Notifications off by default | No unintended posts before setup is checked |
| Notice log stores text and result, never the URL | No secrets in sheets |
| On failure, the latest sheet is not rewritten | No half-updated state |
| Comparing the same snapshot twice yields zero changes | A double trigger run does not duplicate notices |
| Script lock while fetching | Manual and scheduled runs never overlap |
| Prices compared as integer pence | No floating-point false positives |

## Tests

[![test](https://github.com/hrn-dev-work/portfolio-web-watch-gas/actions/workflows/test.yml/badge.svg)](https://github.com/hrn-dev-work/portfolio-web-watch-gas/actions/workflows/test.yml) [![secret-audit](https://github.com/hrn-dev-work/portfolio-web-watch-gas/actions/workflows/secret-audit.yml/badge.svg)](https://github.com/hrn-dev-work/portfolio-web-watch-gas/actions/workflows/secret-audit.yml)

```bash
npm test
```

31 Node.js tests cover `src/Logic.gs` without network access, using an HTML fragment shaped like the list page (`sample/list-page-fragment.html`): settings limits, allowed host checks (including look-alike hosts), parsing (skipping unreadable prices, zero items, garbled `Â£`, HTML entities), diffing (no change, price up, stock change, added/removed, first run), message building (none on no change, exactly 5, 6 with "1 more", error), retry rules, and sheet row helpers.

## How to run

1. Create a Google Sheet and open "Extensions" → "Apps Script"
2. Turn on "Show appsscript.json manifest file in editor" in "Project Settings"
3. Paste `src/Logic.gs` and `src/Main.gs`, replace `appsscript.json`, save
4. Reload the sheet: "サイト巡回" → "① 準備" (approve permissions)
5. "② 今すぐ取得して比べる": the first run only records
6. "お試し：前回の価格を2件ずらす", then "②" again: two price drops are found and logged
7. "毎日9時に動かす" creates one daily trigger ("毎日の実行を止める" removes it)
8. Optional Slack: create an Incoming Webhook, store its URL as script property `SLACK_WEBHOOK_URL`, and set "Slackに送る" to "はい"

```bash
npm ci
npm test
npm run lint
npm run format:check
```

## Tech

Google Apps Script (V8: UrlFetchApp, SpreadsheetApp, time-driven triggers, PropertiesService, LockService) / Slack Incoming Webhook / clasp / Node.js 22 (tests) / Prettier 3, ESLint 10 / GitHub Actions

---

The target is a practice site and all data is fictional. Made by HRN (portfolio sample).
