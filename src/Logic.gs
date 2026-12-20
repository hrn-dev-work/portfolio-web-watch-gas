// 抽出・比較・通知文のロジック（純粋な関数だけ。ネットとシートには触らない）
// Node のテスト（test/run.js）からも同じファイルを読み込んで確かめる

// 練習用サイト以外にはアクセスしない
var ALLOWED_HOST = 'books.toscrape.com';
var MAX_PAGE_COUNT = 5;
var MIN_INTERVAL_SECONDS = 3;

var DEFAULT_SETTINGS = {
  listUrl: 'https://books.toscrape.com/catalogue/page-{page}.html',
  pageCount: 3,
  intervalSeconds: 3,
  isNotifyEnabled: false,
  maxListedChanges: 5,
};

// 「設定」シートの項目名 → 設定のキー
var SETTING_KEYS = {
  一覧ページのURL: 'listUrl',
  取得するページ数: 'pageCount',
  'アクセスの間隔（秒）': 'intervalSeconds',
  Slackに送る: 'isNotifyEnabled',
  通知に載せる件数: 'maxListedChanges',
};

function parseSettings(rows) {
  var settings = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  (rows || []).forEach(function (row) {
    var key = SETTING_KEYS[String(row[0] == null ? '' : row[0]).trim()];
    if (!key) return;
    var value = row[1];
    if (key === 'listUrl') {
      var url = String(value == null ? '' : value).trim();
      if (url) settings.listUrl = url;
    } else if (key === 'isNotifyEnabled') {
      settings.isNotifyEnabled =
        value === true || /^(はい|オン|on|true|yes)$/i.test(String(value).trim());
    } else {
      var number = Number(value);
      if (Number.isInteger(number) && number > 0) settings[key] = number;
    }
  });
  // サーバーに負担をかけないよう、ページ数は上限を、間隔は下限を守る
  settings.pageCount = Math.min(settings.pageCount, MAX_PAGE_COUNT);
  settings.intervalSeconds = Math.max(settings.intervalSeconds, MIN_INTERVAL_SECONDS);
  return settings;
}

// 取得するURLの一覧。練習用サイト以外のURLならエラーにする
function buildPageUrls(settings) {
  var host = (String(settings.listUrl).match(/^https:\/\/([^/]+)\//) || [])[1];
  if (host !== ALLOWED_HOST) {
    throw new Error(
      '取得できるのは練習用サイト（' + ALLOWED_HOST + '）だけです：' + settings.listUrl,
    );
  }
  if (settings.listUrl.indexOf('{page}') === -1) {
    throw new Error('一覧ページのURLに {page} がありません');
  }
  var urls = [];
  for (var page = 1; page <= settings.pageCount; page++) {
    urls.push(settings.listUrl.replace('{page}', String(page)));
  }
  return urls;
}

// 一覧ページのHTML → [{ id, title, priceText, pricePence, availability }]
// 記録するのはタイトル・価格・在庫だけ（本文や画像は取らない）
function parseBookList(html) {
  var chunks = String(html).split('<article class="product_pod">').slice(1);
  return chunks
    .map(function (chunk) {
      var link = chunk.match(/<h3>\s*<a href="([^"]+)" title="([^"]*)"/);
      var price = chunk.match(/<p class="price_color">([^<]*)<\/p>/);
      var stock = chunk.match(/<p class="[^"]*availability">([\s\S]*?)<\/p>/);
      if (!link || !price) return null;
      var pricePence = parsePricePence(price[1]);
      if (pricePence === null) return null;
      return {
        id: buildBookId(link[1]),
        title: decodeHtml(link[2]),
        priceText: formatPrice(pricePence),
        pricePence: pricePence,
        availability: stock ? stripTags(stock[1]) : '',
      };
    })
    .filter(function (item) {
      return item !== null;
    });
}

// 「a-light-in-the-attic_1000/index.html」→「a-light-in-the-attic_1000」
function buildBookId(href) {
  var parts = String(href)
    .replace(/\/index\.html$/, '')
    .split('/');
  return parts[parts.length - 1];
}

// 「£51.77」→ 5177（ペンス）。文字化けした「Â£51.77」も読む。読めなければ null
function parsePricePence(text) {
  var match = String(text).match(/(\d+)\.(\d{2})/);
  if (!match) return null;
  return Number(match[1]) * 100 + Number(match[2]);
}

function formatPrice(pence) {
  var pounds = Math.floor(pence / 100);
  var rest = pence % 100;
  return '£' + pounds + '.' + (rest < 10 ? '0' : '') + rest;
}

function decodeHtml(text) {
  return String(text)
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, function (all, code) {
      return String.fromCharCode(Number(code));
    })
    .replace(/&amp;/g, '&');
}

function stripTags(html) {
  return decodeHtml(String(html).replace(/<[^>]*>/g, ''))
    .replace(/\s+/g, ' ')
    .trim();
}

// 1ページの件数が0のときは、サイトの作りが変わったとみなす
function checkPageItems(items, url) {
  if (items.length === 0) {
    return '1件も読めませんでした（サイトの作りが変わった可能性があります）：' + url;
  }
  return null;
}

// 前回と今回を比べる。同じものを2回比べても、変化は0件
function diffSnapshots(prev, curr) {
  var prevById = {};
  (prev || []).forEach(function (item) {
    prevById[item.id] = item;
  });
  var currIds = {};
  var result = { priceChanged: [], stockChanged: [], added: [], removed: [] };
  (curr || []).forEach(function (item) {
    currIds[item.id] = true;
    var before = prevById[item.id];
    if (!before) {
      result.added.push(item);
      return;
    }
    if (before.pricePence !== item.pricePence) {
      result.priceChanged.push({
        id: item.id,
        title: item.title,
        beforeText: before.priceText,
        afterText: item.priceText,
        differencePence: item.pricePence - before.pricePence,
      });
    }
    if (before.availability !== item.availability) {
      result.stockChanged.push({
        id: item.id,
        title: item.title,
        beforeText: before.availability,
        afterText: item.availability,
      });
    }
  });
  (prev || []).forEach(function (item) {
    if (!currIds[item.id]) result.removed.push(item);
  });
  return result;
}

function countChanges(diff) {
  return (
    diff.priceChanged.length + diff.stockChanged.length + diff.added.length + diff.removed.length
  );
}

// 変化があったときの通知文。変化が無ければ null（通知しない）
function buildChangeMessage(diff, checkedAtText, maxListed) {
  var total = countChanges(diff);
  if (total === 0) return null;
  var lines = ['【価格・在庫の変化】' + checkedAtText + '（練習用サイト）'];
  lines.push(
    '価格 ' +
      diff.priceChanged.length +
      '件／在庫 ' +
      diff.stockChanged.length +
      '件／' +
      '新しく載った ' +
      diff.added.length +
      '件／消えた ' +
      diff.removed.length +
      '件',
  );
  var details = []
    .concat(
      diff.priceChanged.map(function (c) {
        var sign = c.differencePence > 0 ? '↑' : '↓';
        return '・' + c.title + '：' + c.beforeText + ' → ' + c.afterText + ' ' + sign;
      }),
    )
    .concat(
      diff.stockChanged.map(function (c) {
        return '・' + c.title + '：' + c.beforeText + ' → ' + c.afterText;
      }),
    )
    .concat(
      diff.added.map(function (c) {
        return '・（新）' + c.title + '：' + c.priceText;
      }),
    )
    .concat(
      diff.removed.map(function (c) {
        return '・（消）' + c.title;
      }),
    );
  lines = lines.concat(details.slice(0, maxListed));
  if (details.length > maxListed)
    lines.push('ほか ' + (details.length - maxListed) + '件はシート「最新」を見てください');
  return lines.join('\n');
}

function buildErrorMessage(reason, checkedAtText) {
  return '【取得エラー】' + checkedAtText + '\n' + reason + '\n「最新」シートは前回のままです。';
}

// 失敗をどう扱うか：429と5xx、通信エラーは1回だけ待ってやり直す
function shouldRetry(statusCode) {
  return statusCode === 0 || statusCode === 429 || (statusCode >= 500 && statusCode < 600);
}

// 「最新」シートの行（見出しなし）→ 前回のスナップショット
function parseLatestRows(rows) {
  return (rows || [])
    .filter(function (row) {
      return String(row[0]).trim() !== '';
    })
    .map(function (row) {
      var pricePence = parsePricePence(row[2]);
      return {
        id: String(row[0]).trim(),
        title: String(row[1]),
        priceText: pricePence === null ? '' : formatPrice(pricePence),
        pricePence: pricePence,
        availability: String(row[3]).trim(),
      };
    });
}

// 「最新」シートの行：ID・タイトル・価格・在庫・前回の価格・変化
function buildLatestRows(curr, diff) {
  var priceById = {};
  diff.priceChanged.forEach(function (c) {
    priceById[c.id] = c;
  });
  var stockById = {};
  diff.stockChanged.forEach(function (c) {
    stockById[c.id] = c;
  });
  var addedById = {};
  diff.added.forEach(function (c) {
    addedById[c.id] = true;
  });
  return curr.map(function (item) {
    var notes = [];
    var price = priceById[item.id];
    if (price) notes.push(price.differencePence > 0 ? '値上がり' : '値下がり');
    if (stockById[item.id]) notes.push('在庫が変化');
    if (addedById[item.id]) notes.push('新しく載った');
    return [
      item.id,
      item.title,
      item.priceText,
      item.availability,
      price ? price.beforeText : '',
      notes.join('・'),
    ];
  });
}

function buildHistoryRows(curr, checkedAtText) {
  return curr.map(function (item) {
    return [checkedAtText, item.id, item.title, item.priceText, item.availability];
  });
}

// お試し用：前回の記録の価格を少しずらす（次の取得で「変化あり」になる）
function shiftPricesForTrial(rows, count, shiftPence) {
  return rows.map(function (row, index) {
    if (index >= count) return row.slice();
    var pence = parsePricePence(row[2]);
    if (pence === null) return row.slice();
    var copy = row.slice();
    copy[2] = formatPrice(Math.max(pence + shiftPence, 0));
    return copy;
  });
}
