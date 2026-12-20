// 外側の処理：練習用サイトを取得し、シートに書き、Slackに知らせる
// 抽出・比較・通知文の中身は Logic.gs（テストあり）
/* global buildChangeMessage, buildErrorMessage, buildHistoryRows, buildLatestRows, buildPageUrls,
   checkPageItems, countChanges, diffSnapshots, parseBookList, parseLatestRows, parseSettings,
   shiftPricesForTrial, shouldRetry */

var SHEET = {
  settings: '設定',
  latest: '最新',
  history: '履歴',
  notices: '通知ログ',
  runs: '実行ログ',
};
var WEBHOOK_PROPERTY = 'SLACK_WEBHOOK_URL';
var TRIGGER_HOUR = 9;
var HEADER_COLOR = '#e8eaed';
var UP_COLOR = '#f4c7c3';
var DOWN_COLOR = '#c6e7d0';
var STOCK_COLOR = '#fde293';
var COLUMN_WIDTHS = {
  設定: [170, 420, 380],
  最新: [260, 300, 80, 110, 90, 140],
  履歴: [140, 260, 300, 80, 110],
  通知ログ: [140, 70, 170, 620],
  実行ログ: [140, 70, 70, 70, 80, 300],
};

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('サイト巡回')
    .addItem('① 準備（シートを作る）', 'setupSheets')
    .addItem('② 今すぐ取得して比べる', 'checkNow')
    .addSeparator()
    .addItem('毎日9時に動かす', 'setupDailyTrigger')
    .addItem('毎日の実行を止める', 'stopDailyTrigger')
    .addSeparator()
    .addItem('お試し：前回の価格を2件ずらす', 'shiftPricesForTrialRun')
    .addToUi();
}

function setupSheets() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var settingsSheet = getOrCreateSheet_(ss, SHEET.settings);
  if (settingsSheet.getLastRow() <= 1) {
    writeTable_(settingsSheet, [
      ['項目', '値', '説明'],
      [
        '一覧ページのURL',
        'https://books.toscrape.com/catalogue/page-{page}.html',
        '練習用サイトだけ。{page} がページ番号に変わります',
      ],
      ['取得するページ数', 3, '1ページ20冊。上限5ページ（全50ページは取りません）'],
      ['アクセスの間隔（秒）', 3, '下限3秒。サーバーに負担をかけないため'],
      ['Slackに送る', 'いいえ', '「はい」で送ります。「いいえ」のあいだは「通知ログ」に残すだけ'],
      ['通知に載せる件数', 5, '変化がこれより多いときは「ほか◯件」とまとめます'],
    ]);
  }
  writeHeaderIfEmpty_(getOrCreateSheet_(ss, SHEET.latest), [
    'ID',
    'タイトル',
    '価格',
    '在庫',
    '前回の価格',
    '変化',
  ]);
  writeHeaderIfEmpty_(getOrCreateSheet_(ss, SHEET.history), [
    '取得日時',
    'ID',
    'タイトル',
    '価格',
    '在庫',
  ]);
  writeHeaderIfEmpty_(getOrCreateSheet_(ss, SHEET.notices), ['日時', '種類', '状態', '内容']);
  writeHeaderIfEmpty_(getOrCreateSheet_(ss, SHEET.runs), [
    '日時',
    '取得ページ',
    '件数',
    '変化',
    'かかった秒数',
    '結果',
  ]);
  SpreadsheetApp.getUi().alert('準備ができました。「② 今すぐ取得して比べる」を押してください。');
}

// メニューから：結果を画面にも出す
function checkNow() {
  var summary = runCheck_();
  SpreadsheetApp.getUi().alert(summary);
}

// トリガーから：毎日1回
function dailyCheck() {
  runCheck_();
}

function runCheck_() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return 'ほかの取得が動いているため、今回はやめました。';
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var startedMs = Date.now();
  var checkedAtText = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd HH:mm');
  var settings = parseSettings(readRows_(ss, SHEET.settings));
  try {
    var urls = buildPageUrls(settings);
    var curr = [];
    urls.forEach(function (url, index) {
      if (index > 0) Utilities.sleep(settings.intervalSeconds * 1000);
      var items = parseBookList(fetchHtml_(url, settings.intervalSeconds));
      var problem = checkPageItems(items, url);
      if (problem) throw new Error(problem);
      curr = curr.concat(items);
    });

    var prev = parseLatestRows(readRows_(ss, SHEET.latest));
    var isFirstRun = prev.length === 0;
    var diff = diffSnapshots(prev, curr);
    var changeCount = isFirstRun ? 0 : countChanges(diff);

    appendRows_(ss.getSheetByName(SHEET.history), buildHistoryRows(curr, checkedAtText));
    writeLatest_(ss, curr, diff, isFirstRun);

    var resultText = isFirstRun
      ? '初回の記録（比べる相手がないので通知しません）'
      : changeCount === 0
        ? '変化なし（通知しません）'
        : '変化あり';
    if (!isFirstRun && changeCount > 0) {
      notify_(
        ss,
        settings,
        '変化',
        buildChangeMessage(diff, checkedAtText, settings.maxListedChanges),
      );
    }
    var seconds = Math.round((Date.now() - startedMs) / 100) / 10;
    appendRows_(ss.getSheetByName(SHEET.runs), [
      [checkedAtText, urls.length, curr.length, changeCount, seconds, resultText],
    ]);
    return (
      '取得しました（' +
      urls.length +
      'ページ・' +
      curr.length +
      '冊・' +
      seconds +
      '秒）\n' +
      resultText +
      (changeCount > 0 ? '：' + changeCount + '件' : '')
    );
  } catch (err) {
    // 途中で失敗したら「最新」は書き換えず、エラーを知らせる
    var reason = err && err.message ? err.message : String(err);
    notify_(ss, settings, 'エラー', buildErrorMessage(reason, checkedAtText));
    appendRows_(ss.getSheetByName(SHEET.runs), [
      [
        checkedAtText,
        '',
        '',
        '',
        Math.round((Date.now() - startedMs) / 100) / 10,
        'エラー：' + reason,
      ],
    ]);
    return '取得できませんでした：' + reason;
  } finally {
    lock.releaseLock();
  }
}

// 429・5xx・通信エラーのときだけ、間隔をあけて1回やり直す
function fetchHtml_(url, intervalSeconds) {
  for (var attempt = 1; attempt <= 2; attempt++) {
    var response = null;
    var statusCode;
    try {
      response = UrlFetchApp.fetch(url, { muteHttpExceptions: true, followRedirects: true });
      statusCode = response.getResponseCode();
    } catch {
      statusCode = 0; // 通信エラー
    }
    if (statusCode === 200) return response.getContentText('UTF-8');
    if (attempt === 1 && shouldRetry(statusCode)) {
      Utilities.sleep(intervalSeconds * 2000);
      continue;
    }
    throw new Error('HTTP ' + statusCode + '：' + url);
  }
  throw new Error('取得できませんでした：' + url);
}

function writeLatest_(ss, curr, diff, isFirstRun) {
  var sheet = ss.getSheetByName(SHEET.latest);
  var rows = buildLatestRows(
    curr,
    isFirstRun ? { priceChanged: [], stockChanged: [], added: [], removed: [] } : diff,
  );
  var lastRow = sheet.getLastRow();
  if (lastRow > 1)
    sheet
      .getRange(2, 1, lastRow - 1, 6)
      .clearContent()
      .setBackground(null);
  if (rows.length === 0) return;
  sheet.getRange(2, 1, rows.length, 6).setNumberFormat('@').setValues(rows);
  // 変化した行を色付け（値上がり＝赤、値下がり＝緑、在庫・新規＝黄）
  var backgrounds = rows.map(function (row) {
    var color =
      row[5].indexOf('値上がり') !== -1
        ? UP_COLOR
        : row[5].indexOf('値下がり') !== -1
          ? DOWN_COLOR
          : row[5]
            ? STOCK_COLOR
            : null;
    return [color, color, color, color, color, color];
  });
  sheet.getRange(2, 1, rows.length, 6).setBackgrounds(backgrounds);
}

// 「Slackに送る」が「はい」でURLがあるときだけ送る。それ以外は通知ログに残すだけ（テストモード）
function notify_(ss, settings, kind, text) {
  var webhookUrl = PropertiesService.getScriptProperties().getProperty(WEBHOOK_PROPERTY);
  var status;
  if (!settings.isNotifyEnabled) {
    status = 'テストモード（送っていません）';
  } else if (!webhookUrl) {
    status = '送れません（' + WEBHOOK_PROPERTY + ' がありません）';
  } else {
    var code;
    try {
      code = UrlFetchApp.fetch(webhookUrl, {
        method: 'post',
        contentType: 'application/json',
        payload: JSON.stringify({ text: text }),
        muteHttpExceptions: true,
      }).getResponseCode();
    } catch {
      code = 0;
    }
    // URLはログに書かない
    status = code === 200 ? 'Slackに送信済み' : 'Slackへの送信に失敗（HTTP ' + code + '）';
  }
  appendRows_(ss.getSheetByName(SHEET.notices), [
    [Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd HH:mm'), kind, status, text],
  ]);
}

function setupDailyTrigger() {
  stopDailyTrigger();
  ScriptApp.newTrigger('dailyCheck')
    .timeBased()
    .everyDays(1)
    .atHour(TRIGGER_HOUR)
    .inTimezone('Asia/Tokyo')
    .create();
  SpreadsheetApp.getUi().alert('毎日' + TRIGGER_HOUR + '時台に1回、取得して比べます。');
}

function stopDailyTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === 'dailyCheck') ScriptApp.deleteTrigger(trigger);
  });
}

// お試し：「最新」の先頭2件の価格を £1.00 上げておく → 次の取得で「値下がり」として見つかる
function shiftPricesForTrialRun() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName(SHEET.latest);
  var rows = readRows_(ss, SHEET.latest);
  if (rows.length === 0) {
    SpreadsheetApp.getUi().alert('先に「② 今すぐ取得して比べる」を1回押してください。');
    return;
  }
  sheet.getRange(2, 1, rows.length, rows[0].length).setValues(shiftPricesForTrial(rows, 2, 100));
  SpreadsheetApp.getUi().alert(
    '「最新」の先頭2件の価格を £1.00 上げました。「② 今すぐ取得して比べる」を押すと、値下がりとして見つかります。',
  );
}

function readRows_(ss, name) {
  var sheet = ss.getSheetByName(name);
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getDisplayValues();
}

function appendRows_(sheet, rows) {
  if (rows.length === 0) return;
  sheet
    .getRange(sheet.getLastRow() + 1, 1, rows.length, rows[0].length)
    .setNumberFormat('@')
    .setValues(rows);
}

function writeTable_(sheet, rows) {
  sheet.clear();
  sheet.getRange(1, 1, rows.length, rows[0].length).setValues(rows);
  styleHeader_(sheet, rows[0].length);
}

function writeHeaderIfEmpty_(sheet, header) {
  if (sheet.getLastRow() > 0) return;
  sheet.getRange(1, 1, 1, header.length).setValues([header]);
  styleHeader_(sheet, header.length);
}

function styleHeader_(sheet, columnCount) {
  sheet.getRange(1, 1, 1, columnCount).setFontWeight('bold').setBackground(HEADER_COLOR);
  sheet.setFrozenRows(1);
  (COLUMN_WIDTHS[sheet.getName()] || []).forEach(function (width, index) {
    sheet.setColumnWidth(index + 1, width);
  });
}

function getOrCreateSheet_(ss, name) {
  return ss.getSheetByName(name) || ss.insertSheet(name);
}
