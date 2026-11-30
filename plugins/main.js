// Netflix Adapter — Netflix の作品ページから作品の情報を取り、web-bookmark のブックマークに書く（T193）
//
// 取り方: 作品ページ（netflix.com/<地域>/title/<数字>）の HTML を読み、
//   1. <script type="application/ld+json"> の Movie / TVSeries（作品名・あらすじ・区分・ジャンル・出演など）
//   2. 無ければ og:title / og:description
// の順で拾う。ページの形は Netflix の都合で変わるので、どの項目も「取れたら書く」にしてある。
// ※ JSON-LD の項目名（name / genre / actors / director / creator / dateCreated / contentRating /
//   numberOfSeasons）は schema.org の決まりから推測したもので、実際のページでは未確認

var NETFLIX_ICON = '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">'
  + '<rect width="24" height="24" rx="4" fill="#000"/>'
  + '<path d="M8 4h3l2 8V4h3v16h-3l-2-8v8H8z" fill="#E50914"/>'
  + '</svg>';

// バッジの名前。site: の値もこれと同じ文字列にする（検索の候補はバッジの名前から作るため。T188）
var SITE_NAME = 'Netflix';
var EXT_ID = 'netflix.adapter';
var LOG = '[netflix.adapter] ';

// ブックマークの名前（ページの og:title）から外すサイトの飾り。本体が最初に当たったものの括弧の中を名前にする。
// 「<作品名>を観る | Netflix」「Watch <作品名> | Netflix Official Site」の形（ほかの言語の形は未確認。当たらなければそのまま）
var TITLE_PATTERNS = [
  '^(.+?)\\s*を観る\\s*[|｜]\\s*Netflix.*$',
  '^Watch\\s+(.+?)\\s*[|｜]\\s*Netflix.*$',
  '^(.+?)\\s*[|｜]\\s*Netflix.*$',
];

app.hooks.register('app-started', function () {
  app.webBookmark.registerSite({ pattern: 'netflix.com', name: SITE_NAME, svgIcon: NETFLIX_ICON, titlePatterns: TITLE_PATTERNS });
});

// netflix.com/title/80057281・netflix.com/jp/title/80057281・netflix.com/jp-en/title/80057281
// と、一覧の画面で作品を開いたときの netflix.com/browse?jbv=80057281（ログインしていなければ title/<数字> へ転送される）
// （watch/<数字> は再生画面でログインが要るので対象にしない）
var TITLE_URL = /netflix\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?title\/(\d+)/i;
var BROWSE_URL = /netflix\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?browse\/?\?(?:[^#]*&)?jbv=(\d+)/i;

function titleId(url) {
  var m = TITLE_URL.exec(url || '') || BROWSE_URL.exec(url || '');
  return m ? m[1] : null;
}

// 情報は入れた URL ではなく作品ページから読む（登録する URL は入れたまま）。
// 作品ページの URL はそのまま使う（地域の付いた URL の地域を残す。作品名・配信の有無が地域で変わるため）
function detailUrl(url) {
  if (TITLE_URL.test(url || '')) return url;
  return 'https://www.netflix.com/title/' + titleId(url);
}

// ── ページを読む ─────────────────────────────────────────────

// app.http.get は User-Agent が WhiteCanvas/0.1 固定で言語も選べないので、app.net.fetch でブラウザと同じ
// 見出しを付ける。言語はアプリの表示言語に合わせる（作品名・あらすじの言語が変わる。地域は URL の地域のまま）
function fetchPage(url) {
  var lang = 'ja';
  try { lang = app.i18n.locale() || 'ja'; } catch (_) {}
  var res = app.net.fetch(url, {
    method: 'GET',
    timeoutMs: 15000,
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml',
      'Accept-Language': lang === 'ja' ? 'ja,en;q=0.8' : 'en,ja;q=0.5',
    },
  });
  if (!res.ok) {
    console.error(LOG + 'page fetch failed: status ' + res.status + ' ' + url);
    return { failed: true, status: res.status };
  }
  return { html: res.body || '' };
}

function decodeEntities(s) {
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, function (_, h) { return String.fromCharCode(parseInt(h, 16)); })
    .replace(/&#(\d+);/g, function (_, d) { return String.fromCharCode(parseInt(d, 10)); })
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

// 見えない文字（U+FEFF・ゼロ幅の文字・向きの制御文字）を外して、空白をまとめる
function cleanText(s) {
  if (s === null || s === undefined) return '';
  return String(s)
    .replace(/[﻿​-‏⁠‪-‮⁦-⁩]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// 概要のように段落を持つ文は改行を残す（行ごとに cleanText を通し、空行は 1 つまで）。
// 右パネルは改行どおりに出すので、潰すと元のページより読みにくくなる
function cleanLines(s) {
  if (s === null || s === undefined) return '';
  return String(s).split(/\r\n?|\n/).map(cleanText).join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// og:title は「<作品名>を観る | Netflix（公式サイト）」「Watch <作品名> | Netflix Official Site」の形
// （Issue #44 の記録。ほかの言語の形は未確認）。作品名だけにする。形が合わなければそのまま返す
function cleanOgTitle(s) {
  var t = cleanText(s);
  t = t.replace(/\s*[|｜]\s*Netflix.*$/i, '');
  var m = /^(.*?)\s*を観る$/.exec(t);
  if (m) return m[1];
  m = /^Watch\s+(.+)$/i.exec(t);
  if (m) return m[1];
  return t;
}

function metaContent(html, prop) {
  // まず <meta …> を 1 つずつ切り出し、その中で property / name と content を見る。
  // content は開いた引用符と同じ引用符で閉じる（英語のあらすじの ' で値が切れないように）。
  // タグの外へは探しに行かないので、大きなページでも 1 回なめるだけで済む
  var tagRe = /<meta\s[^>]*>/gi;
  var keyRe = new RegExp('\\s(?:property|name)=(?:"' + prop + '"|\'' + prop + '\')', 'i');
  var t;
  while ((t = tagRe.exec(html)) !== null) {
    if (!keyRe.test(t[0])) continue;
    var c = /\scontent=(?:"([^"]*)"|'([^']*)')/i.exec(t[0]);
    if (c) return decodeEntities(c[1] !== undefined ? c[1] : c[2]);
  }
  return null;
}

// JSON-LD のうち作品（Movie / TVSeries など）のものを返す。@graph や配列の中も見る
function findWorkLd(html) {
  var re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  var m;
  while ((m = re.exec(html)) !== null) {
    var data;
    try { data = JSON.parse(m[1]); } catch (_) { continue; }
    var list = Array.isArray(data) ? data : (data && data['@graph'] ? data['@graph'] : [data]);
    for (var i = 0; i < list.length; i++) {
      var t = list[i] && list[i]['@type'];
      if (Array.isArray(t)) t = t[0];
      if (/^(Movie|TVSeries|TVSeason|CreativeWork)$/.test(String(t || ''))) return list[i];
    }
  }
  return null;
}

// "Person" の配列・1 つ・文字列のどれでも名前の一覧にする
function names(v) {
  if (!v) return [];
  if (!Array.isArray(v)) v = [v];
  var out = [];
  for (var i = 0; i < v.length; i++) {
    var n = typeof v[i] === 'string' ? v[i] : (v[i] && v[i].name);
    n = cleanText(n);
    if (n && out.indexOf(n) < 0) out.push(n);
  }
  return out;
}

function joinList(v) {
  if (Array.isArray(v)) return v.map(cleanText).filter(Boolean).join(', ');
  return cleanText(v);
}

// ページから作品の情報を集める。取れなかった項目は入れない
function parseWork(html) {
  var info = {};
  var ld = findWorkLd(html);
  if (ld) {
    if (ld.name) info.title = cleanText(decodeEntities(ld.name));
    if (ld.description) info.description = cleanLines(decodeEntities(ld.description));
    var date = ld.dateCreated || ld.datePublished || ld.startDate;
    var y = /(\d{4})/.exec(String(date || ''));
    if (y) info.year = y[1];
    if (ld.contentRating) info.rating = cleanText(ld.contentRating);
    if (ld.genre) info.genre = joinList(ld.genre);
    var cast = names(ld.actors || ld.actor);
    if (cast.length) info.cast = cast.join(', ');
    var director = names(ld.director);
    if (director.length) info.director = director.join(', ');
    var creator = names(ld.creator);
    if (creator.length) info.creator = creator.join(', ');
    if (ld.numberOfSeasons) info.seasons = String(ld.numberOfSeasons);
  }
  if (!info.title) {
    var og = metaContent(html, 'og:title');
    if (og) info.title = cleanOgTitle(og);
  }
  if (!info.description) {
    var od = metaContent(html, 'og:description');
    if (od) info.description = cleanLines(od);
  }
  return info;
}

// ── 書く ─────────────────────────────────────────────────────

var DETAIL_KEYS = ['title', 'year', 'rating', 'genre', 'cast', 'director', 'creator', 'seasons', 'description'];

// 作品の情報を取って書く。登録のとき・右クリックの「メタデータを再取得」・右パネルのボタンから同じ処理を呼ぶ（T191）
function fetchDetails(mediaId, url) {
  app.metadata.set(mediaId, '_web_content_type', 'video');
  app.metadata.set(mediaId, 'site', SITE_NAME);
  writeRefreshButton(mediaId);

  var page;
  try {
    page = fetchPage(detailUrl(url));
  } catch (e) {
    console.error(LOG + 'page fetch error: ' + e);
    writeNotice(mediaId, 'failed');
    return;
  }
  if (page.failed) {
    writeNotice(mediaId, 'failed', page.status);
    return;
  }

  var info = parseWork(page.html);
  // 取り直しで消えた項目は消す（作品の情報が取れたときだけ。ページが読めなかったときは前の値を残す）
  var gotAny = false;
  for (var k in info) { if (info[k]) { gotAny = true; break; } }
  if (!gotAny) {
    console.error(LOG + 'no work info found in page: ' + url);
    writeNotice(mediaId, 'noinfo');
    return;
  }
  app.metadata.remove(mediaId, 'notice');
  for (var i = 0; i < DETAIL_KEYS.length; i++) {
    var key = DETAIL_KEYS[i];
    if (info[key]) app.metadata.set(mediaId, key, info[key]);
    else app.metadata.remove(mediaId, key);
  }

  // 作品名・出演・あらすじで検索できるようにする
  try {
    var parts = [info.title, info.cast, info.director, info.creator, info.genre, info.description].filter(Boolean);
    if (parts.length) app.extSearchText.add(mediaId, parts.join(' '));
  } catch (e) {
    console.error(LOG + 'extSearchText error: ' + e);
  }
}

// 右パネルの自分の欄に「情報を取り直す」のボタンを置く。保存する HTML なので文言は日英の両方を入れ、
// panel.css が表示言語（<html lang>）に合わせて片方を隠す。押すと preview-action が来る（T191）
var REFRESH_BUTTON = '<button type="button" class="nf-refresh" data-action="refresh">'
  + '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
  + '<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>'
  + '<span class="nf-refresh__ja">情報を取り直す</span><span class="nf-refresh__en">Refresh info</span></button>';

function writeRefreshButton(mediaId) {
  app.metadata.set(mediaId, 'refresh', REFRESH_BUTTON, { isHtml: true });
}

// 取れなかったときの知らせを右パネルの自分の欄に出す（取れたら消す）。ボタンと同じく保存する HTML なので
// 日英の両方を入れ、panel.css が表示言語で片方を隠す。arg は状態の番号（failed）
function noticeText(kind, arg) {
  if (kind === 'noinfo') {
    return ['ページに作品の情報が見つかりませんでした。', 'No title information was found on the page.'];
  }
  return ['作品の情報を取れませんでした' + (arg ? '（' + arg + '）' : '') + '。時間をおいて「情報を取り直す」を押してください。',
    'Could not get the title information' + (arg ? ' (' + arg + ')' : '') + '. Try "Refresh info" later.'];
}

function writeNotice(mediaId, kind, arg) {
  var t = noticeText(kind, arg);
  var html = '<div class="nf-notice" role="status">'
    + '<span class="nf-notice__ja">' + t[0] + '</span><span class="nf-notice__en">' + t[1] + '</span></div>';
  app.metadata.set(mediaId, 'notice', html, { isHtml: true });
}

// ── Hook ─────────────────────────────────────────────────────

app.hooks.register('web-bookmark:registered', function (payload) {
  if (!titleId(payload.sourceUrl)) return;
  fetchDetails(payload.mediaId, payload.sourceUrl);
});

// 右クリック「メタデータを再取得」（web-bookmark が Web ブックマークに出す）。タイトル・サムネイルは web-bookmark が
// 取り直すので、ここでは自分の情報だけ。Web ブックマークの media-indexed はこれでしか来ない（スキャンは対象にしない）
app.hooks.register('media-indexed', function (payload) {
  if (payload.mediaType !== 'web_bookmark') return;
  var item = app.media.get(payload.mediaId);
  if (!item || !titleId(item.source_url)) return;
  fetchDetails(payload.mediaId, item.source_url);
});

// 右パネルのボタン。右クリックと同じく、タイトル・サムネイルも取り直す
app.hooks.register('preview-action', function (payload) {
  if (payload.extensionId !== EXT_ID || payload.action !== 'refresh' || !payload.mediaId) return;
  var item = app.media.get(payload.mediaId);
  if (!item || !titleId(item.source_url)) return;
  fetchDetails(payload.mediaId, item.source_url);
  try {
    app.webBookmark.refetchMeta(payload.mediaId);
  } catch (e) {
    console.error(LOG + 'refetchMeta error: ' + e);
  }
});
