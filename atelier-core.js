(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root && typeof root === "object") root.AtelierCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var INITIAL_DEFAULT_MEAL = "diyanetisleriyeni";
  var SCHEMA_VERSION = 5;
  var DRAFT_VERSION = 1;
  var VALID_FRAMES = ["none", "simple", "ornate"];
  var VALID_SPLITS = ["auto", "off", "on"];
  var VALID_ARTEXT = ["simple", "uthmani"];
  var VALID_THEMES = ["sistem", "acik", "koyu", "mavi", "okyanus", "kagit", "karsitlik"];
  var CARD_H_MIN = 720;
  var CARD_H_MAX = 1920;
  var ZOOM_MIN = 1;
  var ZOOM_MAX = 4;

  function normalizeTheme(t) {
    if (typeof t !== "string") return "sistem";
    var v = t.trim().toLowerCase();
    if (!v || v === "sistem" || v === "system") return "sistem";
    if (v === "dark" || v === "koyu") return "koyu";
    if (v === "light" || v === "acik") return "acik";
    if (VALID_THEMES.indexOf(v) >= 0) return v;
    return "sistem";
  }

  function clamp(x, a, b) {
    return Math.max(a, Math.min(b, x));
  }

  function isHexColor(v) {
    return typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v.trim());
  }

  /**
   * Computes author label size: manual override when set, otherwise ~87% of card meal font size.
   */
  function computeAuthorSize(trSize, overrideSize) {
    if (overrideSize != null && overrideSize !== "" && isFinite(+overrideSize) && +overrideSize >= 6) {
      return clamp(Math.round(+overrideSize), 6, 150);
    }
    var base = isFinite(+trSize) && +trSize > 0 ? +trSize : 52;
    return Math.round(clamp(base * 0.87, 14, 56));
  }

  /**
   * Finds contiguous merged meal group [a, b] containing verse `v` in surah `s`.
   */
  function mealGroup(s, v, sureCountFn, ayahTrFn) {
    var n = sureCountFn(s);
    var cv = clamp(v, 1, n);
    var t = (ayahTrFn(s, cv) || "").trim();
    if (!t) return { a: cv, b: cv };
    var a = cv, b = cv;
    while (a > 1 && (ayahTrFn(s, a - 1) || "").trim() === t) a--;
    while (b < n && (ayahTrFn(s, b + 1) || "").trim() === t) b++;
    return { a: a, b: b };
  }

  /**
   * Clamps [a1, a2] to surah bounds and expands to cover all intersecting merged meal groups (fixed point).
   */
  function normalizeRange(s, a1, a2, sureCountFn, ayahTrFn) {
    var sure = clamp(parseInt(s, 10) || 1, 1, 114);
    var n = sureCountFn(sure);
    var lo = clamp(parseInt(a1, 10) || 1, 1, n);
    var hi = clamp(parseInt(a2 != null ? a2 : lo, 10) || lo, lo, n);
    var prevLo, prevHi;
    do {
      prevLo = lo;
      prevHi = hi;
      for (var v = lo; v <= hi; v++) {
        var g = mealGroup(sure, v, sureCountFn, ayahTrFn);
        if (g.a < lo) lo = g.a;
        if (g.b > hi) hi = g.b;
      }
    } while (lo !== prevLo || hi !== prevHi);
    return { sure: sure, a1: lo, a2: hi };
  }

  /**
   * Partitions [a1, a2] into atomic meal groups without duplicating merged translations.
   */
  function partitionMealGroups(s, a1, a2, sureCountFn, ayahTrFn) {
    var groups = [];
    var v = a1;
    while (v <= a2) {
      var g = mealGroup(s, v, sureCountFn, ayahTrFn);
      var ga = Math.max(a1, g.a);
      var gb = Math.min(a2, g.b);
      groups.push({ a: ga, b: gb, text: ayahTrFn(s, ga) });
      v = gb + 1;
    }
    return groups;
  }

  /**
   * Steps forward (+1) or backward (-1) across atomic meal groups and surah boundaries.
   */
  function stepRef(s, a1, a2, dir, sureCountFn, ayahTrFn) {
    var cur = normalizeRange(s, a1, a2, sureCountFn, ayahTrFn);
    var sure = cur.sure;
    var n = sureCountFn(sure);
    var target;
    if (dir >= 0) {
      target = cur.a2 + 1;
      if (target > n) {
        sure = sure < 114 ? sure + 1 : 1;
        target = 1;
      }
    } else {
      target = cur.a1 - 1;
      if (target < 1) {
        sure = sure > 1 ? sure - 1 : 114;
        target = sureCountFn(sure);
      }
    }
    return normalizeRange(sure, target, target, sureCountFn, ayahTrFn);
  }

  /**
   * Validates and resolves direct numeric ayah input for start/end controls.
   */
  function resolveTypedAyah(which, rawValue, curA1, curA2, maxAyah, isSingleUnit) {
    var txt = String(rawValue == null ? "" : rawValue).trim();
    if (!txt || !/^-?\d+$/.test(txt)) {
      return { valid: false, a1: curA1, a2: curA2 };
    }
    var parsed = parseInt(txt, 10);
    if (!isFinite(parsed)) {
      return { valid: false, a1: curA1, a2: curA2 };
    }
    var v = clamp(parsed, 1, maxAyah);
    if (which === "start") {
      if (isSingleUnit || v > curA2) {
        return { valid: true, a1: v, a2: v };
      }
      return { valid: true, a1: v, a2: curA2 };
    }
    if (v < curA1) {
      return { valid: true, a1: curA1, a2: curA1 };
    }
    return { valid: true, a1: curA1, a2: v };
  }

  /**
   * Splits Arabic text across two cards, preferring verse boundaries for multi-verse groups and waqf marks otherwise.
   */
  function splitArabicByWaqf(ar) {
    var raw = String(ar || "").trim();
    var markerRx = /﴿[^﴾]+﴾/g;
    var markers = [];
    var m;
    while ((m = markerRx.exec(raw)) !== null) {
      markers.push({ end: m.index + m[0].length });
    }
    if (markers.length >= 2) {
      var midPos = raw.length / 2;
      var bestSplit = null;
      var bestDist = Infinity;
      for (var i = 0; i < markers.length - 1; i++) {
        var idx = markers[i].end;
        var left = raw.slice(0, idx).trim();
        var right = raw.slice(idx).trim();
        if (left && right) {
          var d = Math.abs(idx - midPos);
          if (d < bestDist) {
            bestDist = d;
            bestSplit = [left, right];
          }
        }
      }
      if (bestSplit) return bestSplit;
    }

    var marker = "";
    var body = raw;
    var mm = raw.match(/\s*(﴿[^﴾]+﴾)\s*$/);
    if (mm) {
      marker = " " + mm[1];
      body = raw.slice(0, mm.index).trim();
    }
    var re = /[ۖ-ۜۘ]/g;
    var pos = [];
    while ((m = re.exec(body)) !== null) pos.push(m.index);
    var cut;
    if (pos.length) {
      var mid = body.length / 2;
      cut = pos.reduce(function (a, b) {
        return Math.abs(b - mid) < Math.abs(a - mid) ? b : a;
      }) + 1;
    } else {
      var w = body.split(/\s+/).filter(Boolean);
      if (w.length < 2) return [raw, raw];
      var half = Math.ceil(w.length / 2);
      cut = w.slice(0, half).join(" ").length;
    }
    var p1 = body.slice(0, cut).trim();
    var p2 = body.slice(cut).trim() + marker;
    return [p1 || body, p2 || body];
  }

  /**
   * Splits Turkish meal text into two balanced parts while preserving group/verse prefix like "3-4. ".
   */
  function splitMealBySentence(meal) {
    var c = String(meal || "").replace(/^[“"'\s]+/, "").replace(/[”"'\s]+$/, "");
    var lead = "";
    if (c.indexOf("\n") >= 0) {
      var ls = c.split("\n").filter(Boolean);
      var tot = ls.join("").length;
      var ac = 0;
      var a1 = [];
      var a2 = [];
      if (ls.length > 1) {
        ls.forEach(function (x) {
          if (ac < tot / 2) { a1.push(x); ac += x.length; }
          else a2.push(x);
        });
        if (!a2.length) a2.push(a1.pop());
        return ["“" + a1.join("\n") + "”", "“" + a2.join("\n") + "”"];
      }
      c = ls[0] || c;
    }
    var lm = c.match(/^(\d+(?:-\d+)?\.\s*)/);
    if (lm) {
      lead = lm[1];
      c = c.slice(lm[0].length);
    }
    var sents = c.split(/(?<=[.!?…])\s+/).filter(Boolean);
    if (sents.length < 2) {
      var w = c.split(/\s+/).filter(Boolean);
      if (w.length < 2) return ["“" + lead + c + "”", "“" + c + "”"];
      var h = Math.ceil(w.length / 2);
      return ["“" + lead + w.slice(0, h).join(" ") + "…”", "“…" + w.slice(h).join(" ") + "”"];
    }
    var total = c.length;
    var acc = 0;
    var i1 = [];
    var i2 = [];
    sents.forEach(function (x) {
      if (acc < total / 2) { i1.push(x); acc += x.length; }
      else i2.push(x);
    });
    if (!i2.length) i2.push(i1.pop());
    return ["“" + lead + i1.join(" ") + "”", "“" + i2.join(" ") + "”"];
  }

  function safeParseObject(raw) {
    if (!raw || typeof raw !== "string") return null;
    try {
      var v = JSON.parse(raw);
      return v && typeof v === "object" && !Array.isArray(v) ? v : null;
    } catch (e) {
      return null;
    }
  }

  function sanitizeDraft(rawDraft, sureCountFn) {
    if (!rawDraft || typeof rawDraft !== "object" || Array.isArray(rawDraft)) return null;
    if (rawDraft.v !== DRAFT_VERSION) return null;
    if (!Array.isArray(rawDraft.ref) || rawDraft.ref.length !== 3) return null;
    if (typeof rawDraft.mealKey !== "string" || !rawDraft.mealKey) return null;
    if (!Array.isArray(rawDraft.pages) || !rawDraft.pages.length) return null;
    var s = parseInt(rawDraft.ref[0], 10);
    var a1 = parseInt(rawDraft.ref[1], 10);
    var a2 = parseInt(rawDraft.ref[2], 10);
    if (!isFinite(s) || !isFinite(a1) || !isFinite(a2) || s < 1 || s > 114) return null;
    var cnt = sureCountFn(s);
    a1 = clamp(a1, 1, cnt);
    a2 = clamp(a2, a1, cnt);
    var pages = [];
    for (var i = 0; i < rawDraft.pages.length; i++) {
      var p = rawDraft.pages[i];
      if (!p || typeof p !== "object" || Array.isArray(p)) return null;
      var out = {
        ink: isHexColor(p.ink) ? p.ink.trim() : null,
        srcInk: isHexColor(p.srcInk) ? p.srcInk.trim() : null,
        manual: !!p.manual,
        arSize: (p.arSize != null && isFinite(+p.arSize)) ? clamp(+p.arSize, 8, 400) : null,
        trSize: (p.trSize != null && isFinite(+p.trSize)) ? clamp(+p.trSize, 8, 300) : null,
        srcSize: (p.srcSize != null && isFinite(+p.srcSize)) ? clamp(+p.srcSize, 8, 300) : null,
        fixedH: (p.fixedH != null && isFinite(+p.fixedH)) ? clamp(+p.fixedH, CARD_H_MIN, CARD_H_MAX) : null,
        customSrc: typeof p.customSrc === "string" ? p.customSrc : null,
        customArabic: typeof p.customArabic === "string" ? p.customArabic : null,
        customMeal: typeof p.customMeal === "string" ? p.customMeal : null
      };
      pages.push(out);
    }
    var sel = parseInt(rawDraft.sel, 10);
    return {
      v: DRAFT_VERSION,
      ref: [s, a1, a2],
      mealKey: rawDraft.mealKey,
      sel: isFinite(sel) ? clamp(sel, 0, pages.length - 1) : 0,
      pages: pages
    };
  }

  function isDraftMatch(draft, sure, a1, a2, mealKey) {
    return !!(
      draft &&
      draft.v === DRAFT_VERSION &&
      draft.mealKey === mealKey &&
      Array.isArray(draft.ref) &&
      draft.ref[0] === sure &&
      draft.ref[1] === a1 &&
      draft.ref[2] === a2 &&
      Array.isArray(draft.pages) &&
      draft.pages.length > 0
    );
  }

  /**
   * Parses v5 or migrates legacy v4 localStorage payloads safely with corruption tolerance.
   * Rule: legacy v4 authorSize === 24 was the untouched hardcoded default and migrates to `null` (auto).
   * Shared ref is NOT prioritized over `last`; missing ref defaults deterministically to [2, 255, 255].
   */
  function parseStoredState(rawV5, rawV4, sureCountFn) {
    var out = {
      sure: 2, a1: 255, a2: 255,
      frame: "ornate", bg: "#F4ECE0",
      auto: true, spread: true, compact: false, tight: 0,
      justify: false, justFit: true, arJustify: false,
      besmele: true, splitMode: "auto",
      mealKey: INITIAL_DEFAULT_MEAL, mealChosen: false, arText: "simple",
      arFont: "UthmanicHafs", mealFont: "Lora", mealItalic: true,
      besmeleSize: null, randDays: 30,
      authorSize: null, pageNumSize: 26,
      ink: "#234B32", srcInk: "#8A6E1A", theme: "sistem",
      shared: null, edits: {}, draft: null
    };

    var v5 = safeParseObject(rawV5);
    var v4 = v5 ? null : safeParseObject(rawV4);
    var s = v5 || v4;
    if (!s) return out;
    var isLegacy = !v5 || !s.v || +s.v < SCHEMA_VERSION;

    if (VALID_FRAMES.indexOf(s.frame) >= 0) out.frame = s.frame;
    if (isHexColor(s.bg)) out.bg = s.bg.trim();
    ["auto", "spread", "compact", "justify", "justFit", "arJustify", "besmele", "mealItalic"].forEach(function (k) {
      if (typeof s[k] === "boolean") out[k] = s[k];
    });
    if (s.tight != null && isFinite(+s.tight)) out.tight = clamp(Math.round(+s.tight), 0, 100);
    if (VALID_SPLITS.indexOf(s.splitMode) >= 0) out.splitMode = s.splitMode;
    if (typeof s.mealChosen === "boolean") out.mealChosen = s.mealChosen;
    if (typeof s.mealKey === "string" && s.mealKey.trim()) out.mealKey = s.mealKey.trim();
    if (!out.mealChosen && out.mealKey === "diyanet") out.mealKey = INITIAL_DEFAULT_MEAL;
    if (VALID_ARTEXT.indexOf(s.arText) >= 0) out.arText = s.arText;
    if (typeof s.arFont === "string" && s.arFont.trim()) out.arFont = s.arFont.trim();
    if (typeof s.mealFont === "string" && s.mealFont.trim()) out.mealFont = s.mealFont.trim();
    if (s.besmeleSize != null && isFinite(+s.besmeleSize) && +s.besmeleSize >= 8) {
      out.besmeleSize = clamp(Math.round(+s.besmeleSize), 8, 300);
    }
    if (s.randDays != null && isFinite(+s.randDays)) out.randDays = clamp(parseInt(s.randDays, 10), 0, 365);
    if (isHexColor(s.ink)) out.ink = s.ink.trim();
    if (isHexColor(s.srcInk)) out.srcInk = s.srcInk.trim();
    out.theme = normalizeTheme(s.theme);

    if (isLegacy) {
      if (s.authorSize != null && s.authorSize !== "" && isFinite(+s.authorSize) && +s.authorSize !== 24 && +s.authorSize >= 6) {
        out.authorSize = clamp(Math.round(+s.authorSize), 6, 150);
      } else {
        out.authorSize = null;
      }
    } else if (s.authorSize != null && s.authorSize !== "" && isFinite(+s.authorSize) && +s.authorSize >= 6) {
      out.authorSize = clamp(Math.round(+s.authorSize), 6, 150);
    }

    if (s.pageNumSize != null && s.pageNumSize !== "" && isFinite(+s.pageNumSize) && +s.pageNumSize >= 6) {
      out.pageNumSize = clamp(Math.round(+s.pageNumSize), 6, 150);
    }

    if (Array.isArray(s.last) && s.last.length === 3) {
      var ls = parseInt(s.last[0], 10);
      var la1 = parseInt(s.last[1], 10);
      var la2 = parseInt(s.last[2], 10);
      if (isFinite(ls) && ls >= 1 && ls <= 114 && isFinite(la1) && isFinite(la2)) {
        var cnt = sureCountFn(ls);
        out.sure = ls;
        out.a1 = clamp(la1, 1, cnt);
        out.a2 = clamp(la2, out.a1, cnt);
      }
    }
    if (Array.isArray(s.shared) && s.shared.length === 3) {
      var ss = parseInt(s.shared[0], 10);
      var sa1 = parseInt(s.shared[1], 10);
      var sa2 = parseInt(s.shared[2], 10);
      if (isFinite(ss) && ss >= 1 && ss <= 114 && isFinite(sa1) && isFinite(sa2)) {
        var scnt = sureCountFn(ss);
        var ca1 = clamp(sa1, 1, scnt);
        out.shared = [ss, ca1, clamp(sa2, ca1, scnt)];
      }
    }

    if (s.edits && typeof s.edits === "object" && !Array.isArray(s.edits)) {
      Object.keys(s.edits).forEach(function (k) {
        if (/^[^|\s]+\|\d+\|\d+$/.test(k) && typeof s.edits[k] === "string" && s.edits[k].trim()) {
          out.edits[k] = s.edits[k];
        }
      });
    }

    if (!isLegacy && s.draft) {
      out.draft = sanitizeDraft(s.draft, sureCountFn);
    }

    return out;
  }

  /**
   * Evaluates horizontal swipe gesture for stage ayah navigation (+1 next, -1 prev, 0 ignore).
   */
  function evalSwipeGesture(g, opts) {
    if (!g || g.cancelled || g.excludedTarget || g.hasSelection || g.pinched) return 0;
    if ((g.activePointers || 1) > 1) return 0;
    if (g.zoom != null && +g.zoom > 1.001) return 0;
    var o = opts || {};
    var minDist = o.minDistance != null ? o.minDistance : 54;
    var ratio = o.dominanceRatio != null ? o.dominanceRatio : 1.5;
    var maxMs = o.maxDurationMs != null ? o.maxDurationMs : 900;
    if (g.durationMs != null && g.durationMs > maxMs) return 0;
    var dx = (g.endX || 0) - (g.startX || 0);
    var dy = (g.endY || 0) - (g.startY || 0);
    if (Math.abs(dx) < minDist) return 0;
    if (Math.abs(dx) <= Math.abs(dy) * ratio) return 0;
    return dx < 0 ? 1 : -1;
  }

  /** "U+0000-00FF, U+0131, U+4??" aralıklarından herhangi biri metindeki bir karakteri kapsıyor mu. */
  function unicodeRangeHits(range, codepoints) {
    return String(range).split(",").some(function (part) {
      var m = part.trim().match(/^U\+([0-9A-F?]+)(?:-([0-9A-F]+))?$/i);
      if (!m) return true;
      var from = parseInt(m[1].replace(/\?/g, "0"), 16);
      var to = m[2] ? parseInt(m[2], 16) : parseInt(m[1].replace(/\?/g, "F"), 16);
      return codepoints.some(function (c) { return c >= from && c <= to; });
    });
  }

  /** PNG'ye yalnız kartta kullanılan ailelerin, kart metnine değen @font-face bloklarını gömmek için. */
  function pickFontFaces(css, families, codepoints) {
    var blocks = String(css).match(/@font-face\s*\{[^}]*\}/g) || [];
    return blocks.filter(function (b) {
      var fam = b.match(/font-family\s*:\s*(['"]?)([^;'"}]+)\1/i);
      if (!fam || families.indexOf(fam[2].trim().toLowerCase()) < 0) return false;
      var range = b.match(/unicode-range\s*:\s*([^;}]+)/i);
      return !range || unicodeRangeHits(range[1], codepoints);
    });
  }

  /**
   * Generation-guarded background export cache preventing duplicate renders and stale races.
   */
  function createExportCache(renderJobFn) {
    var gen = 0;
    var cache = { gen: 0, status: "idle", files: null, error: null, promise: null, snapshot: null };

    function invalidate() {
      gen++;
      cache = { gen: gen, status: "idle", files: null, error: null, promise: null, snapshot: null };
      return gen;
    }

    function getState() {
      return cache;
    }

    function getGen() {
      return gen;
    }

    function prepare(snapshotMeta) {
      var expectedGen = gen;
      if (cache.gen === expectedGen) {
        if (cache.status === "ready" && cache.files) return Promise.resolve(cache);
        if (cache.status === "loading" && cache.promise) return cache.promise;
      }
      var entry = {
        gen: expectedGen,
        status: "loading",
        files: null,
        error: null,
        promise: null,
        snapshot: snapshotMeta || null
      };
      var p = Promise.resolve()
        .then(function () {
          return renderJobFn(function isStale() { return expectedGen !== gen; }, expectedGen);
        })
        .then(function (files) {
          if (expectedGen !== gen || !files) {
            return { gen: expectedGen, status: "stale", files: null, error: null, snapshot: entry.snapshot };
          }
          entry.status = "ready";
          entry.files = files;
          return entry;
        })
        .catch(function (err) {
          if (expectedGen !== gen) {
            return { gen: expectedGen, status: "stale", files: null, error: null, snapshot: entry.snapshot };
          }
          entry.status = "error";
          entry.error = err || new Error("Görsel üretilemedi");
          return entry;
        });
      entry.promise = p;
      cache = entry;
      return p;
    }

    return { invalidate: invalidate, prepare: prepare, getState: getState, getGen: getGen };
  }

  function clampZoom(z) {
    if (z == null || z === "" || !isFinite(+z)) return ZOOM_MIN;
    return clamp(+z, ZOOM_MIN, ZOOM_MAX);
  }

  /**
   * Computes stage pan bounds so zoomed card content cannot disappear off-screen.
   */
  function computePanBounds(stageW, stageH, contentW, contentH, baseScale, zoom) {
    var z = clampZoom(zoom);
    if (z <= 1.001) return { maxX: 0, maxY: 0 };
    var s = isFinite(+baseScale) && +baseScale > 0 ? +baseScale : 0.3;
    var eff = s * z;
    var sw = Math.max(0, +stageW || 0);
    var sh = Math.max(0, +stageH || 0);
    var visW = Math.max(0, (+contentW || 0) * eff);
    var visH = Math.max(0, (+contentH || 0) * eff);
    return {
      maxX: Math.max(0, (visW - sw) / 2),
      maxY: Math.max(0, (visH - sh) / 2)
    };
  }

  function clampPan(panX, panY, bounds) {
    var bx = bounds && isFinite(+bounds.maxX) ? Math.max(0, +bounds.maxX) : 0;
    var by = bounds && isFinite(+bounds.maxY) ? Math.max(0, +bounds.maxY) : 0;
    var x = isFinite(+panX) ? +panX : 0;
    var y = isFinite(+panY) ? +panY : 0;
    return {
      x: clamp(x, -bx, bx),
      y: clamp(y, -by, by)
    };
  }

  /**
   * Computes clamped zoom and pan keeping the two-finger pinch midpoint anchored.
   */
  function computePinchTransform(opts) {
    var o = opts || {};
    var zoom0 = clampZoom(o.zoom0);
    var panX0 = isFinite(+o.panX0) ? +o.panX0 : 0;
    var panY0 = isFinite(+o.panY0) ? +o.panY0 : 0;
    var dist0 = +o.dist0;
    var dist1 = +o.dist1;
    var ratio = (isFinite(dist0) && dist0 > 0 && isFinite(dist1) && dist1 > 0) ? (dist1 / dist0) : 1;
    var zoom1 = clampZoom(zoom0 * ratio);
    if (zoom1 <= 1.001) {
      return { zoom: 1, panX: 0, panY: 0 };
    }
    var actualRatio = zoom1 / zoom0;
    var mx0 = isFinite(+o.midRelX0) ? +o.midRelX0 : 0;
    var my0 = isFinite(+o.midRelY0) ? +o.midRelY0 : 0;
    var mx1 = isFinite(+o.midRelX1) ? +o.midRelX1 : mx0;
    var my1 = isFinite(+o.midRelY1) ? +o.midRelY1 : my0;
    var rawX = mx1 - (mx0 - panX0) * actualRatio;
    var rawY = my1 - (my0 - panY0) * actualRatio;
    var bounds = computePanBounds(o.stageW, o.stageH, o.contentW, o.contentH, o.baseScale, zoom1);
    var clamped = clampPan(rawX, rawY, bounds);
    return { zoom: zoom1, panX: clamped.x, panY: clamped.y };
  }

  return {
    INITIAL_DEFAULT_MEAL: INITIAL_DEFAULT_MEAL,
    SCHEMA_VERSION: SCHEMA_VERSION,
    DRAFT_VERSION: DRAFT_VERSION,
    VALID_THEMES: VALID_THEMES,
    CARD_H_MIN: CARD_H_MIN,
    CARD_H_MAX: CARD_H_MAX,
    ZOOM_MIN: ZOOM_MIN,
    ZOOM_MAX: ZOOM_MAX,
    clamp: clamp,
    isHexColor: isHexColor,
    normalizeTheme: normalizeTheme,
    computeAuthorSize: computeAuthorSize,
    mealGroup: mealGroup,
    normalizeRange: normalizeRange,
    partitionMealGroups: partitionMealGroups,
    stepRef: stepRef,
    resolveTypedAyah: resolveTypedAyah,
    splitArabicByWaqf: splitArabicByWaqf,
    splitMealBySentence: splitMealBySentence,
    sanitizeDraft: sanitizeDraft,
    isDraftMatch: isDraftMatch,
    parseStoredState: parseStoredState,
    evalSwipeGesture: evalSwipeGesture,
    clampZoom: clampZoom,
    computePanBounds: computePanBounds,
    clampPan: clampPan,
    computePinchTransform: computePinchTransform,
    pickFontFaces: pickFontFaces,
    createExportCache: createExportCache
  };
});
