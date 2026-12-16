import { epubjsSource, jszipSource } from "./vendor/reader-vendor";
import { DEFAULT_PREFS, THEME_COLORS, type ReaderPrefs } from "./types";

/**
 * Gera o documento HTML do leitor.
 * - mode "epub": recebe o arquivo como base64 via injectedJavaScript (evita CORS/file://).
 * - mode "txt": recebe o texto normalizado e renderiza parágrafos com offsets.
 * Segurança: o HTML do livro roda em iframe do epub.js com sandbox; scripts do EPUB são desativados.
 */
export function buildReaderHtml(mode: "epub" | "txt", prefs: ReaderPrefs = DEFAULT_PREFS): string {
  const c = THEME_COLORS[prefs.theme];
  return `<!doctype html>
<html><head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
<style>
  :root { --bg:${c.bg}; --fg:${c.fg}; }
  html,body { margin:0; height:100%; background:var(--bg); color:var(--fg); -webkit-text-size-adjust:100%; -webkit-touch-callout:none; }
  #viewer { position:absolute; inset:0; }
  #txt { position:absolute; inset:0; overflow-y:auto; -webkit-overflow-scrolling:touch; padding:56px var(--m,24px) 96px; box-sizing:border-box; }
  #txt p { margin:0 0 1em; white-space:pre-wrap; }
  #txt h2 { font-size:1.25em; margin:2em 0 1em; }
  ::selection { background:${c.selection}; }
  .hl { border-radius:2px; }
</style>
</head><body>
<div id="viewer"></div>
<div id="txt" style="display:none"></div>
<script>${jszipSource}</script>
<script>${epubjsSource}</script>
<script>
(function () {
  var MODE = ${JSON.stringify(mode)};
  var prefs = ${JSON.stringify(prefs)};
  var THEMES = ${JSON.stringify(THEME_COLORS)};
  var post = function (m) { window.ReactNativeWebView.postMessage(JSON.stringify(m)); };
  var book = null, rendition = null, currentLocation = null;
  var txtChapters = [];   // [{ title, start, end }]
  var txtEl = document.getElementById('txt');

  function fontStack(f) { return f === 'serif' ? 'Georgia, "Iowan Old Style", "Times New Roman", serif' : '-apple-system, "Inter", Roboto, sans-serif'; }

  function applyPrefs(p) {
    prefs = p;
    var c = THEMES[p.theme];
    document.documentElement.style.setProperty('--bg', c.bg);
    document.documentElement.style.setProperty('--fg', c.fg);
    document.documentElement.style.setProperty('--m', p.margin + 'px');
    if (MODE === 'epub' && rendition) {
      rendition.themes.default({
        'html': { 'background': c.bg + ' !important' },
        'body': { 'background': c.bg + ' !important', 'color': c.fg + ' !important', 'font-family': fontStack(p.fontFamily) + ' !important', 'line-height': String(p.lineHeight) + ' !important', 'padding': '0 ' + p.margin + 'px !important' },
        'p, div, span, li': { 'color': c.fg + ' !important', 'line-height': String(p.lineHeight) + ' !important' },
        'a': { 'color': c.link + ' !important' },
        '::selection': { 'background': c.selection + ' !important' }
      });
      rendition.themes.fontSize(p.fontSize + 'px');
    } else {
      txtEl.style.fontSize = p.fontSize + 'px';
      txtEl.style.lineHeight = String(p.lineHeight);
      txtEl.style.fontFamily = fontStack(p.fontFamily);
    }
  }

  /* ---------------- EPUB ---------------- */
  function openEpub(b64, startCfi) {
    try {
      var bin = atob(b64), len = bin.length, bytes = new Uint8Array(len);
      for (var i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
      book = ePub(bytes.buffer);
      rendition = book.renderTo('viewer', { width: '100%', height: '100%', flow: 'paginated', spread: 'none', allowScriptedContent: false });
      applyPrefs(prefs);
      rendition.display(startCfi || undefined).catch(function (e) { post({ t: 'error', message: String(e) }); });

      book.loaded.navigation.then(function (nav) {
        post({ t: 'toc', chapters: nav.toc.map(function (t) { return { title: (t.label || '').trim(), href: t.href }; }) });
      });
      book.ready.then(function () { return book.locations.generate(1600); }).then(function () {
        if (currentLocation) reportPosition(currentLocation);
      });

      rendition.on('relocated', function (loc) { currentLocation = loc; reportPosition(loc); });

      rendition.on('selected', function (cfiRange, contents) {
        var sel = contents.window.getSelection();
        var text = sel ? sel.toString().trim() : '';
        if (!text) return;
        var range = sel.getRangeAt(0);
        var r = range.getBoundingClientRect();
        var frame = contents.document.defaultView.frameElement.getBoundingClientRect();
        var block = range.startContainer.parentElement && range.startContainer.parentElement.closest('p,li,blockquote,div');
        post({ t: 'selection', sel: {
          text: text.slice(0, 2000),
          anchor: { kind: 'epub', cfiRange: cfiRange },
          rect: { x: r.left + frame.left, y: r.top + frame.top, width: r.width, height: r.height },
          context: (block ? block.textContent : text).trim().slice(0, 1500)
        }});
      });

      rendition.on('click', function (e) {
        // Toque sem seleção ativa: zonas esquerda / centro / direita.
        var sel = e.view && e.view.getSelection && e.view.getSelection().toString();
        if (sel) return;
        var w = window.innerWidth, x = e.clientX % w;
        post({ t: 'tap', zone: x < w * 0.25 ? 'left' : x > w * 0.75 ? 'right' : 'center' });
      });

      post({ t: 'ready' });
    } catch (e) { post({ t: 'error', message: String(e) }); }
  }

  function reportPosition(loc) {
    var percent = 0;
    try { percent = book.locations.length() ? book.locations.percentageFromCfi(loc.start.cfi) : (loc.start.percentage || 0); } catch (e) {}
    var title = null;
    try { var item = book.navigation.get(loc.start.href); title = item ? item.label.trim() : null; } catch (e) {}
    post({ t: 'position', pos: { kind: 'epub', cfi: loc.start.cfi, percent: percent }, chapterTitle: title });
  }

  /* ---------------- TXT ---------------- */
  function openTxt(payload, startOffset) {
    // payload: { chapters: [{ title, start, end }], text }
    txtChapters = payload.chapters;
    var text = payload.text;
    txtEl.style.display = 'block';
    document.getElementById('viewer').style.display = 'none';
    var frag = document.createDocumentFragment();
    txtChapters.forEach(function (ch, idx) {
      var h = document.createElement('h2'); h.textContent = ch.title; h.dataset.start = ch.start; h.id = 'ch' + idx; frag.appendChild(h);
      var pos = ch.start, body = text.slice(ch.start, ch.end);
      body.split(/\\n\\n+/).forEach(function (para) {
        if (!para) return;
        var start = text.indexOf(para, pos); if (start < 0) start = pos;
        var p = document.createElement('p'); p.textContent = para; p.dataset.start = start; p.dataset.end = start + para.length;
        frag.appendChild(p); pos = start + para.length;
      });
    });
    txtEl.appendChild(frag);
    applyPrefs(prefs);
    post({ t: 'toc', chapters: txtChapters.map(function (c, i) { return { title: c.title, href: '#ch' + i }; }) });

    var ticking = false;
    txtEl.addEventListener('scroll', function () {
      if (ticking) return; ticking = true;
      requestAnimationFrame(function () { ticking = false; reportTxtPosition(); });
    }, { passive: true });
    txtEl.addEventListener('click', function (e) {
      if (String(window.getSelection())) return;
      var w = window.innerWidth;
      post({ t: 'tap', zone: e.clientX < w * 0.25 ? 'left' : e.clientX > w * 0.75 ? 'right' : 'center' });
    });
    if (startOffset) scrollToOffset(startOffset);
    post({ t: 'ready' });
  }

  function firstVisibleParagraph() {
    var ps = txtEl.querySelectorAll('p');
    for (var i = 0; i < ps.length; i++) { if (ps[i].getBoundingClientRect().bottom > 60) return ps[i]; }
    return ps[ps.length - 1];
  }
  function reportTxtPosition() {
    var p = firstVisibleParagraph(); if (!p) return;
    var total = txtChapters.length ? txtChapters[txtChapters.length - 1].end : 1;
    var offset = Number(p.dataset.start);
    var ch = null; txtChapters.forEach(function (c) { if (offset >= c.start) ch = c; });
    post({ t: 'position', pos: { kind: 'txt', offset: offset, percent: Math.min(1, offset / total) }, chapterTitle: ch ? ch.title : null });
  }
  function scrollToOffset(off) {
    var ps = txtEl.querySelectorAll('p'), target = ps[0];
    for (var i = 0; i < ps.length; i++) { if (Number(ps[i].dataset.start) <= off) target = ps[i]; else break; }
    if (target) txtEl.scrollTop = target.offsetTop - 56;
  }

  // Seleção em TXT: converte o range para offsets globais.
  document.addEventListener('selectionchange', function () {
    if (MODE !== 'txt') return;
    var sel = window.getSelection();
    clearTimeout(window.__selT);
    window.__selT = setTimeout(function () {
      var text = sel ? sel.toString().trim() : '';
      if (!text) { post({ t: 'selection-cleared' }); return; }
      var range = sel.getRangeAt(0);
      var a = range.startContainer.parentElement && range.startContainer.parentElement.closest('p');
      var b = range.endContainer.parentElement && range.endContainer.parentElement.closest('p');
      if (!a || !b) return;
      var start = Number(a.dataset.start) + range.startOffset;
      var end = Number(b.dataset.start) + range.endOffset;
      var r = range.getBoundingClientRect();
      post({ t: 'selection', sel: { text: text.slice(0, 2000), anchor: { kind: 'txt', start: start, end: end }, rect: { x: r.left, y: r.top, width: r.width, height: r.height }, context: (a.textContent || text).slice(0, 1500) } });
    }, 250);
  });

  /* ---------------- Comandos vindos do RN ---------------- */
  function onMessage(ev) {
    var m; try { m = JSON.parse(ev.data); } catch (e) { return; }
    if (m.t === 'prefs') { applyPrefs(m.prefs); if (currentLocation && rendition) rendition.display(currentLocation.start.cfi); }
    else if (m.t === 'goto') {
      var g = m.target;
      if (g.kind === 'cfi' && rendition) rendition.display(g.cfi);
      else if (g.kind === 'href') {
        if (MODE === 'epub' && rendition) rendition.display(g.href);
        else { var el = document.querySelector(g.href); if (el) txtEl.scrollTop = el.offsetTop - 56; }
      }
      else if (g.kind === 'offset') scrollToOffset(g.offset);
    }
    else if (m.t === 'clear-selection') {
      if (MODE === 'epub' && rendition) rendition.getContents().forEach(function (c) { c.window.getSelection().removeAllRanges(); });
      else window.getSelection().removeAllRanges();
    }
    else if (m.t === 'highlights') { applyHighlights(m.items); }
    else if (m.t === 'open-epub') openEpub(m.base64, m.startCfi);
    else if (m.t === 'open-txt') openTxt(m.payload, m.startOffset);
  }
  document.addEventListener('message', onMessage);   // Android
  window.addEventListener('message', onMessage);     // iOS

  var COLORS = { yellow: 'rgba(255,214,10,0.35)', blue: 'rgba(77,163,255,0.35)', orange: 'rgba(255,138,61,0.35)', green: 'rgba(72,213,151,0.35)' };
  var applied = {};
  function applyHighlights(items) {
    if (MODE === 'epub' && rendition) {
      Object.keys(applied).forEach(function (id) { try { rendition.annotations.remove(applied[id], 'highlight'); } catch (e) {} });
      applied = {};
      items.forEach(function (h) {
        if (h.anchor.kind !== 'epub') return;
        rendition.annotations.add('highlight', h.anchor.cfiRange, { id: h.id }, null, 'hl', { fill: COLORS[h.color] || COLORS.yellow, 'fill-opacity': '1', 'mix-blend-mode': 'normal' });
        applied[h.id] = h.anchor.cfiRange;
      });
    }
    // TXT: highlights por offset ficam para a etapa de highlights (Etapa 9).
  }
})();
</script>
</body></html>`;
}
