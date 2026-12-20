// GASのコード（src/Logic.gs）をそのまま読み込み、ネットとシートに触らない関数をテストする。
// 実行：npm test
// サイトにはアクセスしない。一覧ページは sample/list-page-fragment.html（形をまねた断片）を使う。
// 期待値は手で書いた値をそのまま書く（本体と同じ計算で作らない）。
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const g = { console };
vm.createContext(g);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'src', 'Logic.gs'), 'utf8'), g);
// vm の中で作られた配列は別の世界の Array なので、比べるときは JSON で作り直す
const plain = (x) => JSON.parse(JSON.stringify(x));
const fragment = fs.readFileSync(path.join(ROOT, 'sample', 'list-page-fragment.html'), 'utf8');

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  ok  ' + name);
  } catch (e) {
    console.error('  NG  ' + name + '\n' + e.stack);
    process.exitCode = 1;
  }
}

function book(id, pricePence, availability) {
  return {
    id,
    title: id + 'の本',
    priceText: g.formatPrice(pricePence),
    pricePence,
    availability: availability || 'In stock',
  };
}

console.log('設定');

test('設定シートが空のとき、3ページ・3秒間隔・Slackに送らない（テストモード）になる', () => {
  const result = g.parseSettings([]);

  assert.deepStrictEqual(plain(result), {
    listUrl: 'https://books.toscrape.com/catalogue/page-{page}.html',
    pageCount: 3,
    intervalSeconds: 3,
    isNotifyEnabled: false,
    maxListedChanges: 5,
  });
});

test('ページ数を50にしたとき、上限の5ページになる', () => {
  const result = g.parseSettings([['取得するページ数', 50]]);

  assert.strictEqual(result.pageCount, 5);
});

test('間隔を1秒にしたとき、下限の3秒になる', () => {
  const result = g.parseSettings([['アクセスの間隔（秒）', 1]]);

  assert.strictEqual(result.intervalSeconds, 3);
});

test('「Slackに送る」が「はい」のとき、送る設定になる', () => {
  const result = g.parseSettings([['Slackに送る', 'はい']]);

  assert.strictEqual(result.isNotifyEnabled, true);
});

test('「Slackに送る」が空のとき、送らない設定のままになる', () => {
  const result = g.parseSettings([['Slackに送る', '']]);

  assert.strictEqual(result.isNotifyEnabled, false);
});

console.log('取得するURL');

test('3ページのとき、page-1〜page-3 のURLになる', () => {
  const result = g.buildPageUrls(g.parseSettings([]));

  assert.deepStrictEqual(plain(result), [
    'https://books.toscrape.com/catalogue/page-1.html',
    'https://books.toscrape.com/catalogue/page-2.html',
    'https://books.toscrape.com/catalogue/page-3.html',
  ]);
});

test('練習用サイト以外のURLのとき、エラーになる', () => {
  const settings = g.parseSettings([
    ['一覧ページのURL', 'https://shop.example.com/list?page={page}'],
  ]);

  assert.throws(() => g.buildPageUrls(settings), /練習用サイト（books\.toscrape\.com）だけ/);
});

test('ホスト名に練習用サイトの名前を含むだけの別のサイトのとき、エラーになる', () => {
  const settings = g.parseSettings([
    ['一覧ページのURL', 'https://books.toscrape.com.example.com/p-{page}.html'],
  ]);

  assert.throws(() => g.buildPageUrls(settings), /練習用サイト/);
});

test('URLに {page} が無いとき、エラーになる', () => {
  const settings = g.parseSettings([['一覧ページのURL', 'https://books.toscrape.com/index.html']]);

  assert.throws(() => g.buildPageUrls(settings), /\{page\} がありません/);
});

console.log('抽出');

test('一覧ページの断片のとき、価格が読める3冊だけ取り出す', () => {
  const result = g.parseBookList(fragment);

  assert.deepStrictEqual(plain(result), [
    {
      id: 'a-light-in-the-attic_1000',
      title: 'A Light in the Attic',
      priceText: '£51.77',
      pricePence: 5177,
      availability: 'In stock',
    },
    {
      id: 'tipping-the-velvet_999',
      title: 'Tipping the Velvet',
      priceText: '£53.74',
      pricePence: 5374,
      availability: 'In stock',
    },
    {
      id: 'its-only-the-himalayas_981',
      title: "It's Only the Himalayas",
      priceText: '£45.17',
      pricePence: 4517,
      availability: 'Out of stock',
    },
  ]);
});

test('本が1冊も無いHTMLのとき、空の配列になる', () => {
  const result = g.parseBookList('<html><body>メンテナンス中</body></html>');

  assert.deepStrictEqual(plain(result), []);
});

test('0件のとき、サイトの作りが変わった可能性のエラー文になる', () => {
  const result = g.checkPageItems([], 'https://books.toscrape.com/catalogue/page-1.html');

  assert.match(result, /1件も読めませんでした/);
});

test('1件以上あるとき、エラーにならない', () => {
  assert.strictEqual(g.checkPageItems([book('a', 100)], 'url'), null);
});

test('文字化けした「Â£53.74」のとき、5374ペンスと読む', () => {
  assert.strictEqual(g.parsePricePence('Â£53.74'), 5374);
});

test('「£0.05」のとき、表示は £0.05 になる', () => {
  assert.strictEqual(g.formatPrice(5), '£0.05');
});

test("「&amp;」と「&#39;」のとき、& と ' に戻す", () => {
  assert.strictEqual(g.decodeHtml('Tom &amp; Jerry&#39;s'), "Tom & Jerry's");
});

console.log('比較');

test('前回と同じとき、変化は0件になる', () => {
  const snapshot = [book('a', 1000), book('b', 2000)];

  const result = g.diffSnapshots(snapshot, snapshot);

  assert.strictEqual(g.countChanges(result), 0);
});

test('価格が上がったとき、前と後の価格と差が記録される', () => {
  const result = g.diffSnapshots([book('a', 1000)], [book('a', 1250)]);

  assert.deepStrictEqual(plain(result.priceChanged), [
    { id: 'a', title: 'aの本', beforeText: '£10.00', afterText: '£12.50', differencePence: 250 },
  ]);
});

test('在庫が「In stock」から「Out of stock」になったとき、在庫の変化になる', () => {
  const result = g.diffSnapshots([book('a', 1000)], [book('a', 1000, 'Out of stock')]);

  assert.deepStrictEqual(
    plain(result.stockChanged).map((c) => c.afterText),
    ['Out of stock'],
  );
});

test('新しく載った本と消えた本があるとき、それぞれに分かれる', () => {
  const result = g.diffSnapshots(
    [book('a', 1000), book('b', 2000)],
    [book('a', 1000), book('c', 3000)],
  );

  assert.deepStrictEqual(
    [plain(result.added).map((x) => x.id), plain(result.removed).map((x) => x.id)],
    [['c'], ['b']],
  );
});

test('前回の記録が無い（初回）とき、全部が「新しく載った」になる', () => {
  const result = g.diffSnapshots([], [book('a', 1000), book('b', 2000)]);

  assert.strictEqual(result.added.length, 2);
});

console.log('通知文');

test('変化が無いとき、通知文は null（通知しない）', () => {
  const diff = g.diffSnapshots([book('a', 1000)], [book('a', 1000)]);

  assert.strictEqual(g.buildChangeMessage(diff, '2026-12-20 09:00', 5), null);
});

test('価格が1件変わったとき、件数と前後の価格が載る', () => {
  const diff = g.diffSnapshots([book('a', 1000)], [book('a', 900)]);

  const result = g.buildChangeMessage(diff, '2026-12-20 09:00', 5);

  assert.strictEqual(
    result,
    '【価格・在庫の変化】2026-12-20 09:00（練習用サイト）\n' +
      '価格 1件／在庫 0件／新しく載った 0件／消えた 0件\n' +
      '・aの本：£10.00 → £9.00 ↓',
  );
});

test('変化がちょうど5件のとき、5件とも載り「ほか」は出ない', () => {
  const prev = ['a', 'b', 'c', 'd', 'e'].map((id) => book(id, 1000));
  const curr = ['a', 'b', 'c', 'd', 'e'].map((id) => book(id, 1100));

  const result = g.buildChangeMessage(g.diffSnapshots(prev, curr), '2026-12-20 09:00', 5);

  assert.deepStrictEqual([result.split('\n').length, /ほか/.test(result)], [7, false]);
});

test('変化が6件のとき、上位5件と「ほか 1件」になる', () => {
  const prev = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => book(id, 1000));
  const curr = ['a', 'b', 'c', 'd', 'e', 'f'].map((id) => book(id, 1100));

  const result = g.buildChangeMessage(g.diffSnapshots(prev, curr), '2026-12-20 09:00', 5);

  assert.strictEqual(result.split('\n').pop(), 'ほか 1件はシート「最新」を見てください');
});

test('取得に失敗したとき、エラー通知の文に「前回のまま」と書かれる', () => {
  const result = g.buildErrorMessage('HTTP 503', '2026-12-20 09:00');

  assert.strictEqual(
    result,
    '【取得エラー】2026-12-20 09:00\nHTTP 503\n「最新」シートは前回のままです。',
  );
});

console.log('やり直し');

test('503・429・通信エラー（0）のとき、やり直す', () => {
  assert.deepStrictEqual(
    [g.shouldRetry(503), g.shouldRetry(429), g.shouldRetry(0)],
    [true, true, true],
  );
});

test('404のとき、やり直さない', () => {
  assert.strictEqual(g.shouldRetry(404), false);
});

console.log('シートの行');

test('「最新」シートの行のとき、前回のスナップショットとして読める', () => {
  const result = g.parseLatestRows([
    ['a', 'aの本', '£10.00', 'In stock', '', ''],
    ['', '', '', '', '', ''],
  ]);

  assert.deepStrictEqual(plain(result), [
    { id: 'a', title: 'aの本', priceText: '£10.00', pricePence: 1000, availability: 'In stock' },
  ]);
});

test('値下がりした本のとき、「最新」の行に前回の価格と「値下がり」が入る', () => {
  const curr = [book('a', 900)];
  const diff = g.diffSnapshots([book('a', 1000)], curr);

  const result = g.buildLatestRows(curr, diff);

  assert.deepStrictEqual(plain(result), [
    ['a', 'aの本', '£9.00', 'In stock', '£10.00', '値下がり'],
  ]);
});

test('お試しで2件ずらすとき、先頭2件だけ価格が £1.00 上がる', () => {
  const rows = [
    ['a', 'aの本', '£10.00', 'In stock', '', ''],
    ['b', 'bの本', '£20.00', 'In stock', '', ''],
    ['c', 'cの本', '£30.00', 'In stock', '', ''],
  ];

  const result = g.shiftPricesForTrial(rows, 2, 100);

  assert.deepStrictEqual(
    plain(result).map((r) => r[2]),
    ['£11.00', '£21.00', '£30.00'],
  );
});

console.log(`\n${passed} 件 ok`);
