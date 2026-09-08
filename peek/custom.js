(function () {
  'use strict';

  /*
   * KEY INSIGHT: peek's morphdom syncs element attributes to match the virtual
   * DOM on every file-save refresh. Any data-* attribute we set on a graphDiv
   * gets stripped by morphdom (the virtual DOM toEl doesn't have it). Using DOM
   * attributes as guards causes re-initialization every refresh, which resets
   * zoom. We use in-memory WeakSet / WeakMap instead — invisible to morphdom.
   */
  var initialized  = new WeakSet();   // graphDivs already set up
  var naturalSizes = new WeakMap();   // svg -> { w, h } natural px
  var zoomLevels   = new WeakMap();   // graphDiv -> current scale (0.1–5.0)
  var panOffsets   = new WeakMap();   // graphDiv -> { x, y } drag offset px
  var modal        = null;
  var modalState   = null;   // { svg, nat:{w,h}, scale, fit } for the popup
  var tocEl        = null;
  var tocToggle    = null;   // the open/close handle on the right edge
  var tocEnabled   = false;
  var spyObs       = null;
  var schedId      = null;
  var contentObs   = null;   // MutationObserver on #peek-markdown-body

  var findEl       = null;
  var findCountEl  = null;
  var findMatches  = [];
  var findIndex    = -1;
  var findQuery    = '';

  var selBar       = null;   // floating "translate" trigger near a selection
  var transPopover = null;   // translation result popup
  var transToken   = 0;      // bumped on every new request/close so a late,
                              // superseded reply can't overwrite the popover
  var lastSelection = null;  // { text, rect } — captured at click time, so
                              // it survives the selection collapsing on click

  var translateSocket  = null;   // WS to main.ts's /translate route
  var translateSeq     = 0;
  var translatePending = {};     // reqId -> callback(data)

  var jishoSocket  = null;   // WS to main.ts's /jisho route
  var jishoSeq     = 0;
  var jishoPending = {};     // reqId -> callback(data)

  // Highlighting/clearing rewrites text nodes inside #peek-markdown-body,
  // which is exactly what contentObs watches. Without pausing it, our own
  // writes would re-trigger schedule() -> highlightAll() -> more writes,
  // forever. Wrap every DOM write the find feature makes in this.
  function withObserverPaused(fn) {
    var root = document.getElementById('peek-markdown-body');
    if (contentObs) contentObs.disconnect();
    fn();
    if (contentObs && root) contentObs.observe(root, { childList: true, subtree: true });
  }

  /* ── SVG natural size ─────────────────────────────────── */

  function svgNatural(svg) {
    if (naturalSizes.has(svg)) return naturalSizes.get(svg);

    var w = 0, h = 0;

    // 1. viewBox — most reliable, mermaid always sets it
    try {
      var vb = svg.viewBox.baseVal;
      if (vb.width > 0) { w = vb.width; h = vb.height; }
    } catch (_) {}

    // 2. Numeric width/height attributes (not "100%")
    if (!w) {
      var aw = parseFloat(svg.getAttribute('width')  || '');
      var ah = parseFloat(svg.getAttribute('height') || '');
      if (aw > 0) { w = aw; h = ah || aw * 0.6; }
    }

    // 3. Rendered bounding box — works even with width="100%"
    if (!w) {
      var r = svg.getBoundingClientRect();
      if (r.width > 0) { w = r.width; h = r.height; }
    }

    if (!h && w) h = w * 0.6;
    var sz = w > 0 ? { w: w, h: h } : null;
    if (sz) naturalSizes.set(svg, sz);
    return sz || { w: 0, h: 0 };
  }

  function applySize(svg, w, h) {
    // Set via both attribute AND inline CSS to beat any conflicting rule
    svg.setAttribute('width',  String(w));
    svg.setAttribute('height', String(h));
    svg.style.width    = w + 'px';
    svg.style.height   = h + 'px';
    svg.style.maxWidth = 'none';
  }

  // Zoom + pan are pure visual transforms — they do NOT touch the layout box,
  // so the mermaid block keeps its fixed (fitted) size and only the diagram
  // scales/moves. translate() lets you drag a zoomed-in diagram to reach the
  // parts clipped by the block's edges.
  function applyTransform(gd, svg) {
    var f = zoomLevels.get(gd) || 1;
    var p = panOffsets.get(gd) || { x: 0, y: 0 };
    svg.style.transformOrigin = 'center center';
    svg.style.transform = 'translate(' + p.x + 'px,' + p.y + 'px) scale(' + f + ')';
  }

  // Click-and-drag panning for an inline diagram. The mousemove/up listeners
  // live on document so a fast drag that leaves the SVG still tracks.
  function enableDrag(gd, svg) {
    var dragging = false, startX = 0, startY = 0, baseX = 0, baseY = 0;
    svg.style.cursor = 'grab';

    svg.addEventListener('mousedown', function (e) {
      e.preventDefault();
      dragging = true;
      var p = panOffsets.get(gd) || { x: 0, y: 0 };
      baseX = p.x; baseY = p.y;
      startX = e.clientX; startY = e.clientY;
      svg.style.cursor = 'grabbing';
    });
    document.addEventListener('mousemove', function (e) {
      if (!dragging) return;
      panOffsets.set(gd, { x: baseX + (e.clientX - startX), y: baseY + (e.clientY - startY) });
      applyTransform(gd, svg);
    });
    document.addEventListener('mouseup', function () {
      if (!dragging) return;
      dragging = false;
      svg.style.cursor = 'grab';
    });
  }

  /* ── mermaid controls ────────────────────────────────── */

  function setupGraphDiv(gd) {
    if (initialized.has(gd)) return;     // WeakSet — survives morphdom attr sync
    var svg = gd.querySelector('svg');
    if (!svg) return;
    initialized.add(gd);

    requestAnimationFrame(function () {
      // Re-query: in case RAF fired after a morphdom cycle swapped the svg
      svg = gd.querySelector('svg') || svg;

      // If viewBox/attrs gave 0, try getBoundingClientRect now (layout settled)
      if (!naturalSizes.has(svg)) svgNatural(svg);

      var sz        = svgNatural(svg);
      var container = gd.closest('.peek-mermaid-container');
      var avail     = (container ? container.clientWidth : 640) - 32;
      var fit       = sz.w > 0 ? Math.min(1.0, avail / sz.w) : 1.0;

      // Pin the SVG's layout box to the fitted size ONCE. The block auto-sizes
      // to this and then never changes, because zooming only applies a CSS
      // transform (which doesn't affect layout). So the block stays fixed and
      // only the diagram scales. 100% == fitted-to-width.
      if (sz.w > 0) applySize(svg, Math.round(sz.w * fit), Math.round(sz.h * fit));
      zoomLevels.set(gd, 1.0);
      panOffsets.set(gd, { x: 0, y: 0 });
      applyTransform(gd, svg);
      enableDrag(gd, svg);

      gd.appendChild(buildBar(gd, svg, 1.0));
    });
  }

  function buildBar(gd, svg, init) {
    var bar = document.createElement('div');
    bar.className = 'pm-controls';
    bar.innerHTML =
      '<button class="pm-btn pm-out">−</button>' +
      '<input  class="pm-zoom-input" type="number" min="10" max="500" step="10"' +
        ' value="' + Math.round(init * 100) + '" />' +
      '<span   class="pm-pct">%</span>' +
      '<button class="pm-btn pm-in">+</button>' +
      '<button class="pm-btn pm-fit" title="Fit to width">⊡</button>' +
      '<span   class="pm-sep"></span>' +
      '<button class="pm-btn pm-fs"  title="Fullscreen">⤢</button>';

    var inp = bar.querySelector('.pm-zoom-input');

    bar.querySelector('.pm-out').onclick = function (e) {
      e.stopPropagation();
      nudge(gd, svg, -0.1);
    };
    bar.querySelector('.pm-in').onclick = function (e) {
      e.stopPropagation();
      nudge(gd, svg, +0.1);
    };
    bar.querySelector('.pm-fit').onclick = function (e) {
      e.stopPropagation();
      panOffsets.set(gd, { x: 0, y: 0 });   // recenter
      setZoom(gd, svg, 1.0);                // back to fitted-to-width
    };
    bar.querySelector('.pm-fs').onclick = function (e) {
      e.stopPropagation();
      openModal(svg);
    };

    inp.addEventListener('keydown',  function (e) { e.stopPropagation(); });
    inp.addEventListener('keypress', function (e) {
      if (e.key === 'Enter') inp.dispatchEvent(new Event('change'));
    });
    inp.addEventListener('change', function () {
      var v = parseFloat(inp.value);
      if (!isNaN(v) && v >= 10 && v <= 500) setZoom(gd, svg, v / 100);
    });

    return bar;
  }

  function setZoom(gd, svg, factor) {
    factor = Math.max(0.1, Math.min(5.0, parseFloat(factor.toFixed(2))));
    zoomLevels.set(gd, factor);
    applyTransform(gd, svg);
    var inp = gd.querySelector('.pm-zoom-input');
    if (inp) inp.value = String(Math.round(factor * 100));
  }

  function nudge(gd, svg, delta) {
    setZoom(gd, svg, (zoomLevels.get(gd) || 1.0) + delta);
  }

  function processMermaids() {
    document.querySelectorAll('div[data-graph="mermaid"]').forEach(function (gd) {
      if (initialized.has(gd)) return;
      if (gd.querySelector('svg')) { setupGraphDiv(gd); return; }
      // SVG not yet injected — watch for it
      var obs = new MutationObserver(function () {
        if (gd.querySelector('svg')) { obs.disconnect(); setupGraphDiv(gd); }
      });
      obs.observe(gd, { childList: true, subtree: true });
    });
  }

  /* ── fullscreen modal ────────────────────────────────── */

  function getModal() {
    if (modal) return modal;
    modal = document.createElement('div');
    modal.className = 'pm-modal';
    modal.innerHTML =
      '<div class="pm-modal-card">' +
        '<button class="pm-modal-close">✕</button>' +
        '<div class="pm-modal-bar">' +
          '<button class="pm-btn pm-m-out">−</button>' +
          '<input  class="pm-zoom-input pm-m-input" type="number" min="10" max="500" step="10" value="100" />' +
          '<span   class="pm-pct">%</span>' +
          '<button class="pm-btn pm-m-in">+</button>' +
          '<button class="pm-btn pm-m-fit" title="Fit to screen">⊡</button>' +
        '</div>' +
        '<div class="pm-modal-svg"></div>' +
      '</div>';
    document.body.appendChild(modal);

    modal.querySelector('.pm-modal-close').onclick = closeModal;
    modal.onclick = function (e) { if (e.target === modal) closeModal(); };

    modal.querySelector('.pm-m-out').onclick = function (e) {
      e.stopPropagation();
      modalZoom(modalState ? modalState.scale - 0.1 : 1);
    };
    modal.querySelector('.pm-m-in').onclick = function (e) {
      e.stopPropagation();
      modalZoom(modalState ? modalState.scale + 0.1 : 1);
    };
    modal.querySelector('.pm-m-fit').onclick = function (e) {
      e.stopPropagation();
      if (modalState) { modalState.pan = { x: 0, y: 0 }; modalZoom(1.0); }
    };
    var minp = modal.querySelector('.pm-m-input');
    minp.addEventListener('keydown',  function (e) { e.stopPropagation(); });
    minp.addEventListener('keypress', function (e) {
      if (e.key === 'Enter') minp.dispatchEvent(new Event('change'));
    });
    minp.addEventListener('change', function () {
      var v = parseFloat(minp.value);
      if (!isNaN(v) && v >= 10 && v <= 500) modalZoom(v / 100);
    });

    // Drag-to-pan the popup diagram. Like the inline view, panning is a CSS
    // transform translate — the card and toolbar stay put, only the diagram moves.
    var slot = modal.querySelector('.pm-modal-svg');
    var dr = false, dsx = 0, dsy = 0, bx = 0, by = 0;
    slot.addEventListener('mousedown', function (e) {
      if (!modalState) return;
      e.preventDefault();
      dr = true;
      dsx = e.clientX; dsy = e.clientY;
      bx = modalState.pan.x; by = modalState.pan.y;
      slot.style.cursor = 'grabbing';
    });
    document.addEventListener('mousemove', function (e) {
      if (!dr || !modalState) return;
      modalState.pan = { x: bx + (e.clientX - dsx), y: by + (e.clientY - dsy) };
      modalApply();
    });
    document.addEventListener('mouseup', function () {
      if (!dr) return;
      dr = false;
      slot.style.cursor = 'grab';
    });

    return modal;
  }

  // The popup zooms the SAME way as the inline diagram: a pure CSS transform.
  // The SVG's layout box is fitted once in openModal and never changes, so the
  // card stays a fixed size and the toolbar never moves — only the diagram
  // scales (scale) and pans (translate) within the clipped stage.
  function modalApply() {
    if (!modalState) return;
    var s = modalState.scale, p = modalState.pan;
    modalState.svg.style.transformOrigin = 'center center';
    modalState.svg.style.transform =
      'translate(' + p.x + 'px,' + p.y + 'px) scale(' + s + ')';
    var inp = modal && modal.querySelector('.pm-m-input');
    if (inp) inp.value = String(Math.round(s * 100));
  }

  function modalZoom(factor) {
    if (!modalState) return;
    modalState.scale = Math.max(0.1, Math.min(5.0, parseFloat(factor.toFixed(2))));
    modalApply();
  }

  function openModal(svg) {
    var m    = getModal();
    var slot = m.querySelector('.pm-modal-svg');
    slot.innerHTML = '';

    var clone = svg.cloneNode(true);
    // Strip the inline transform/sizing from the inline zoom so we start clean
    clone.removeAttribute('style');
    clone.style.display  = 'block';
    clone.style.maxWidth = 'none';

    var sz = svgNatural(svg);
    if (sz.w > 0) {
      // Fit the diagram to the popup's stage ONCE. After this, zoom is a pure
      // transform (scale 1.0 == this fitted size), so the box never changes.
      var mw = window.innerWidth  * 0.92 - 48;   // card width minus padding
      var mh = window.innerHeight * 0.88 - 96;   // minus toolbar + padding
      var fit = Math.min(mw / sz.w, mh / sz.h);
      if (fit > 4) fit = 4;
      applySize(clone, Math.round(sz.w * fit), Math.round(sz.h * fit));
    } else {
      clone.setAttribute('width', '100%');
      clone.removeAttribute('height');
    }

    slot.appendChild(clone);
    modalState = { svg: clone, scale: 1.0, pan: { x: 0, y: 0 } };
    modalApply();

    m.classList.add('open');
    document.body.style.overflow = 'hidden';
  }

  function closeModal() {
    if (!modal) return;
    modal.classList.remove('open');
    document.body.style.overflow = '';
    modalState = null;
  }

  /* ── TOC ─────────────────────────────────────────────── */

  function rebuildToc(root) {
    var first = root.firstElementChild;
    if (!first || !/^\[toc\]/i.test(first.textContent.trim())) {
      if (tocEnabled) teardownToc();
      return;
    }
    first.style.display = 'none';

    var heads = Array.from(root.querySelectorAll('h1,h2,h3,h4,h5,h6'));
    if (heads.length < 2) { if (tocEnabled) teardownToc(); return; }

    tocEnabled = true;
    if (!tocEl) {
      tocEl = document.createElement('nav');
      tocEl.className = 'pm-toc';
      document.body.appendChild(tocEl);
    }
    if (!tocToggle) {
      tocToggle = document.createElement('button');
      tocToggle.className = 'pm-toc-toggle';
      tocToggle.onclick = function () {
        if (document.body.classList.contains('pm-toc-open')) hideToc();
        else showToc();
      };
      document.body.appendChild(tocToggle);
    }
    tocToggle.style.display = '';

    tocEl.innerHTML =
      '<div class="pm-toc-title">On this page</div>' +
      '<ul class="pm-toc-list">' +
      heads.map(function (h) {
        return '<li class="pm-toc-item" data-level="' + h.tagName[1] + '">' +
               '<a class="pm-toc-a" href="#' + h.id + '">' +
               esc(h.textContent.trim()) + '</a></li>';
      }).join('') + '</ul>';

    tocEl.querySelectorAll('.pm-toc-a').forEach(function (a) {
      a.onclick = function (e) {
        e.preventDefault();
        var t = document.getElementById(a.getAttribute('href').slice(1));
        if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' });
      };
    });

    setupSpy(heads);
    if (!tocEl.dataset.userHid) showToc();
  }

  function setupSpy(heads) {
    if (spyObs) spyObs.disconnect();
    spyObs = new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) {
        if (entries[i].isIntersecting) {
          var id = entries[i].target.id;
          tocEl && tocEl.querySelectorAll('.pm-toc-a').forEach(function (a) {
            a.classList.toggle('active', a.getAttribute('href') === '#' + id);
          });
          break;
        }
      }
    }, { rootMargin: '-10% 0% -78% 0%', threshold: 0 });
    heads.forEach(function (h) { spyObs.observe(h); });
  }

  function updateToggle() {
    if (!tocToggle) return;
    var open = document.body.classList.contains('pm-toc-open');
    tocToggle.innerHTML = open ? '›' : '‹';
    tocToggle.title = open ? 'Hide contents' : 'Show contents';
  }

  function showToc() {
    if (!tocEl) return;
    tocEl.classList.add('open');
    document.body.classList.add('pm-toc-open');
    delete tocEl.dataset.userHid;
    updateToggle();
  }

  function hideToc() {
    if (tocEl) { tocEl.classList.remove('open'); tocEl.dataset.userHid = '1'; }
    document.body.classList.remove('pm-toc-open');
    updateToggle();
  }

  function teardownToc() {
    tocEnabled = false;
    if (spyObs) { spyObs.disconnect(); spyObs = null; }
    if (tocEl)     { tocEl.remove();     tocEl = null; }
    if (tocToggle) { tocToggle.remove(); tocToggle = null; }
    document.body.classList.remove('pm-toc-open');
  }

  function esc(s) {
    return s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  }

  /* ── find-in-page ────────────────────────────────────── */

  function escapeRegex(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function collectTextNodes(root) {
    var nodes = [];
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_SKIP;
        var p = node.parentElement;
        if (p && p.closest('svg, script, style')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var n;
    while ((n = walker.nextNode())) nodes.push(n);
    return nodes;
  }

  function clearHighlights() {
    var root = document.getElementById('peek-markdown-body');
    if (!root) return;
    withObserverPaused(function () {
      root.querySelectorAll('mark.pm-find-hl').forEach(function (m) {
        var parent = m.parentNode;
        if (!parent) return;
        parent.replaceChild(document.createTextNode(m.textContent), m);
        parent.normalize();
      });
    });
    findMatches = [];
    findIndex = -1;
  }

  function highlightAll(query) {
    clearHighlights();
    if (!query) { updateFindCount(); return; }
    var root = document.getElementById('peek-markdown-body');
    if (!root) return;

    var re = new RegExp(escapeRegex(query), 'gi');
    withObserverPaused(function () {
      collectTextNodes(root).forEach(function (node) {
        var text = node.nodeValue;
        re.lastIndex = 0;
        if (!re.test(text)) return;
        re.lastIndex = 0;

        var frag = document.createDocumentFragment();
        var last = 0, m;
        while ((m = re.exec(text))) {
          if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
          var mark = document.createElement('mark');
          mark.className = 'pm-find-hl';
          mark.textContent = m[0];
          frag.appendChild(mark);
          last = m.index + m[0].length;
          if (re.lastIndex === m.index) re.lastIndex++;   // zero-length guard
        }
        if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
        node.parentNode.replaceChild(frag, node);
      });
    });

    findMatches = Array.from(root.querySelectorAll('mark.pm-find-hl'));
    findIndex = findMatches.length ? 0 : -1;
    updateFindCount();
    if (findMatches.length) gotoMatch(0);
  }

  function gotoMatch(i) {
    if (!findMatches.length) return;
    var prev = findMatches[findIndex];
    if (prev) prev.classList.remove('pm-find-current');
    findIndex = ((i % findMatches.length) + findMatches.length) % findMatches.length;
    var cur = findMatches[findIndex];
    cur.classList.add('pm-find-current');
    cur.scrollIntoView({ behavior: 'smooth', block: 'center' });
    updateFindCount();
  }

  function updateFindCount() {
    if (!findCountEl) return;
    findCountEl.textContent = findMatches.length
      ? (findIndex + 1) + '/' + findMatches.length
      : (findQuery ? '0/0' : '');
  }

  function getFindBar() {
    if (findEl) return findEl;
    findEl = document.createElement('div');
    findEl.className = 'pm-find-bar';
    findEl.innerHTML =
      '<input class="pm-find-input" type="text" placeholder="Find in page" />' +
      '<span  class="pm-find-count"></span>' +
      '<span  class="pm-sep"></span>' +
      '<button class="pm-btn pm-find-prev" title="Previous (Shift+Enter)">↑</button>' +
      '<button class="pm-btn pm-find-next" title="Next (Enter)">↓</button>' +
      '<button class="pm-btn pm-find-close" title="Close (Esc)">✕</button>';
    document.body.appendChild(findEl);

    findCountEl = findEl.querySelector('.pm-find-count');
    var input = findEl.querySelector('.pm-find-input');

    input.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Escape') { closeFind(); return; }
      if (e.key === 'Enter') {
        e.preventDefault();
        gotoMatch(findIndex + (e.shiftKey ? -1 : 1));
      }
    });
    input.addEventListener('input', function () {
      findQuery = input.value;
      highlightAll(findQuery);
    });

    findEl.querySelector('.pm-find-prev').onclick  = function (e) { e.stopPropagation(); gotoMatch(findIndex - 1); };
    findEl.querySelector('.pm-find-next').onclick  = function (e) { e.stopPropagation(); gotoMatch(findIndex + 1); };
    findEl.querySelector('.pm-find-close').onclick = function (e) { e.stopPropagation(); closeFind(); };

    return findEl;
  }

  function openFind() {
    var bar = getFindBar();
    bar.classList.add('open');
    var input = bar.querySelector('.pm-find-input');
    input.focus();
    input.select();
    if (findQuery) highlightAll(findQuery);
  }

  function closeFind() {
    if (findEl) {
      findEl.classList.remove('open');
      var input = findEl.querySelector('.pm-find-input');
      if (input) { input.value = ''; input.blur(); }
    }
    findQuery = '';
    clearHighlights();
    updateFindCount();
  }

  /* ── translate selection ─────────────────────────────── */
  // Selection-only: select text in the doc, a small 🌐 pill appears near it,
  // click it (or Cmd/Ctrl+Shift+T) to fetch a translation into a popover.
  // Target is fixed to English via Google's keyless translate_a endpoint —
  // the same one browser extensions use; no API key, no CORS issues from a
  // plain WKWebView (no CSP set on this page).

  function getMarkdownRoot() { return document.getElementById('peek-markdown-body'); }

  function currentSelectionInRoot() {
    var sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
    var text = sel.toString().trim();
    if (!text) return null;
    var root = getMarkdownRoot();
    if (!root || !root.contains(sel.anchorNode)) return null;
    var rect = sel.getRangeAt(0).getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) return null;
    return { text: text, rect: rect };
  }

  function getSelBar() {
    if (selBar) return selBar;
    selBar = document.createElement('button');
    selBar.type = 'button';
    selBar.className = 'pm-translate-trigger';
    selBar.title = 'Translate selection';
    selBar.textContent = '🌐';
    // Prevent the mousedown from stealing focus/collapsing the selection
    // before the click handler gets to read it.
    selBar.addEventListener('mousedown', function (e) { e.preventDefault(); });
    selBar.addEventListener('click', function (e) {
      e.stopPropagation();
      if (lastSelection) translateSelection(lastSelection);
    });
    document.body.appendChild(selBar);
    return selBar;
  }

  function positionSelBar(rect) {
    var bar = getSelBar();
    bar.style.display = 'flex';
    var top = rect.top - 38;
    if (top < 8) top = rect.bottom + 8;   // flip below if too close to the top
    bar.style.top  = top + 'px';
    bar.style.left = (rect.left + rect.width / 2) + 'px';
  }

  function hideSelBar() {
    if (selBar) selBar.style.display = 'none';
  }

  function getTransPopover() {
    if (transPopover) return transPopover;
    transPopover = document.createElement('div');
    transPopover.className = 'pm-translate-pop';
    document.body.appendChild(transPopover);
    document.addEventListener('mousedown', function (e) {
      if (transPopover.classList.contains('open') &&
          !transPopover.contains(e.target) && e.target !== selBar) {
        hideTransPopover();
      }
    });
    return transPopover;
  }

  function showTransPopover(rect, state, payload) {
    var pop = getTransPopover();
    var body;

    if (state === 'loading') {
      body = '<div class="pm-tr-loading">Translating…</div>';
    } else if (state === 'error') {
      body = '<div class="pm-tr-error">Translation failed' + (payload ? ': ' + esc(payload) : '.') + '</div>';
    } else {
      body = '<div class="pm-tr-text">' + esc(payload || '(empty translation)') + '</div>';
    }
    body += '<div class="pm-tr-jisho-slot"></div>';

    pop.innerHTML =
      '<div class="pm-tr-head"><span>Translation</span><button class="pm-tr-close">✕</button></div>' + body;
    pop.querySelector('.pm-tr-close').onclick = hideTransPopover;
    pop.classList.add('open');

    repositionTransPopover(rect);
  }

  function repositionTransPopover(rect) {
    var pop = getTransPopover();
    var top = rect.bottom + 8;
    if (top + pop.offsetHeight + 8 > window.innerHeight) top = Math.max(8, rect.top - pop.offsetHeight - 8);
    var left = Math.min(Math.max(8, rect.left), window.innerWidth - pop.offsetWidth - 8);
    pop.style.top  = top + 'px';
    pop.style.left = left + 'px';
  }

  // Appends the Jisho dictionary panel under an already-shown translation,
  // once the (separate, slower-arriving) Jisho lookup resolves. No-ops if
  // the popover moved on to something else in the meantime.
  function renderJishoPanel(rect, entries) {
    var pop = getTransPopover();
    if (!pop.classList.contains('open')) return;
    var slot = pop.querySelector('.pm-tr-jisho-slot');
    if (!slot) return;

    if (!entries || !entries.length) { slot.innerHTML = ''; return; }

    slot.innerHTML = entries.slice(0, 3).map(function (entry) {
      var jp = (entry.japanese && entry.japanese[0]) || {};
      var word = jp.word || jp.reading || '';
      var reading = jp.reading && jp.reading !== word ? jp.reading : (jp.word ? jp.reading : '');
      var senses = (entry.senses || []).slice(0, 2).map(function (s) {
        var pos = (s.parts_of_speech || []).join(', ');
        var defs = (s.english_definitions || []).join('; ');
        return '<div class="pm-tr-sense">' +
          (pos ? '<span class="pm-tr-pos">' + esc(pos) + '</span> ' : '') +
          esc(defs) + '</div>';
      }).join('');
      return '<div class="pm-tr-jword">' +
        '<span class="pm-tr-jword">' + esc(word) + '</span>' +
        (reading ? ' <span class="pm-tr-reading">(' + esc(reading) + ')</span>' : '') +
        '</div>' + senses;
    }).join('<hr class="pm-tr-hr">');

    slot.innerHTML = '<div class="pm-tr-jisho">' + slot.innerHTML + '</div>';
    repositionTransPopover(rect);
  }

  function hideTransPopover() {
    if (transPopover) transPopover.classList.remove('open');
    transToken++;   // invalidate any in-flight request so a late reply can't reopen this popover
  }

  // Google's translate_a/single now soft-blocks this webview's own
  // browser-context fetch() specifically (file:// origin + WebKit UA) while
  // curl and any plain non-browser fetch to the identical URL keep
  // succeeding. Routed through main.ts's /translate socket route instead —
  // that process's fetch() is the latter kind. Same pattern as the (removed)
  // Jisho bridge; see [[peek-customizations]] for why a webview.bind()
  // can't do this (it can't do async I/O at all, a different problem).
  function getTranslateSocket() {
    if (translateSocket && translateSocket.readyState !== WebSocket.CLOSED && translateSocket.readyState !== WebSocket.CLOSING) {
      return translateSocket;
    }
    translateSocket = new WebSocket('ws://' + window.peek.serverUrl + '/translate');
    translateSocket.addEventListener('message', function (event) {
      var msg;
      try { msg = JSON.parse(event.data); } catch (_) { return; }
      var cb = translatePending[msg.reqId];
      if (cb) { delete translatePending[msg.reqId]; cb(msg.data); }
    });
    return translateSocket;
  }

  function translateViaBridge(text) {
    return new Promise(function (resolve, reject) {
      var reqId = ++translateSeq;
      translatePending[reqId] = function (data) {
        if (data && data.error) reject(new Error(data.error));
        else resolve(data);
      };
      var sock = getTranslateSocket();
      var send = function () { sock.send(JSON.stringify({ reqId: reqId, text: text })); };
      if (sock.readyState === WebSocket.OPEN) send();
      else sock.addEventListener('open', send, { once: true });

      setTimeout(function () {
        if (translatePending[reqId]) { delete translatePending[reqId]; reject(new Error('timeout')); }
      }, 8000);
    });
  }

  function getJishoSocket() {
    if (jishoSocket && jishoSocket.readyState !== WebSocket.CLOSED && jishoSocket.readyState !== WebSocket.CLOSING) {
      return jishoSocket;
    }
    jishoSocket = new WebSocket('ws://' + window.peek.serverUrl + '/jisho');
    jishoSocket.addEventListener('message', function (event) {
      var msg;
      try { msg = JSON.parse(event.data); } catch (_) { return; }
      var cb = jishoPending[msg.reqId];
      if (cb) { delete jishoPending[msg.reqId]; cb(msg.data); }
    });
    return jishoSocket;
  }

  function jishoLookup(text) {
    return new Promise(function (resolve, reject) {
      var reqId = ++jishoSeq;
      jishoPending[reqId] = function (data) {
        if (data && data.error) reject(new Error(data.error));
        else resolve(data);
      };
      var sock = getJishoSocket();
      var send = function () { sock.send(JSON.stringify({ reqId: reqId, text: text })); };
      if (sock.readyState === WebSocket.OPEN) send();
      else sock.addEventListener('open', send, { once: true });

      setTimeout(function () {
        if (jishoPending[reqId]) { delete jishoPending[reqId]; reject(new Error('timeout')); }
      }, 5000);
    });
  }

  // Only worth a dictionary lookup for a word/short phrase, not a full
  // sentence — Jisho's keyword search is a dictionary index, not a parser.
  function looksLikeWord(text) {
    return text.length <= 12 && !/[。.!?！？\s]/.test(text);
  }

  function translateSelection(info) {
    hideSelBar();
    showTransPopover(info.rect, 'loading');

    var myToken = ++transToken;

    translateViaBridge(info.text)
      .then(function (data) {
        if (myToken !== transToken) return;   // superseded by a newer selection/close
        showTransPopover(info.rect, 'result', data && data.translatedText);
      })
      .catch(function (err) {
        if (myToken !== transToken) return;
        var msg = (err && (err.message || String(err))) || 'unknown error';
        if (typeof window._log === 'function') window._log('peek translate error:', msg);
        showTransPopover(info.rect, 'error', msg);
      });

    if (looksLikeWord(info.text)) {
      jishoLookup(info.text)
        .then(function (data) {
          if (myToken !== transToken) return;
          renderJishoPanel(info.rect, data && data.data);
        })
        .catch(function (err) {
          if (typeof window._log === 'function') window._log('peek jisho error:', err && err.message);
        });
    }
  }

  document.addEventListener('selectionchange', function () {
    var info = currentSelectionInRoot();
    if (info) { lastSelection = info; positionSelBar(info.rect); }
    else      { lastSelection = null; hideSelBar(); }
  });

  /* ── keyboard ────────────────────────────────────────── */

  document.addEventListener('keydown', function (e) {
    // Cmd/Ctrl+F opens (or refocuses) find, regardless of current focus —
    // matches normal browser behavior, so it must run before the input guard.
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      openFind();
      return;
    }

    // Cmd/Ctrl+Shift+T: translate the current selection, same as clicking 🌐.
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 't') {
      if (lastSelection) { e.preventDefault(); translateSelection(lastSelection); }
      return;
    }

    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
    if (e.key === 'Escape') {
      if (findEl && findEl.classList.contains('open')) closeFind();
      else if (transPopover && transPopover.classList.contains('open')) hideTransPopover();
      else closeModal();
      return;
    }
    if (e.key === '<' && tocEnabled) { showToc(); }
    if (e.key === '>')               { hideToc(); }

    // Native webview has no Edit menu, so macOS never forwards Cmd+C to the
    // WKWebView's responder chain. Do the copy ourselves via the DOM.
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'c') {
      var text = String(window.getSelection());
      if (text) { copyText(text); }
    }
  });

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(function () { execCommandCopy(text); });
    } else {
      execCommandCopy(text);
    }
  }

  function execCommandCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    try { document.execCommand('copy'); } catch (_) {}
    document.body.removeChild(ta);
  }

  /* ── init ────────────────────────────────────────────── */

  document.addEventListener('DOMContentLoaded', function () {
    var root = document.getElementById('peek-markdown-body');
    if (!root) return;

    function schedule() {
      clearTimeout(schedId);
      schedId = setTimeout(function () {
        rebuildToc(root);
        processMermaids();
        // Keep search results in sync with a live-edited file, if open.
        if (findEl && findEl.classList.contains('open') && findQuery) highlightAll(findQuery);
      }, 60);
    }

    contentObs = new MutationObserver(schedule);
    contentObs.observe(root, { childList: true, subtree: true });
    schedule();
  });

}());
