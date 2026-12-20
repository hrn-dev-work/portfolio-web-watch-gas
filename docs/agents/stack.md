# Stack

| Layer | Choice |
|-------|--------|
| Runtime | Google Apps Script (V8), container-bound to a spreadsheet; custom menu and one daily time-driven trigger |
| Services | UrlFetchApp (practice site, Slack Incoming Webhook), SpreadsheetApp, PropertiesService (`SLACK_WEBHOOK_URL`), LockService, ScriptApp triggers |
| Deploy | clasp, `rootDir: src` (`.clasp.json` local only) |
| Tests | Node.js, `test/run.js` loads `src/Logic.gs` with `vm`; HTML fixture in `sample/`. No network |
| CI | GitHub Actions: `test.yml` (npm ci, lint, format:check, test), `secret-audit.yml` |

## Commands

```bash
npm test
npm run lint
npm run format:check
```
