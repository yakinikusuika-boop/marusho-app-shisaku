/* 丸翔 ホームページ更新アプリ（試作品）
 *
 * ・本物の台帳・ドライブ・GitHub には一切つながっていません。
 *   入力はこの端末（ブラウザの localStorage）にだけ保存されます。
 * ・列名は本物の台帳と同じにしてあります（お知らせ13列／施工事例17列）。
 *   本番版では「保存」で台帳に1行書き込み、写真はドライブのフォルダへ入れ、
 *   「サイトに反映」で今の反映ボタンと同じワークフローを起動する想定です。
 */
(function () {
  'use strict';

  // ── 決めごと（台帳と同じ） ─────────────────────────────
  var NEWS_COLS = ['掲載日', '種別', '見出し', '本文', '掲載終了日', '公開', '写真',
    'リンク', 'リンク文字', 'リンク2', 'リンク2文字', '過去へ下げる', '確認済'];
  var CASE_COLS = ['表示順', '種別', '分類', '施工箇所', '工期', '費用目安', '建物種別',
    '工事前の悩み', '施工内容', '施工後の変化', '担当者コメント', 'ビフォー写真', 'アフター写真',
    'リンク', '施主承諾', '公開', '確認済'];
  var BOOL_COLS = ['公開', '過去へ下げる', '確認済', '施主承諾'];
  var NEWS_KINDS = ['お知らせ', 'イベント', 'キャンペーン', '休業案内'];
  var CASE_TYPES = ['外壁塗装', '屋根・雨漏り', '水回り', '内装・建具', '外構・その他'];
  var BUILDINGS = ['戸建て', '集合住宅', '店舗・事務所', '屋外・土木工事'];
  var LINK_LABELS = [
    'チラシを開く（印刷／ダウンロードできます）',
    'チラシを開く（A3・印刷／ダウンロードできます）',
    '写真を大きく見る',
    '詳しくはこちら',
    'いわき市のページを見る',
    'PDFを開く'
  ];
  var SITES = {
    honban: { name: '本番', url: 'https://marusho-iwaki.co.jp/' },
    renshu: { name: '練習用', url: 'https://yakinikusuika-boop.github.io/marusho-renshu/' }
  };
  var NEWS_SIZE = [800, 500];  // ホームページのお知らせ写真と同じ
  var CASE_SIZE = [400, 300];  // 施工事例の写真と同じ（4:3）

  // ── 小道具 ─────────────────────────────────────────
  function $(s, root) { return (root || document).querySelector(s); }
  function $$(s, root) { return Array.prototype.slice.call((root || document).querySelectorAll(s)); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad(n) { return String(n).padStart(2, '0'); }
  function ymd(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function today() { return ymd(new Date()); }
  function jpDate(s) {
    if (!s) return '';
    var m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? m[1] + '年' + Number(m[2]) + '月' + Number(m[3]) + '日' : s;
  }
  function isTrue(v) { return v === true || v === 'TRUE' || v === 'true'; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function isPhotoData(v) { return /^data:image\//.test(v || ''); }

  var toastTimer;
  function toast(msg, ms) {
    var t = $('#toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove('show'); }, ms || 3200);
  }

  // ── 状態 ─────────────────────────────────────────
  var state = {
    // はじめて開いた人は練習用から（お客様に試していただくとき、本番と取り違えないように）
    mode: localStorage.getItem('marusho-app-mode') || 'renshu',
    tab: 'news',
    sel: null,         // 開いている行の _id（新規は 'new'）
    draft: null,       // 入力中の行（保存するまで台帳には入らない）
    dirty: false,
    filter: 'all',
    exOpen: null,      // 記入例を開いている欄
    showOld: false,    // お知らせ：終わったものを開いて見せるか
    reorder: false,    // 施工事例：並べ替えの最中か
    autoDraft: false,  // 足りなくなって自動で下書きに戻したか（そろえば「出す」に戻す）
    orig: {},          // 入れた直後の元写真（切り抜き位置を直すため。端末の中だけ）
    cropPos: {}        // 欄ごとの切り抜き位置 0〜1（0.5＝中央）
  };
  var db;

  function storeKey() { return 'marusho-app-shisaku-v1-' + state.mode; }
  function wipKey() { return storeKey() + '-wip'; }

  // ── 書きかけを端末に残す（スマホでカメラに切り替えて画面が読み込み直されても消えない） ──
  function saveWip() {
    if (!state.draft || !state.dirty) return;
    try {
      localStorage.setItem(wipKey(), JSON.stringify({ tab: state.tab, sel: state.sel, draft: state.draft, at: Date.now() }));
    } catch (e) { /* 入りきらないときは諦める（保存ボタンでの保存は別） */ }
  }
  function clearWip() { localStorage.removeItem(wipKey()); }
  function readWip() {
    try { return JSON.parse(localStorage.getItem(wipKey())); } catch (e) { return null; }
  }

  function fresh() {
    var renshu = state.mode === 'renshu';
    var n = 1;
    function prep(rows, kind) {
      return clone(rows).map(function (r) {
        BOOL_COLS.forEach(function (c) { if (c in r) r[c] = isTrue(r[c]); });
        // 見本の行は「確かめ済み」として始める（実際の台帳では空欄の行もある）
        if (r['公開']) r['確認済'] = true;
        r._id = kind + (n++);
        return r;
      });
    }
    return {
      news: prep(renshu ? window.SAMPLE_NEWS_RENSHU : window.SAMPLE_NEWS, 'n'),
      cases: prep(renshu ? window.SAMPLE_CASES_RENSHU : window.SAMPLE_CASES, 'c'),
      unsent: [],     // 保存したが、まだ反映していない行
      awaiting: [],   // 反映したが、ホームページで確かめていない行
      seq: n
    };
  }
  function load() {
    try { db = JSON.parse(localStorage.getItem(storeKey())); } catch (e) { db = null; }
    if (!db || !db.news) db = fresh();
  }
  function persist() {
    try {
      localStorage.setItem(storeKey(), JSON.stringify(db));
    } catch (e) {
      toast('この端末の保存場所がいっぱいです。メニューの「見本に戻す」で空けてください。', 6000);
    }
  }
  function rows() { return state.tab === 'news' ? db.news : db.cases; }
  function findRow(id) { return rows().filter(function (r) { return r._id === id; })[0]; }
  function tagOf(r) { return (r._id.charAt(0) === 'n' ? 'news' : 'cases') + ':' + r._id; }

  // ── 掲載の判定（tools/*_生成.py と同じ考え方） ────────────
  function newsNeeds(r) {
    return [
      { ok: !!r['見出し'].trim(), text: '見出し' },
      { ok: NEWS_KINDS.indexOf(r['種別']) >= 0, text: '種別' },
      { ok: !!r['掲載日'], text: '掲載日' }
    ];
  }
  function caseNeeds(r) {
    return [
      { ok: !!r['種別'].trim(), text: '種別（工事の名前）' },
      { ok: !!r['ビフォー写真'], text: 'ビフォー写真' },
      { ok: !!r['アフター写真'], text: 'アフター写真' },
      { ok: !!r['施主承諾'], text: 'お客様の許可（施主承諾）' }
    ];
  }
  // 入力中の行は、いつも今のタブ（お知らせ／施工事例）のもの
  function needsOf(r) { return state.tab === 'news' ? newsNeeds(r) : caseNeeds(r); }
  function allOk(list) { return list.every(function (x) { return x.ok; }); }

  function statusOf(r, kind) {
    // 色だけに頼らないよう、記号も付ける
    var chips = [];
    if (!r['公開']) {
      chips.push(['draft', '✎ 下書き']);
    } else if (kind === 'cases' && !allOk(caseNeeds(r))) {
      chips.push(['ng', '✕ 出ません']);
    } else if (kind === 'news' && !allOk(newsNeeds(r))) {
      chips.push(['ng', '✕ 出ません']);
    } else if (kind === 'news' && r['掲載終了日'] && r['掲載終了日'] < today()) {
      chips.push(['ended', '■ 掲載終了']);
    } else if (kind === 'news' && r['過去へ下げる']) {
      chips.push(['past', '■ 過去のお知らせ']);
    } else {
      chips.push(['live', '● 掲載中']);
    }
    var tag = tagOf(r);
    if (db.unsent.indexOf(tag) >= 0) chips.push(['unsent', '↻ 未反映']);
    else if (db.awaiting.indexOf(tag) >= 0) chips.push(['check', '！ 要確認']);
    return chips;
  }
  function chipHtml(chips) {
    return chips.map(function (c) { return '<span class="chip ' + c[0] + '">' + esc(c[1]) + '</span>'; }).join('');
  }

  // ── 全体の描き直し ─────────────────────────────────
  function render() {
    document.body.classList.toggle('is-edit', !!state.sel);
    document.body.classList.toggle('renshu', state.mode === 'renshu');
    $('#modeBadge').textContent = SITES[state.mode].name;
    $('#modeBadge').classList.toggle('renshu', state.mode === 'renshu');
    $('#modeBand').hidden = state.mode !== 'renshu';
    $$('[data-tab]').forEach(function (b) { b.setAttribute('aria-current', String(b.dataset.tab === state.tab)); });
    var n = db.unsent.length;
    // 反映するものが無いときは、壊れて見えないよう「最新です」と小さく出す
    $$('.btn-reflect').forEach(function (b) {
      b.disabled = n === 0;
      b.classList.toggle('is-latest', n === 0);
      b.innerHTML = n ? 'サイトに反映する<span class="count">' + n + '件</span>' : '✓ ホームページは最新です';
    });
    document.body.classList.toggle('nothing-to-send', n === 0);
    renderList();
    renderEditor();
  }

  // ── 一覧 ─────────────────────────────────────────
  function sortedRows() {
    var list = rows().slice();
    if (state.tab === 'news') {
      list.sort(function (a, b) { return (b['掲載日'] || '9999').localeCompare(a['掲載日'] || '9999'); });
    } else {
      list.sort(function (a, b) { return Number(a['表示順']) - Number(b['表示順']); });
    }
    return list;
  }

  function itemHtml(r, kind, i, n) {
    var thumb;
    if (kind === 'news') {
      thumb = r['写真'] ? '<img class="thumb" src="' + esc(r['写真']) + '" alt="">' : '<span class="thumb empty">写真なし</span>';
    } else {
      thumb = '<span class="thumb pair">' +
        (r['ビフォー写真'] ? '<img src="' + esc(r['ビフォー写真']) + '" alt="">' : '<span class="thumb empty">前</span>') +
        (r['アフター写真'] ? '<img src="' + esc(r['アフター写真']) + '" alt="">' : '<span class="thumb empty">後</span>') + '</span>';
    }
    var meta = kind === 'news'
      ? '<span>' + esc(jpDate(r['掲載日'])) + '</span>' + kindChip(r['種別'])
      : '<span class="chip kind">' + esc(r['分類'] || '分類なし') + '</span>';
    var title = kind === 'news' ? r['見出し'] : r['種別'];
    // 並べ替えの最中だけ、大きな ▲▼ を出す（ふだんは押し間違えないよう隠す）
    var reorder = '';
    if (kind === 'cases' && state.reorder) {
      reorder = '<div class="reorder">' +
        '<button type="button" data-move="up" data-id="' + r._id + '" aria-label="上へ"' + (i === 0 ? ' disabled' : '') + '>▲</button>' +
        '<button type="button" data-move="down" data-id="' + r._id + '" aria-label="下へ"' + (i === n - 1 ? ' disabled' : '') + '>▼</button></div>';
    }
    return '<li class="item' + (state.sel === r._id ? ' selected' : '') + (state.reorder && kind === 'cases' ? ' reordering' : '') + '">' +
      '<button type="button" class="item-main" data-open="' + r._id + '">' + thumb +
      '<span class="item-text"><span class="item-meta">' + meta + '</span>' +
      '<span class="item-title">' + esc(title || '（見出しなし）') + '</span>' +
      '<span class="item-meta">' + chipHtml(statusOf(r, kind)) + '</span></span></button>' +
      reorder + '</li>';
  }

  // 種別ごとの色はホームページ（style.css の .news-cat）と同じ
  function kindChip(k) {
    return '<span class="chip kind" data-kind="' + esc(k) + '">' + esc(k || '種別なし') + '</span>';
  }

  function renderList() {
    var kind = state.tab;
    var list = sortedRows();
    var filters = kind === 'news'
      ? [['all', 'すべて'], ['live', '掲載中'], ['draft', '下書き'], ['old', '終了・過去']]
      : [['all', 'すべて'], ['live', '掲載中'], ['draft', '下書き・出ないもの']];
    if (kind !== 'cases' || state.filter !== 'all') state.reorder = false;
    function st(r) { return statusOf(r, kind)[0][0]; }
    function isOld(r) { var s = st(r); return s === 'ended' || s === 'past'; }
    var shown = list.filter(function (r) {
      var s = st(r);
      if (state.filter === 'all') return true;
      if (state.filter === 'live') return s === 'live';
      if (state.filter === 'draft') return s === 'draft' || s === 'ng';
      if (state.filter === 'old') return isOld(r);
      return true;
    });
    // お知らせの「すべて」では、終わったものを下に畳んでおく
    var old = [];
    if (kind === 'news' && state.filter === 'all') {
      old = shown.filter(isOld);
      shown = shown.filter(function (r) { return !isOld(r); });
    }

    var html = '<div class="list-head">' +
      '<button type="button" class="btn-new" data-act="new">＋ ' +
      (kind === 'news' ? '新しいお知らせを書く' : '新しい施工事例を載せる') + '</button>' +
      '<div class="filters">' + filters.map(function (f) {
        return '<button type="button" data-filter="' + f[0] + '" aria-pressed="' + (state.filter === f[0]) + '">' + f[1] + '</button>';
      }).join('') +
      (kind === 'cases' && state.filter === 'all'
        ? '<button type="button" class="btn-reorder" data-act="reorder" aria-pressed="' + state.reorder + '">' + (state.reorder ? '並べ替えを終える' : '⇅ 並べ替える') + '</button>' : '') +
      '</div></div>';

    if (state.reorder) {
      html += '<p class="reorder-note">▲▼で、ホームページに出る順番を入れ替えます。上にあるものほど先に出ます。</p>';
    }

    // 反映のあと、ホームページで確かめるもの
    var waiting = db.awaiting.filter(function (t) { return t.indexOf(kind + ':') === 0; })
      .map(function (t) { return findRow(t.split(':')[1]); }).filter(Boolean);
    if (waiting.length && !state.reorder) {
      html += '<div class="check-panel"><b>ホームページで確かめてください（' + waiting.length + '件）</b><br>' +
        '<a href="' + SITES[state.mode].url + (kind === 'cases' ? 'works/' : '') + '" target="_blank" rel="noopener">ホームページを開く ↗</a>' +
        '<span class="trial-small">（試作品なので、実際のホームページには出ていません）</span>' +
        waiting.map(function (r) {
          return '<div class="row"><span>' + esc(r['見出し'] || r['種別']) + '</span>' +
            '<button type="button" data-confirm="' + r._id + '">出ていた ✓</button></div>';
        }).join('') + '</div>';
    }

    if (!shown.length && !old.length) {
      html += '<p class="empty-list">ここに出すものはありません。</p>';
    } else {
      html += '<ul class="items">' + shown.map(function (r, i) { return itemHtml(r, kind, i, shown.length); }).join('') + '</ul>';
    }
    if (old.length) {
      html += '<button type="button" class="old-toggle" data-act="toggle-old" aria-expanded="' + state.showOld + '">' +
        (state.showOld ? '▲ ' : '▼ ') + '終わったお知らせ（' + old.length + '件）</button>';
      if (state.showOld) {
        html += '<ul class="items items-old">' + old.map(function (r, i) { return itemHtml(r, kind, i, old.length); }).join('') + '</ul>';
      }
    }
    html += '<div class="list-end"></div>' +
      '<button type="button" class="fab-new" data-act="new" aria-label="' + (kind === 'news' ? '新しいお知らせを書く' : '新しい施工事例を載せる') + '">＋</button>';
    $('#listPane').innerHTML = html;
  }

  // ── 入力画面 ─────────────────────────────────────
  // 何も選んでいないとき（パソコン）は、いまの状態をまとめて見せる
  function summaryHtml() {
    var kind = state.tab;
    var c = { live: 0, draft: 0, unsent: 0, check: 0 };
    rows().forEach(function (r) {
      var s = statusOf(r, kind);
      if (s[0][0] === 'live') c.live++;
      if (s[0][0] === 'draft' || s[0][0] === 'ng') c.draft++;
      var tag = tagOf(r);
      if (db.unsent.indexOf(tag) >= 0) c.unsent++;
      if (db.awaiting.indexOf(tag) >= 0) c.check++;
    });
    var last = db.lastReflect ? new Date(db.lastReflect) : null;
    var lastTxt = last ? (last.getMonth() + 1) + '月' + last.getDate() + '日 ' + pad(last.getHours()) + ':' + pad(last.getMinutes()) : 'まだありません（この端末では）';
    function box(n, label, cls) { return '<div class="sum-box ' + cls + '"><span class="sum-n">' + n + '</span><span class="sum-l">' + label + '</span></div>'; }
    return '<div class="welcome"><h1>' + (kind === 'news' ? 'お知らせ' : '施工事例') + '</h1>' +
      '<div class="sum-grid">' + box(c.live, '● 掲載中', 'live') + box(c.draft, '✎ 下書き・出ないもの', 'draft') +
      box(c.unsent, '↻ 未反映', c.unsent ? 'unsent' : '') + box(c.check, '！ 要確認', c.check ? 'check' : '') + '</div>' +
      '<p class="sum-last">最後に反映した日時：' + esc(lastTxt) + '</p>' +
      '<p>左の一覧から選ぶか、「＋」から新しく書いてください。</p>' +
      '<ol><li>書く（写真はその場で撮ってもOK）</li><li>「ホームページに出す」を選んで保存</li><li>右上の【サイトに反映する】</li><li>2〜3分後にホームページで確かめる</li></ol></div>';
  }

  function renderEditor() {
    var pane = $('#editPane');
    if (!state.sel) {
      pane.innerHTML = summaryHtml();
      return;
    }
    pane.innerHTML = state.tab === 'news' ? newsForm() : caseForm();
    updateLive();
    $$('textarea', pane).forEach(autoGrow);
  }

  // 本文などの欄は、書いた量に合わせて伸ばす
  function autoGrow(t) {
    t.style.height = 'auto';
    t.style.height = (t.scrollHeight + 2) + 'px';
  }

  function fieldText(col, label, opts) {
    opts = opts || {};
    var v = state.draft[col] || '';
    var tag = opts.multi
      ? '<textarea id="f-' + col + '" data-f="' + col + '" rows="' + (opts.rows || 4) + '" placeholder="' + esc(opts.ph || '') + '">' + esc(v) + '</textarea>'
      : '<input type="' + (opts.type || 'text') + '" id="f-' + col + '" data-f="' + col + '" value="' + esc(v) + '" placeholder="' + esc(opts.ph || '') + '"' + (opts.list ? ' list="' + opts.list + '"' : '') + '>';
    var ex = opts.ex ? ' <button type="button" class="ex-btn" data-ex="' + col + '" aria-expanded="' + (state.exOpen === col) + '">📋 記入例</button>' : '';
    var count = opts.max ? '<span class="count-hint" data-count="' + col + '"></span>' : '';
    return '<div class="field"><label for="f-' + col + '">' + label +
      (opts.req ? ' <span class="req">必須</span>' : opts.optional ? ' <span class="opt">なくてもよい</span>' : '') +
      (opts.hint ? ' <span class="hint">' + opts.hint + '</span>' : '') + ex + count + '</label>' + tag +
      (opts.ex && state.exOpen === col ? examplesHtml(col) : '') +
      '<div class="field-warn" data-warn="' + col + '"></div></div>';
  }

  function segHtml(col, choices) {
    return '<div class="seg" role="group">' + choices.map(function (c) {
      return '<button type="button" data-seg="' + col + '" data-val="' + esc(c) + '" aria-pressed="' + (state.draft[col] === c) + '">' + esc(c) + '</button>';
    }).join('') + '</div>';
  }

  function photoHtml(col, cap, note) {
    var v = state.draft[col];
    var accept = col === '写真' ? 'image/*,application/pdf' : 'image/*';
    return '<div>' + (cap ? '<div class="photo-cap">' + cap + '</div>' : '') +
      '<div class="photo-drop' + (v ? ' has' : '') + '" data-drop="' + col + '">' +
      (v ? '<img src="' + esc(v) + '" alt="' + esc(col) + '">'
         : '<div class="ph"><span class="big">🖼</span><b>写真を選ぶ</b>' + (note || 'スマホで撮ったままでOK') + '</div>') +
      '<input type="file" accept="' + accept + '" data-photo="' + col + '" aria-label="' + esc(cap || col) + 'を選ぶ"></div>' +
      // 新しい Android は accept="image/*" だとカメラの無い「写真の選択画面」が直接開く。
      // カメラは capture つきの別ボタンで確実に起動する（パソコンでは CSS で隠す）
      '<label class="btn-cam">📷 カメラで撮る<input type="file" accept="image/*" capture="environment" data-photo="' + col + '" aria-label="' + esc(cap || col) + 'をカメラで撮る"></label>' +
      (v ? '<div class="photo-tools">' + cropButtons(col) + '<button type="button" data-clear="' + col + '">写真を外す</button></div>' : '') + '</div>';
  }

  // 切り抜く位置（人の頭や屋根が切れたときに直す）。入れた直後の写真だけ直せる
  function cropButtons(col) {
    var o = state.orig[col];
    if (!o) return '';
    var labels = o.axis === 'y' ? ['上', '中央', '下'] : ['左', '中央', '右'];
    var cur = state.cropPos[col] == null ? 0.5 : state.cropPos[col];
    return '<span class="crop" role="group" aria-label="切り抜く位置"><span class="crop-l">位置</span>' +
      [0, 0.5, 1].map(function (p, i) {
        return '<button type="button" data-crop="' + col + '" data-pos="' + p + '" aria-pressed="' + (cur === p) + '">' + labels[i] + '</button>';
      }).join('') + '</span>';
  }

  function publicHtml() {
    var needs = needsOf(state.draft);
    var ok = allOk(needs);
    var on = !!state.draft['公開'];
    return '<div class="public" id="publicBox"><div class="label" style="font-weight:700;margin-bottom:8px">ホームページに</div>' +
      '<div class="seg"><button type="button" data-pub="0" aria-pressed="' + !on + '">下書きにしておく</button>' +
      '<button type="button" class="go" data-pub="1" aria-pressed="' + on + '"' + (ok ? '' : ' disabled') + '>出す</button></div>' +
      (ok ? '' : '<ul class="need">' + needs.map(function (n) {
        return '<li class="' + (n.ok ? 'ok' : 'ng') + '">' + (n.ok ? '✓ ' : '✕ ') + esc(n.text) + (n.ok ? '' : ' が入っていません') + '</li>';
      }).join('') + '</ul><div class="hint" style="margin-top:6px">そろうまでは「出す」を選べません（下書きとして保存はできます）。</div>') +
      '</div>';
  }

  // 削除の代わり：行は消さずに「下書きに戻す」（今の台帳の決まりどおり。記録として残す）
  // 保存ずみの行の状態で出し分ける（入力中の「出す／下書き」とは別）
  function takeDownHtml() {
    if (state.sel === 'new') return '';
    var saved = findRow(state.sel);
    if (!saved) return '';
    var kindName = state.tab === 'news' ? 'お知らせ' : '施工事例';
    if (!saved['公開']) {
      return '<div class="takedown off"><b>この' + kindName + 'は、ホームページに出ていません（下書き）。</b>' +
        '<p class="hint">消さずに残しておけます。もう一度出すときは、上で「出す」を選んで保存してください。</p></div>';
    }
    return '<div class="takedown"><button type="button" class="btn-takedown" data-act="takedown">🗑 ホームページから下げる</button>' +
      '<p class="hint">削除の代わりです。消さずに下書きとして残すので、あとから「出す」で戻せます。</p></div>';
  }

  function takeDown() {
    var saved = findRow(state.sel);
    if (!saved) return;
    function apply(change, msg) {
      change();
      state.autoDraft = false;
      saveDraft();
      toast(msg, 5000);
      if (isPhone()) closeEditor(); else render();
    }
    var toDraft = {
      label: 'ホームページから消す', cls: 'btn-danger', fn: function () {
        apply(function () { state.draft['公開'] = false; },
          '下書きに戻しました。【サイトに反映】を押すと、ホームページから消えます。');
      }
    };
    var buttons = [{ label: '戻る', cls: 'btn-sub', fn: function () {} }];
    var body;
    if (state.tab === 'news') {
      var alreadyPast = saved['過去へ下げる'] || (saved['掲載終了日'] && saved['掲載終了日'] < today());
      body = '<p>どちらにしますか？</p><ul class="down-choices">' +
        (alreadyPast ? '' : '<li><b>過去のお知らせへ移す</b>：「最新のお知らせ」からは外れ、「過去のお知らせを見る」で読めるまま残ります。終わった催しなどはこちら。</li>') +
        '<li><b>ホームページから消す</b>：どこにも出なくなります（下書きとして残ります）。間違えて出したときなどはこちら。</li></ul>' +
        '<p class="hint">どちらも、【サイトに反映】を押したときにホームページに反映されます。</p>';
      if (!alreadyPast) {
        buttons.push({
          label: '過去のお知らせへ移す', cls: 'btn-save', fn: function () {
            apply(function () { state.draft['過去へ下げる'] = true; },
              '過去のお知らせへ移しました。【サイトに反映】を押すと反映されます。');
          }
        });
      }
      buttons.push(toDraft);
    } else {
      body = '<p>この施工事例を、ホームページから下げます。</p>' +
        '<p>消さずに下書きとして残るので、あとから「出す」で戻せます。</p>' +
        '<p class="hint">【サイトに反映】を押したときに、ホームページから消えます。</p>';
      toDraft.label = 'ホームページから下げる';
      buttons.push(toDraft);
    }
    askModal('ホームページから下げますか？', body, buttons);
  }

  function editHead(title) {
    return '<div class="edit-head"><button type="button" class="btn-back" data-act="back">← 一覧へ</button><h1>' + esc(title) + '</h1></div>';
  }

  function saveBar() {
    var isNew = state.sel === 'new';
    var tag = isNew ? '' : (state.tab + ':' + state.sel);
    var confirmBtn = (!isNew && db.awaiting.indexOf(tag) >= 0 && !state.dirty)
      ? '<button type="button" class="btn-ok" data-confirm="' + state.sel + '">ホームページに出ていた ✓</button>' : '';
    return '<div class="save-bar"><button type="button" class="btn-save" data-act="save">保存する</button>' +
      '<button type="button" class="btn-sub btn-preview" data-act="preview">👁 見え方</button>' +
      '<button type="button" class="btn-sub" data-act="cancel">' + (isNew ? 'やめる' : '閉じる') + '</button>' + confirmBtn +
      '<span class="save-note">保存しても、【サイトに反映】を押すまでホームページは変わりません。</span></div>';
  }

  function newsForm() {
    var d = state.draft;
    var form = '<div class="form">' +
      '<div class="field"><div class="label">種別 <span class="req">必須</span></div>' + segHtml('種別', NEWS_KINDS) + '</div>' +
      fieldText('見出し', '見出し', { req: true, max: 30, ph: '例）年末年始の休業について', hint: '30字くらいまで' }) +
      fieldText('本文', '本文', { multi: true, rows: 6, ph: '例）12月29日から1月4日まで休業いたします。' }) +
      '<div class="field"><div class="label">写真・チラシ <span class="opt">なくてもよい</span></div>' +
        photoHtml('写真', '', 'チラシのPDFもそのまま選べます') +
        '<div class="hint">大きさ・切り抜きは自動です（横長 800×500 に合わせます）。</div></div>' +
      '<div class="field"><label for="f-掲載日">掲載日 <span class="req">必須</span></label>' +
        '<input type="date" id="f-掲載日" data-f="掲載日" value="' + esc(d['掲載日']) + '">' +
        '<div class="quick"><button type="button" data-date="掲載日" data-v="today">今日</button></div></div>' +
      '<div class="field"><label for="f-掲載終了日">掲載終了日 <span class="opt">なくてもよい</span> <span class="hint">この日を過ぎると「過去のお知らせ」へ自動で移ります</span></label>' +
        '<input type="date" id="f-掲載終了日" data-f="掲載終了日" value="' + esc(d['掲載終了日']) + '">' +
        '<div class="quick"><button type="button" data-date="掲載終了日" data-v="">なし</button>' +
        '<button type="button" data-date="掲載終了日" data-v="1m">1か月後</button>' +
        '<button type="button" data-date="掲載終了日" data-v="eom">今月末</button>' +
        '<button type="button" data-date="掲載終了日" data-v="eoy">年末</button></div></div>' +
      '<details class="more"' + (d['リンク'] || d['リンク2'] ? ' open' : '') + '><summary>リンクを付ける（ふだんは不要）</summary><div class="form">' +
        '<div class="quick"><button type="button" data-act="link-photo">写真を大きく見せるリンクにする</button></div>' +
        fieldText('リンク', 'リンク先', { type: 'url', ph: 'https:// のアドレス', optional: true }) +
        fieldText('リンク文字', 'リンクの文字', { list: 'dl-link', optional: true, ph: '▼から選ぶか、書く' }) +
        fieldText('リンク2', '2本目のリンク先', { type: 'url', optional: true, ph: 'たいていは空欄でOK' }) +
        fieldText('リンク2文字', '2本目の文字', { list: 'dl-link', optional: true }) +
      '</div></details>' +
      '<details class="more"' + (d['過去へ下げる'] ? ' open' : '') + '><summary>そのほか</summary><div class="form">' +
        '<label class="consent' + (d['過去へ下げる'] ? ' on' : '') + '"><input type="checkbox" data-chk="過去へ下げる"' + (d['過去へ下げる'] ? ' checked' : '') + '>' +
        '<span><b>過去のお知らせへ下げる</b><br><span class="hint">掲載終了日を待たずに、いますぐ「過去のお知らせ」へ移します。</span></span></label>' +
      '</div></details>' +
      publicHtml() + takeDownHtml() +
      '<datalist id="dl-link">' + LINK_LABELS.map(function (l) { return '<option value="' + esc(l) + '">'; }).join('') + '</datalist>' +
      '</div>';
    return '<div class="edit-wrap">' + editHead(state.sel === 'new' ? '新しいお知らせ' : 'お知らせを直す') +
      '<div>' + form + saveBar() + '</div>' + previewCol() + '</div>';
  }

  function caseForm() {
    var d = state.draft;
    var form = '<div class="form">' +
      '<div class="field"><div class="label">写真（2枚） <span class="req">必須</span> <span class="hint">大きさ・切り抜きは自動です（4:3）</span></div>' +
        '<div class="photo-pair">' + photoHtml('ビフォー写真', 'ビフォー（工事前）') + photoHtml('アフター写真', 'アフター（工事後）') + '</div></div>' +
      fieldText('種別', '工事の名前', { req: true, list: 'dl-kind', ph: '例）外壁塗装（ツートン）', hint: '緑のバッジに出ます' }) +
      '<div class="field"><div class="label">分類 <span class="hint">施工事例ページの絞り込みボタン</span></div>' + segHtml('分類', CASE_TYPES) + '</div>' +
      '<details class="more" open><summary>工事の概要（表に出る4項目）</summary><div class="form">' +
        fieldText('施工箇所', '施工箇所', { ph: '例）外壁・付帯部' }) +
        fieldText('工期', '工期', { ph: '例）約14日間' }) +
        fieldText('費用目安', '費用目安', { ph: '例）約155万円〜（目安）', hint: '出してよいか迷うときは社長に' }) +
        fieldText('建物種別', '建物種別', { list: 'dl-building', ph: '▼から選ぶ' }) +
        '<div class="hint">空欄の項目は、その行だけホームページに出ません。</div>' +
      '</div></details>' +
      '<details class="more" open><summary>説明（4項目）</summary><div class="form">' +
        fieldText('工事前の悩み', '工事前の悩み', { multi: true, rows: 2, ex: true }) +
        fieldText('施工内容', '施工内容', { multi: true, rows: 3, ex: true }) +
        fieldText('施工後の変化', '施工後の変化', { multi: true, rows: 2, ex: true }) +
        fieldText('担当者コメント', '担当者コメント', { multi: true, rows: 2, ex: true }) +
      '</div></details>' +
      '<label class="consent' + (d['施主承諾'] ? ' on' : '') + '"><input type="checkbox" data-chk="施主承諾"' + (d['施主承諾'] ? ' checked' : '') + '>' +
        '<span><b>お客様から、ホームページに載せる許可をいただきました</b><br>' +
        '<span class="hint">表札・車のナンバー・ご近所が写る写真は使わずに、制作担当へご連絡ください。</span></span></label>' +
      publicHtml() + takeDownHtml() +
      '<datalist id="dl-kind">' + uniq(db.cases.map(function (r) { return r['種別']; })).map(function (v) { return '<option value="' + esc(v) + '">'; }).join('') + '</datalist>' +
      '<datalist id="dl-building">' + BUILDINGS.map(function (v) { return '<option value="' + esc(v) + '">'; }).join('') + '</datalist>' +
      '</div>';
    return '<div class="edit-wrap">' + editHead(state.sel === 'new' ? '新しい施工事例' : '施工事例を直す') +
      '<div>' + form + saveBar() + '</div>' + previewCol() + '</div>';
  }

  function uniq(a) { return a.filter(function (v, i) { return v && a.indexOf(v) === i; }); }

  // 記入例：同じ分類のこれまでの事例から文を借りる（本物の「記入例」シートの代わり）
  function examplesHtml(col) {
    var type = state.draft['分類'];
    var pool = db.cases.filter(function (r) { return r._id !== state.sel && r[col]; });
    var same = pool.filter(function (r) { return r['分類'] === type; });
    var pick = (same.length ? same : pool).slice(0, 4);
    if (!pick.length) return '';
    return '<div class="ex-list">' + pick.map(function (r, i) {
      return '<button type="button" data-ex-pick="' + col + '" data-ex-i="' + i + '" data-ex-from="' + r._id + '">' + esc(r[col]) + '</button>';
    }).join('') + '<div class="hint">選ぶと欄に入ります。そのあと自由に直してください。</div></div>';
  }

  function previewCol() {
    return '<aside class="preview-col"><p class="preview-title">ホームページではこう見えます</p>' +
      '<div id="preview"></div>' +
      '<details class="ledger"><summary>台帳ではこの1行になります（制作側の確認用）</summary><div id="ledgerRow"></div></details></aside>';
  }

  // 入力のたびに、見え方・判定・文字数だけ描き直す（入力欄は描き直さない＝カーソルが飛ばない）
  function updateLive() {
    var d = state.draft;
    if (!d) return;
    // 「出す」のまま足りなくなったら、自動で下書きに戻す（押されたまま灰色、を作らない）。
    // そろい直したら、この画面の中で戻したものに限って「出す」に戻す。
    var ok = allOk(needsOf(d));
    if (d['公開'] && !ok) {
      d['公開'] = false;
      state.autoDraft = true;
      var miss = needsOf(d).filter(function (x) { return !x.ok; }).map(function (x) { return x.text; }).join('・');
      toast('「' + miss + '」が無くなったので、下書きに戻しました。', 4200);
    } else if (!d['公開'] && ok && state.autoDraft) {
      d['公開'] = true;
      state.autoDraft = false;
      toast('そろったので、「出す」に戻しました。');
    }
    var pv = $('#preview');
    if (pv) pv.innerHTML = state.tab === 'news' ? newsPreview(d) : casePreview(d);
    var lr = $('#ledgerRow');
    if (lr) lr.innerHTML = ledgerHtml(d);
    var pb = $('#publicBox');
    if (pb) pb.outerHTML = publicHtml();
    $$('[data-count]').forEach(function (el) {
      var n = (d[el.dataset.count] || '').length;
      el.textContent = n + '字';
      el.classList.toggle('over', n > 30);
    });
    ['リンク', 'リンク2'].forEach(function (c) {
      var inp = $('[data-f="' + c + '"]');
      var w = $('[data-warn="' + c + '"]');
      if (!inp || !w) return;
      var v = (d[c] || '').trim();
      var bad = v && !/^(https?:\/\/|data:|sample\/|lp_image_assets_png\/|pdf:)/.test(v);
      inp.classList.toggle('warn-input', !!bad);
      w.textContent = bad ? 'リンクの形になっていません。https:// から始まるアドレスを貼ってください。' : '';
    });
    var saveBtnNote = $('.save-bar .btn-ok');
    if (saveBtnNote && state.dirty) saveBtnNote.remove();
    saveWip();
  }

  function newsPreview(d) {
    if (!d['公開']) return '<div class="pv pv-hidden">下書きなので、ホームページには出ません。</div>';
    if (!allOk(newsNeeds(d))) return '<div class="pv pv-hidden">足りない欄があるので、ホームページには出ません。</div>';
    var where = '最新のお知らせ';
    if ((d['掲載終了日'] && d['掲載終了日'] < today()) || d['過去へ下げる']) where = '過去のお知らせ';
    var link = '';
    if (d['リンク']) link += '<span class="pv-link">' + esc(d['リンク文字'] || 'リンクを開く') + (/^pdf:|\.pdf$/i.test(d['リンク']) ? '　PDF' : '') + '</span> ';
    if (d['リンク2']) link += '<span class="pv-link">' + esc(d['リンク2文字'] || 'リンクを開く') + '</span>';
    return '<div class="hint" style="margin-bottom:6px">「' + where + '」の欄に出ます</div><article class="pv">' +
      (d['写真'] ? '<img class="pv-img" src="' + esc(d['写真']) + '" alt="">' : '') +
      '<div class="pv-body"><div class="pv-meta"><span>' + esc(jpDate(d['掲載日'])) + '</span><span class="pv-kind" data-kind="' + esc(d['種別']) + '">' + esc(d['種別']) + '</span></div>' +
      '<h3 class="pv-h">' + esc(d['見出し']) + '</h3><p class="pv-t">' + esc(d['本文']) + '</p>' + link + '</div></article>';
  }

  function casePreview(d) {
    var photos = '<div class="pv-case-photos">' +
      '<figure>' + (d['ビフォー写真'] ? '<img src="' + esc(d['ビフォー写真']) + '" alt="">' : '<div class="noimg"></div>') + '<figcaption>BEFORE</figcaption></figure>' +
      '<figure>' + (d['アフター写真'] ? '<img src="' + esc(d['アフター写真']) + '" alt="">' : '<div class="noimg"></div>') + '<figcaption>AFTER</figcaption></figure></div>';
    var note = '';
    if (!d['公開']) note = '<div class="hint" style="margin-bottom:6px">下書きなので、まだホームページには出ません（出したときの見え方です）。</div>';
    else if (!allOk(caseNeeds(d))) note = '<div class="hint" style="margin-bottom:6px;color:var(--red)">足りないものがあるので、ホームページには出ません。</div>';
    var rowsT = [['施工箇所', d['施工箇所']], ['工期', d['工期']], ['費用目安', d['費用目安']], ['建物種別', d['建物種別']]]
      .filter(function (x) { return x[1]; })
      .map(function (x) { return '<tr><th>' + x[0] + '</th><td>' + esc(x[1]) + '</td></tr>'; }).join('');
    var secs = ['工事前の悩み', '施工内容', '施工後の変化', '担当者コメント'].filter(function (c) { return d[c]; })
      .map(function (c) { return '<p class="pv-sec"><b>' + c + '</b>' + esc(d[c]) + '</p>'; }).join('');
    return note + '<article class="pv">' + photos + '<div class="pv-body">' +
      (d['種別'] ? '<span class="pv-case-badge">' + esc(d['種別']) + '</span>' : '') +
      (rowsT ? '<table class="pv-table">' + rowsT + '</table>' : '') + secs + '</div></article>';
  }

  function ledgerHtml(d) {
    var cols = state.tab === 'news' ? NEWS_COLS : CASE_COLS;
    return '<table>' + cols.map(function (c) {
      var v = d[c];
      if (typeof v === 'boolean') v = v ? '✓' : '';
      else if (isPhotoData(v)) v = '（アプリから入れた写真 → ドライブのリンクが入ります）';
      else if (/^pdf:/.test(v || '')) v = '（アプリから入れたPDF → ドライブのリンクが入ります）';
      return '<tr><th>' + esc(c) + '</th><td>' + esc(v) + '</td></tr>';
    }).join('') + '</table>';
  }

  // ── 写真の取り込み（本番版ではドライブへ入れる。いまは端末の中だけ） ─────
  // pos：はみ出す向きのどこを残すか（0＝上／左、0.5＝中央、1＝下／右）
  function drawCrop(bmp, w, h, pos) {
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var g = c.getContext('2d');
    var s = Math.max(w / bmp.width, h / bmp.height);
    var dw = bmp.width * s, dh = bmp.height * s;
    g.drawImage(bmp, (w - dw) * pos, (h - dh) * pos, dw, dh);
    return c.toDataURL('image/jpeg', 0.82);
  }
  function toPicture(file, w, h) {
    if (file.type === 'application/pdf') return Promise.resolve({ url: pdfCard(file.name, w, h) });
    if (!window.createImageBitmap) return Promise.reject(new Error('この端末では写真を読めません'));
    return createImageBitmap(file).then(function (bmp) {
      return { url: drawCrop(bmp, w, h, 0.5), bmp: bmp };
    });
  }
  // PDFは試作品では中身を描かず、目印の絵を出す（本番版は今のしくみと同じく1ページ目から作る）
  function pdfCard(name, w, h) {
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var g = c.getContext('2d');
    g.fillStyle = '#f5efe4'; g.fillRect(0, 0, w, h);
    g.fillStyle = '#fff'; g.fillRect(w / 2 - 90, 60, 180, 240);
    g.strokeStyle = '#c9bfae'; g.lineWidth = 3; g.strokeRect(w / 2 - 90, 60, 180, 240);
    g.fillStyle = '#c0392b'; g.fillRect(w / 2 - 50, 150, 100, 44);
    g.fillStyle = '#fff'; g.font = 'bold 30px sans-serif'; g.textAlign = 'center'; g.fillText('PDF', w / 2, 183);
    g.fillStyle = '#14314d'; g.font = 'bold 26px sans-serif'; g.fillText('チラシ（試作品では中身は描きません）', w / 2, 360);
    g.fillStyle = '#6b6b6b'; g.font = '22px sans-serif'; g.fillText(name.slice(0, 40), w / 2, 400);
    return c.toDataURL('image/jpeg', 0.85);
  }

  function photoSize() { return state.tab === 'news' ? NEWS_SIZE : CASE_SIZE; }

  function takeFile(col, file) {
    if (!file) return;
    var size = photoSize();
    toast('写真を整えています…', 1500);
    toPicture(file, size[0], size[1]).then(function (res) {
      state.draft[col] = res.url;
      delete state.orig[col];
      state.cropPos[col] = 0.5;
      if (res.bmp) {
        var ratio = res.bmp.width / res.bmp.height, target = size[0] / size[1];
        // 縦横の比がほぼ同じなら切り抜きは起きないので、位置ボタンは出さない
        if (Math.abs(ratio - target) > 0.02) state.orig[col] = { bmp: res.bmp, axis: ratio > target ? 'x' : 'y' };
      }
      if (file.type === 'application/pdf' && state.tab === 'news') {
        // チラシPDFは、写真もリンクも1回で入る
        state.draft['リンク'] = 'pdf:' + file.name;
        if (!state.draft['リンク文字']) state.draft['リンク文字'] = LINK_LABELS[0];
        toast('チラシを入れました。写真とリンクの両方に自動で入っています。', 4000);
      } else {
        toast(state.orig[col]
          ? '写真を入れました。切れてしまうところがあれば「位置」で直せます。'
          : '写真を入れました（大きさは自動で合わせました）', 4000);
      }
      state.dirty = true;
      renderEditorKeepScroll();
    }).catch(function () {
      toast('この写真は読めませんでした。別の写真か、スクリーンショットでお試しください。', 5000);
    });
  }

  function setCrop(col, pos) {
    var o = state.orig[col];
    if (!o) return;
    var size = photoSize();
    state.draft[col] = drawCrop(o.bmp, size[0], size[1], pos);
    state.cropPos[col] = pos;
    state.dirty = true;
    renderEditorKeepScroll();
  }

  function renderEditorKeepScroll() {
    var y = window.scrollY;
    renderEditor();
    window.scrollTo(0, y);
  }

  // ── 小窓で聞く（パソコン・スマホ標準の確認窓は使わない） ─────────────
  var modalFns = [];
  function askModal(title, body, buttons) {
    modalFns = buttons.map(function (b) { return b.fn; });
    showModal('<h2>' + esc(title) + '</h2>' + body + '<div class="btns">' + buttons.map(function (b, i) {
      return '<button type="button" class="' + b.cls + '" data-mi="' + i + '">' + esc(b.label) + '</button>';
    }).join('') + '</div>');
  }

  // ── 開く・保存・閉じる ─────────────────────────────
  // 保存していない入力があるときは、3つから選んでもらう。安全な「戻る」に最初の焦点を置く
  function askLeave(proceed) {
    if (!state.dirty) { proceed(); return; }
    askModal('保存していない入力があります',
      '<p>このまま閉じると、いま書いた内容は消えます。</p>', [
        { label: '戻る', cls: 'btn-sub', fn: function () {} },
        { label: '保存せずに閉じる', cls: 'btn-danger', fn: function () { discardDraft(); proceed(); } },
        { label: '保存して閉じる', cls: 'btn-save', fn: function () { if (saveDraft()) proceed(); } }
      ]);
  }

  function discardDraft() {
    state.dirty = false;
    state.autoDraft = false;
    clearWip();
  }

  function resetEditState() {
    state.exOpen = null;
    state.autoDraft = false;
    state.orig = {};
    state.cropPos = {};
  }

  function openRow(id, push) {
    if (state.sel === id) return;
    askLeave(function () {
      var r = id === 'new' ? blankRow() : findRow(id);
      if (!r) return;
      state.sel = id;
      state.draft = clone(r);
      state.dirty = false;
      resetEditState();
      if (push !== false) history.pushState({ sel: id }, '');
      render();
      window.scrollTo(0, 0);
    });
  }

  function blankRow() {
    var r = {};
    if (state.tab === 'news') {
      NEWS_COLS.forEach(function (c) { r[c] = ''; });
      r['掲載日'] = today();
      r['種別'] = 'お知らせ';
    } else {
      CASE_COLS.forEach(function (c) { r[c] = ''; });
      r['分類'] = '外構・その他';
    }
    BOOL_COLS.forEach(function (c) { if (c in r) r[c] = false; });
    r._id = 'new';
    return r;
  }

  function closeEditor(fromPop) {
    state.sel = null;
    state.draft = null;
    state.dirty = false;
    resetEditState();
    clearWip();
    if (!fromPop && history.state && history.state.sel) history.back();
    render();
  }

  // 前回、保存せずに閉じた（画面が読み込み直された）書きかけがあれば、続きを勧める
  function offerWip() {
    var w = readWip();
    if (!w || !w.draft || !db[w.tab]) return;
    var t = new Date(w.at || Date.now());
    var title = w.draft['見出し'] || w.draft['種別'] || '（題名なし）';
    askModal('書きかけがあります',
      '<p>' + (w.tab === 'news' ? 'お知らせ' : '施工事例') + '「' + esc(title) + '」の書きかけが残っています。<br>続きから書きますか？</p>' +
      '<p class="hint">' + (t.getMonth() + 1) + '月' + t.getDate() + '日 ' + pad(t.getHours()) + ':' + pad(t.getMinutes()) + ' に入力したもの</p>', [
        { label: '捨てる', cls: 'btn-sub', fn: function () { clearWip(); } },
        { label: '続きから書く', cls: 'btn-save', fn: function () {
          var exists = w.sel !== 'new' && db[w.tab].some(function (r) { return r._id === w.sel; });
          state.tab = w.tab;
          state.sel = exists ? w.sel : 'new';
          state.draft = w.draft;
          state.draft._id = state.sel;
          state.dirty = true;
          resetEditState();
          history.pushState({ sel: state.sel }, '');
          render();
          window.scrollTo(0, 0);
        } }
      ]);
  }

  // 保存：台帳（試作品では端末）に入れるだけ。画面をどうするかは呼んだ側が決める
  function saveDraft() {
    var d = state.draft;
    // 足りないのに「出す」のまま保存はさせない（画面上も選べないが念のため）
    if (d['公開'] && !allOk(needsOf(d))) d['公開'] = false;
    var list = rows();
    var wasNew = state.sel === 'new';
    if (wasNew) {
      d._id = (state.tab === 'news' ? 'n' : 'c') + (db.seq++);
      if (state.tab === 'cases') {
        // 新しい事例はいちばん上に出す（表示順を一番小さい数より10小さく）
        var min = Math.min.apply(null, db.cases.map(function (r) { return Number(r['表示順']) || 0; }).concat([10]));
        d['表示順'] = String(min - 10);
      }
      list.push(d);
    } else {
      for (var i = 0; i < list.length; i++) if (list[i]._id === d._id) list[i] = d;
    }
    d['確認済'] = false;  // 中身が変わったら、もう一度ホームページで確かめる
    var tag = tagOf(d);
    if (db.unsent.indexOf(tag) < 0) db.unsent.push(tag);
    db.awaiting = db.awaiting.filter(function (t) { return t !== tag; });
    persist();
    clearWip();
    state.dirty = false;
    state.autoDraft = false;
    state.sel = d._id;
    state.draft = clone(d);
    if (wasNew) history.replaceState({ sel: d._id }, '');
    toast(d['公開']
      ? '保存しました。【サイトに反映】を押すとホームページに出ます。'
      : '下書きとして保存しました。ホームページには出ません。', 4200);
    return true;
  }

  function isPhone() { return window.matchMedia('(max-width:820px)').matches; }

  function moveCase(id, dir) {
    var list = sortedRows();
    var i = list.findIndex(function (r) { return r._id === id; });
    var j = dir === 'up' ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= list.length) return;
    var a = list[i], b = list[j];
    var t = a['表示順']; a['表示順'] = b['表示順']; b['表示順'] = t;
    [a, b].forEach(function (r) {
      var tag = tagOf(r);
      if (db.unsent.indexOf(tag) < 0) db.unsent.push(tag);
      if (state.draft && state.draft._id === r._id) state.draft['表示順'] = r['表示順'];
    });
    persist();
    render();
  }

  function markConfirmed(id) {
    var r = db.news.concat(db.cases).filter(function (x) { return x._id === id; })[0];
    if (!r) return;
    r['確認済'] = true;
    db.awaiting = db.awaiting.filter(function (t) { return t !== tagOf(r); });
    if (state.draft && state.draft._id === id) state.draft['確認済'] = true;
    persist();
    render();
    toast('確認済にしました。おつかれさまでした。');
  }

  function showModal(html) {
    var m = $('#modal');
    m.innerHTML = '<div class="dialog" role="dialog" aria-modal="true">' + html + '</div>';
    m.hidden = false;
    var f = m.querySelector('button');
    if (f) f.focus();
  }
  function hideModal() { $('#modal').hidden = true; $('#modal').innerHTML = ''; }

  // 見え方を小窓で出す（スマホ・ノートパソコンでは、横の見え方が見えないため）
  function previewModal() {
    var d = state.draft;
    showModal('<h2>ホームページではこう見えます</h2>' +
      '<div class="pv-modal">' + (state.tab === 'news' ? newsPreview(d) : casePreview(d)) + '</div>' +
      '<p class="hint">保存して【サイトに反映】を押すと、この形で出ます。</p>' +
      '<div class="btns"><button type="button" class="btn-sub" data-act="modal-close">入力に戻る</button></div>');
  }

  // ── サイトに反映（今の反映ボタンと同じ流れを、試作品ではまねるだけ） ──────
  function reflectAsk() {
    if (state.dirty) {
      askModal('保存していない入力があります',
        '<p>いま書いている内容は、まだ保存されていません。<br>保存してから反映しますか？</p>', [
          { label: '戻る', cls: 'btn-sub', fn: function () {} },
          { label: '保存して反映へ進む', cls: 'btn-save', fn: function () { saveDraft(); render(); reflectAsk(); } }
        ]);
      return;
    }
    var items = db.unsent.map(function (t) {
      var id = t.split(':')[1];
      var r = db.news.concat(db.cases).filter(function (x) { return x._id === id; })[0];
      if (!r) return '';
      var k = t.indexOf('news') === 0 ? 'お知らせ' : '施工事例';
      return '<li>' + k + '：' + esc(r['見出し'] || r['種別'] || '（無題）') + (r['公開'] ? '' : '（下書き）') + '</li>';
    }).join('');
    showModal('<h2>ホームページに反映します（' + SITES[state.mode].name + '）</h2>' +
      '<p>「出す」になっているものが、ホームページに出ます。<br>下書きのものは出ません。</p>' +
      '<p class="hint">変えたもの（' + db.unsent.length + '件）</p><ul>' + items + '</ul>' +
      '<div class="btns"><button type="button" class="btn-sub" data-act="modal-close">やめる</button>' +
      '<button type="button" class="btn-reflect" data-act="reflect-go">反映する</button></div>');
  }

  function reflectGo() {
    showModal('<h2>反映しています（' + SITES[state.mode].name + '）</h2>' +
      '<ul class="steps"><li id="st1" class="doing">台帳に書き込む</li><li id="st2">ホームページの作り直しを始める</li>' +
      '<li id="st3">ホームページに届く（ふだんは2〜3分。試作品では数秒）</li></ul>' +
      '<p class="hint">この画面は閉じてもかまいません。</p>');
    var steps = ['st1', 'st2', 'st3'];
    steps.forEach(function (id, i) {
      setTimeout(function () {
        var el = $('#' + id);
        el && (el.className = 'done');
        var nx = $('#' + steps[i + 1]); if (nx) nx.className = 'doing';
        if (i === steps.length - 1) reflectDone();
      }, 1100 * (i + 1) + (i === 2 ? 1600 : 0));
    });
  }

  function reflectDone() {
    var published = db.unsent.filter(function (t) {
      var id = t.split(':')[1];
      var r = db.news.concat(db.cases).filter(function (x) { return x._id === id; })[0];
      return r && r['公開'];
    });
    published.forEach(function (t) { if (db.awaiting.indexOf(t) < 0) db.awaiting.push(t); });
    db.unsent = [];
    db.lastReflect = Date.now();
    persist();
    render();
    // 試作品では本物のホームページは変わらない。お客様が「壊れている」と思わないよう、その場ではっきり伝える
    showModal('<h2>反映しました（試作品）</h2>' +
      '<div class="trial-note"><b>試作品なので、実際のホームページは変わりません。</b><br>' +
      '本番版では、ここで2〜3分後にホームページに出ます。</div>' +
      '<p>本番版では、このあとスマホでホームページを開いて、出ているかどうかを確かめます。</p>' +
      (published.length ? '<p>試作品では、そのまま一覧の上の「<b>出ていた ✓</b>」を押して、「確認済」にするところまで試せます。</p>' : '') +
      '<div class="btns"><button type="button" class="btn-ok" data-act="modal-close">OK</button></div>');
  }

  // ── メニュー ─────────────────────────────────────
  function menu() {
    var other = state.mode === 'honban' ? 'renshu' : 'honban';
    showModal('<h2>メニュー</h2><div class="menu-list">' +
      '<button type="button" data-act="switch-mode"><b>' + SITES[other].name + 'に切り替える</b>' +
      '<span class="small">' + (other === 'renshu' ? '練習用の台帳とサイトで、自由に試せます' : '本番の台帳とサイトに戻ります') + '</span></button>' +
      '<button type="button" data-act="install"><b>このアプリをホーム画面・デスクトップに置く</b><span class="small">アイコンから1回で開けるようにします</span></button>' +
      '<button type="button" data-act="reset"><b>見本に戻す</b><span class="small">この端末で試した入力を消して、最初の状態に戻します（' + SITES[state.mode].name + 'のみ）</span></button>' +
      '<button type="button" data-act="about"><b>この試作品について</b></button>' +
      '</div><div class="btns"><button type="button" class="btn-sub" data-act="modal-close">閉じる</button></div>');
  }

  var installEvt = null;
  window.addEventListener('beforeinstallprompt', function (e) { e.preventDefault(); installEvt = e; });

  function installHelp() {
    if (installEvt) {
      hideModal();
      installEvt.prompt();
      installEvt = null;
      return;
    }
    showModal('<h2>ホーム画面・デスクトップに置く</h2>' +
      '<p><b>iPhone（Safari）</b>：下の共有ボタン（□↑）→「ホーム画面に追加」</p>' +
      '<p><b>Android（Chrome）</b>：右上の「⋮」→「ホーム画面に追加」または「アプリをインストール」</p>' +
      '<p><b>パソコン（Chrome・Edge）</b>：アドレス欄の右端の「インストール」アイコン（⊕）</p>' +
      '<p class="hint">試作品をパソコンの中だけで開いているときは出ないことがあります。インターネット上に置くと出ます。</p>' +
      '<div class="btns"><button type="button" class="btn-sub" data-act="modal-close">閉じる</button></div>');
  }

  function about() {
    showModal('<h2>この試作品について</h2>' +
      '<p>操作の感じを確かめるための見本です。<b>本物の台帳・写真フォルダ・ホームページには、何も届きません。</b>入力はこの端末の中にだけ残ります。</p>' +
      '<p>本番版では、</p><ul>' +
      '<li>「保存する」→ 今の台帳に1行書き込みます（列は同じ）</li>' +
      '<li>写真 → 今の共有フォルダに入り、リンクは自動で台帳へ</li>' +
      '<li>【サイトに反映】→ 今の反映ボタンと同じしくみを動かします</li>' +
      '<li>会社のGoogleアカウントでログインした人だけが使えます</li></ul>' +
      '<p class="hint">見本の内容は、台帳の初期データ（お知らせ9件・施工事例12件／練習用4件ずつ）です。</p>' +
      '<div class="btns"><button type="button" class="btn-sub" data-act="modal-close">閉じる</button></div>');
  }

  function switchMode() {
    state.mode = state.mode === 'honban' ? 'renshu' : 'honban';
    localStorage.setItem('marusho-app-mode', state.mode);
    state.sel = null; state.draft = null; state.dirty = false; state.filter = 'all'; state.reorder = false;
    resetEditState();
    load(); hideModal(); render();
    toast(SITES[state.mode].name + 'に切り替えました。');
    offerWip();
  }

  // ── 操作の受け付け ─────────────────────────────────
  document.addEventListener('click', function (e) {
    var t = e.target.closest('button, a[data-act]');
    if (!t) return;
    var ds = t.dataset;

    if (ds.mi !== undefined) {
      var fn = modalFns[Number(ds.mi)];
      hideModal();
      if (fn) fn();
      return;
    }
    if (ds.tab) {
      if (ds.tab === state.tab && !state.sel) return;
      askLeave(function () {
        state.tab = ds.tab; state.sel = null; state.draft = null; state.dirty = false;
        state.filter = 'all'; state.reorder = false; resetEditState(); clearWip();
        if (history.state && history.state.sel) history.replaceState(null, '');
        render(); window.scrollTo(0, 0);
      });
      return;
    }
    if (ds.filter) { state.filter = ds.filter; renderList(); return; }
    if (ds.open) { openRow(ds.open); return; }
    if (ds.move) { moveCase(ds.id, ds.move); return; }
    if (ds.confirm) { markConfirmed(ds.confirm); return; }
    if (ds.seg) {
      state.draft[ds.seg] = ds.val; state.dirty = true;
      $$('[data-seg="' + ds.seg + '"]').forEach(function (b) { b.setAttribute('aria-pressed', String(b === t)); });
      updateLive(); return;
    }
    if (ds.pub !== undefined) {
      if (t.disabled) return;
      state.draft['公開'] = ds.pub === '1'; state.dirty = true; state.autoDraft = false; updateLive(); return;
    }
    if (ds.date) {
      var v = ds.v, d = new Date();
      if (v === 'today') v = today();
      else if (v === '1m') { d.setMonth(d.getMonth() + 1); v = ymd(d); }
      else if (v === 'eom') v = ymd(new Date(d.getFullYear(), d.getMonth() + 1, 0));
      else if (v === 'eoy') v = d.getFullYear() + '-12-31';
      state.draft[ds.date] = v; state.dirty = true;
      var inp = $('[data-f="' + ds.date + '"]'); if (inp) inp.value = v;
      updateLive(); return;
    }
    if (ds.crop) { setCrop(ds.crop, Number(ds.pos)); return; }
    if (ds.clear) {
      state.draft[ds.clear] = ''; delete state.orig[ds.clear]; state.dirty = true;
      renderEditorKeepScroll(); return;
    }
    if (ds.ex) { state.exOpen = state.exOpen === ds.ex ? null : ds.ex; renderEditorKeepScroll(); return; }
    if (ds.exPick) {
      var src = db.cases.filter(function (r) { return r._id === ds.exFrom; })[0];
      var col = ds.exPick;
      var put = function () {
        state.draft[col] = src[col]; state.dirty = true; state.exOpen = null;
        renderEditorKeepScroll();
      };
      if (state.draft[col]) {
        askModal('記入例で置きかえますか？',
          '<p>いま「' + esc(col) + '」に書いてある文は消えて、記入例の文に入れかわります。</p>', [
            { label: '戻る', cls: 'btn-sub', fn: function () {} },
            { label: '置きかえる', cls: 'btn-save', fn: put }
          ]);
      } else {
        put();
      }
      return;
    }

    switch (ds.act) {
      case 'new': openRow('new'); break;
      case 'back': case 'cancel': askLeave(function () { closeEditor(); }); break;
      case 'save':
        if (saveDraft()) { if (isPhone()) closeEditor(); else render(); }
        break;
      case 'preview': previewModal(); break;
      case 'takedown': takeDown(); break;
      case 'reorder': state.reorder = !state.reorder; renderList(); break;
      case 'toggle-old': state.showOld = !state.showOld; renderList(); break;
      case 'reflect': reflectAsk(); break;
      case 'reflect-go': reflectGo(); break;
      case 'modal-close': hideModal(); break;
      case 'menu': menu(); break;
      case 'install': installHelp(); break;
      case 'about': about(); break;
      case 'link-photo':
        if (!state.draft['写真']) { toast('先に写真を入れてください。'); break; }
        state.draft['リンク'] = state.draft['写真'];
        if (!state.draft['リンク文字']) state.draft['リンク文字'] = '写真を大きく見る';
        state.dirty = true; renderEditorKeepScroll(); toast('写真を大きく見せるリンクにしました。');
        break;
      case 'switch-mode':
        hideModal();
        askLeave(switchMode);
        break;
      case 'reset':
        askModal('見本に戻しますか？',
          '<p>' + SITES[state.mode].name + 'でこの端末に入力したものを消して、最初の見本の状態に戻します。</p>' +
          '<p class="hint">本物の台帳・ホームページには影響しません。</p>', [
            { label: '戻る', cls: 'btn-sub', fn: function () {} },
            { label: '見本に戻す', cls: 'btn-danger', fn: function () {
              localStorage.removeItem(storeKey()); clearWip();
              state.sel = null; state.draft = null; state.dirty = false; resetEditState();
              load(); render(); toast('見本に戻しました。');
            } }
          ]);
        break;
    }
  });

  document.addEventListener('input', function (e) {
    var t = e.target;
    if (t.dataset.f && state.draft) {
      state.draft[t.dataset.f] = t.value; state.dirty = true;
      if (t.tagName === 'TEXTAREA') autoGrow(t);
      updateLive();
    }
  });
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.dataset.photo) { takeFile(t.dataset.photo, t.files && t.files[0]); t.value = ''; return; }
    if (t.dataset.chk && state.draft) {
      state.draft[t.dataset.chk] = t.checked; state.dirty = true;
      var box = t.closest('.consent'); if (box) box.classList.toggle('on', t.checked);
      updateLive();
    }
  });

  // パソコンでは写真をドラッグして入れられる
  document.addEventListener('dragover', function (e) {
    var z = e.target.closest && e.target.closest('[data-drop]');
    if (z) { e.preventDefault(); z.classList.add('dragover'); }
  });
  document.addEventListener('dragleave', function (e) {
    var z = e.target.closest && e.target.closest('[data-drop]');
    if (z) z.classList.remove('dragover');
  });
  document.addEventListener('drop', function (e) {
    var z = e.target.closest && e.target.closest('[data-drop]');
    if (!z) return;
    e.preventDefault();
    z.classList.remove('dragover');
    takeFile(z.dataset.drop, e.dataTransfer.files[0]);
  });

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && !$('#modal').hidden) hideModal();
  });
  $('#modal').addEventListener('click', function (e) { if (e.target.id === 'modal') hideModal(); });

  // スマホで一覧を下へ動かしたら、右下に丸い「＋」を出す
  window.addEventListener('scroll', function () {
    document.body.classList.toggle('scrolled', window.scrollY > 140);
  }, { passive: true });

  // スマホの「戻る」で一覧へ戻る
  window.addEventListener('popstate', function () {
    if (!state.sel) return;
    if (state.dirty) {
      history.pushState({ sel: state.sel }, '');
      askLeave(function () { closeEditor(); });
      return;
    }
    closeEditor(true);
  });
  // 書きかけは自動で端末に残すので、閉じるときの確認窓は出さない（次に開いたときに続きを勧める）
  window.addEventListener('pagehide', saveWip);

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(function () { /* 試作品なので失敗しても続ける */ });
  }

  load();
  render();
  offerWip();
})();
