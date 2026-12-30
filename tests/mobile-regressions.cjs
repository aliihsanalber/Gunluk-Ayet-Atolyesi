"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.resolve(__dirname, "..");
const core = require(path.join(ROOT, "atelier-core.js"));
const SRC_HTML = fs.readFileSync(path.join(ROOT, "gunun-ayeti-atolyesi.src.html"), "utf8");
const CORE_JS = fs.readFileSync(path.join(ROOT, "atelier-core.js"), "utf8");
const SW_JS = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
const MKDATA_JS = fs.readFileSync(path.join(ROOT, "mkdata.js"), "utf8");
const BUILD_JS = fs.readFileSync(path.join(ROOT, "build.js"), "utf8");

function makeSampleQData(opts = {}) {
  const names = [];
  const counts = [];
  const ar = [];
  const diyanetTr = [];
  const yeniTr = [];
  const kuranYoluTr = [];

  for (let s = 1; s <= 114; s++) {
    names.push(s === 1 ? "Fâtiha" : s === 2 ? "Bakara" : s === 114 ? "Nâs" : "Sûre-" + s);
    const cnt = s === 1 ? 7 : s === 2 ? 286 : s === 114 ? 6 : 5;
    counts.push(cnt);
    const arS = [];
    const dS = [];
    const yS = [];
    const kS = [];
    for (let v = 1; v <= cnt; v++) {
      arS.push("بِسْمِ ٱللَّهِ آيَةٌ " + s + ":" + v);
      dS.push("Diyanet " + s + ":" + v + " metni");

      if (s === 1 && (v === 3 || v === 4)) {
        yS.push("Hamd âlemlerin Rabbi Rahmân Rahîm hesap gününün mâliki Allah'a mahsustur. Bu birleşik bir açıklamadır ve uzun metin taşır.");
      } else if (s === 1 && (v === 6 || v === 7)) {
        yS.push("Bizi doğru yola, nimet verdiklerinin yoluna ilet; gazaba uğrayanlarınkine değil.");
      } else if (s === 114 && (v === 5 || v === 6)) {
        yS.push("İnsanların göğüslerine vesvese veren cinlerden ve insanlardan Allah'a sığınırım.");
      } else if (s === 2 && v >= 280 && v <= 282) {
        yS.push("Bakara 280-282 ortak uzun grup metni; borçlanma ve şahitlik hükümleri ayrıntılı biçimde anlatılmaktadır.");
      } else {
        yS.push("Yeni " + s + ":" + v + " metni.");
      }

      if (s === 1 && (v === 2 || v === 3)) {
        kS.push("Kur'an Yolu 1:2-3 ortak metin");
      } else if (s === 1 && v === 5) {
        kS.push("");
      } else {
        kS.push("Kur'an Yolu " + s + ":" + v);
      }
    }
    ar.push(arS);
    diyanetTr.push(dS);
    yeniTr.push(yS);
    kuranYoluTr.push(kS);
  }

  return {
    qdata: {
      names,
      counts,
      ar,
      meals: {
        diyanet: { name: "Diyanet İşleri Meali", author: "Diyanet İşleri Başkanlığı", tr: diyanetTr }
      },
      catalog: [
        { key: "diyanet", name: "Diyanet İşleri Meali", author: "Diyanet İşleri Başkanlığı" },
        { key: "diyanetisleriyeni", name: "Diyanet İşleri Meali (Yeni)", author: "Diyanet İşleri Başkanlığı" },
        { key: "kuranyolu", name: "Kur'an Yolu (Diyanet İşleri)", author: "Diyanet İşleri Başkanlığı" }
      ],
      defaultMeal: opts.defaultMeal || "diyanet",
      picks: [[2, 255, 255]]
    },
    remoteMeals: {
      diyanetisleriyeni: { name: "Diyanet İşleri Meali (Yeni)", author: "Diyanet İşleri Başkanlığı", tr: yeniTr },
      kuranyolu: { name: "Kur'an Yolu (Diyanet İşleri)", author: "Diyanet İşleri Başkanlığı", tr: kuranYoluTr }
    },
    arSimple: ar
  };
}

function createDomEnv(options = {}) {
  const sample = makeSampleQData(options);
  const store = new Map(Object.entries(options.storage || {}));
  const listeners = new Map();
  const openedUrls = [];
  const clipboardWrites = [];
  const toasts = [];
  const activeTimers = new Set();
  let coarsePointer = !!options.coarsePointer;
  let prefersDark = !!options.prefersDark;
  const darkMediaListeners = [];
  const resizeObservers = [];
  let shareImpl = options.shareImpl || null;
  let canShareImpl = options.canShareImpl || null;
  let toBlobImpl = options.toBlobImpl || (async () => new Blob(["png"], { type: "image/png" }));
  let toBlobCalls = 0;

  const trackedSetTimeout = (fn, ms) => {
    const id = setTimeout(() => {
      activeTimers.delete(id);
      fn();
    }, ms);
    activeTimers.add(id);
    return id;
  };
  const trackedClearTimeout = (id) => {
    activeTimers.delete(id);
    clearTimeout(id);
  };

  class MockClassList {
    constructor(el) { this.el = el; this._set = new Set(); }
    syncFromStr(s) {
      this._set = new Set(String(s || "").split(/\s+/).filter(Boolean));
    }
    _commit() {
      const next = Array.from(this._set).join(" ");
      this.el._className = next;
      if (next || Object.prototype.hasOwnProperty.call(this.el.attributes, "class")) {
        this.el.attributes.class = next;
      }
    }
    add(...cls) { cls.forEach((c) => c && this._set.add(c)); this._commit(); }
    remove(...cls) { cls.forEach((c) => this._set.delete(c)); this._commit(); }
    toggle(c, force) {
      if (force === true) this.add(c);
      else if (force === false) this.remove(c);
      else if (this._set.has(c)) this.remove(c);
      else this.add(c);
      return this.contains(c);
    }
    contains(c) { return this._set.has(c); }
  }

  function parseAttrs(attrStr) {
    const attrs = {};
    const rx = /([a-zA-Z0-9_-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g;
    let m;
    while ((m = rx.exec(attrStr || "")) !== null) {
      attrs[m[1]] = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : "");
    }
    return attrs;
  }

  function decodeHtmlText(s) {
    return String(s).replace(/&(lt|gt|quot|#39|amp);/g, (_, ent) => (
      { lt: "<", gt: ">", quot: '"', "#39": "'", amp: "&" }[ent]
    ));
  }

  function appendChildNode(parent, child) {
    if (!child) return child;
    if (child.nodeType === 11) {
      const moved = child.childNodes.slice();
      child.childNodes = [];
      child.children = [];
      for (const n of moved) appendChildNode(parent, n);
      return child;
    }
    if (child.parentNode && typeof child.remove === "function") child.remove();
    child.parentNode = parent;
    parent.childNodes.push(child);
    if (child.nodeType === 1) {
      parent.children.push(child);
      if (parent.tagName === "SELECT" && child.tagName === "OPTION" && parent._value === "") {
        parent._value = child._value;
      }
    }
    return child;
  }

  function queryAllDescendants(root, sel) {
    const res = [];
    const walk = (n) => {
      const kids = n.children || [];
      for (const c of kids) {
        if (!c || c.nodeType !== 1 || typeof c.matches !== "function") continue;
        if (c.matches(sel)) res.push(c);
        walk(c);
      }
    };
    walk(root);
    return res;
  }

  class MockTextNode {
    constructor(text) {
      this.nodeType = 3;
      this.nodeName = "#text";
      this.parentNode = null;
      this._textContent = String(text == null ? "" : text);
    }
    get textContent() { return this._textContent; }
    set textContent(v) { this._textContent = String(v == null ? "" : v); }
    get nodeValue() { return this._textContent; }
    set nodeValue(v) { this._textContent = String(v == null ? "" : v); }
    remove() {
      if (!this.parentNode) return;
      this.parentNode.childNodes = this.parentNode.childNodes.filter((c) => c !== this);
      this.parentNode = null;
    }
  }

  class MockFragment {
    constructor() {
      this.nodeType = 11;
      this.nodeName = "#document-fragment";
      this.children = [];
      this.childNodes = [];
      this.parentNode = null;
    }
    get textContent() { return this.childNodes.map((c) => c.textContent).join(""); }
    appendChild(child) { return appendChildNode(this, child); }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    querySelectorAll(sel) { return queryAllDescendants(this, sel); }
  }

  const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);

  class MockElement {
    constructor(tag, id = "") {
      this.nodeType = 1;
      this.tagName = String(tag || "div").toUpperCase();
      this.nodeName = this.tagName;
      this.id = id;
      this.children = [];
      this.childNodes = [];
      this.parentNode = null;
      this.attributes = {};
      this._dataset = {};
      this.dataset = new Proxy(this._dataset, {
        set: (target, prop, val) => {
          const str = String(val);
          target[prop] = str;
          if (typeof prop === "string") {
            this.attributes["data-" + prop.replace(/[A-Z]/g, (ch) => "-" + ch.toLowerCase())] = str;
          }
          return true;
        },
        deleteProperty: (target, prop) => {
          delete target[prop];
          if (typeof prop === "string") {
            delete this.attributes["data-" + prop.replace(/[A-Z]/g, (ch) => "-" + ch.toLowerCase())];
          }
          return true;
        }
      });
      this.classList = new MockClassList(this);
      this._className = "";
      this._styleMap = new Map();
      this._styleBg = "";
      const self = this;
      this.style = {
        setProperty: (k, v) => { self._styleMap.set(k, String(v)); },
        getPropertyValue: (k) => self._styleMap.get(k) || "",
        cssText: "",
        set background(v) {
          const s = String(v == null ? "" : v).trim();
          const hm = s.match(/^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
          self._styleBg = hm
            ? `rgb(${parseInt(hm[1], 16)}, ${parseInt(hm[2], 16)}, ${parseInt(hm[3], 16)})`
            : s;
        },
        get background() { return self._styleBg; }
      };
      this._listeners = new Map();
      this._textContent = "";
      this._value = "";
      this.checked = false;
      this.disabled = false;
      this.hidden = false;
      this.min = "1";
      this.max = "300";
      this.clientWidth = 1080;
      this.clientHeight = 1920;
      this.offsetHeight = 1920;
      this.offsetWidth = 1080;
      this.scrollTop = 0;
      this.files = [];
      if (id) byId.set(id, this);
    }
    set className(v) {
      this._className = String(v || "");
      this.classList.syncFromStr(this._className);
      if (this._className || Object.prototype.hasOwnProperty.call(this.attributes, "class")) {
        this.attributes.class = this._className;
      }
    }
    get className() { return this._className; }
    set value(v) { this._value = String(v == null ? "" : v); }
    get value() { return this._value; }
    set type(v) { this.attributes.type = String(v == null ? "" : v); }
    get type() { return this.attributes.type || ""; }
    set textContent(v) {
      for (const ch of this.childNodes) ch.parentNode = null;
      const str = String(v == null ? "" : v);
      this._textContent = str;
      this.children = [];
      this.childNodes = [];
      if (str !== "") {
        const tn = new MockTextNode(str);
        tn.parentNode = this;
        this.childNodes.push(tn);
      }
      if (this.id === "toast" && str) toasts.push(str);
    }
    get textContent() {
      if (!this.childNodes.length) return this._textContent;
      return this.childNodes.map((c) => c.textContent).join("");
    }
    get scrollWidth() { return 640; }
    get scrollHeight() {
      if (this.classList.contains("c-stack")) {
        let card = this;
        while (card && !card.classList.contains("card")) card = card.parentNode;
        const arSz = parseFloat((card && card.style.getPropertyValue("--arabic-size")) || "92") || 92;
        const trSz = parseFloat((card && card.style.getPropertyValue("--meal-size")) || "52") || 52;
        const arEl = this.querySelector(".c-arabic");
        const meEl = this.querySelector(".c-meal");
        const arLen = arEl ? arEl.textContent.length : 0;
        const meLen = meEl ? meEl.textContent.length : 0;
        return Math.round(180 + arLen * (arSz / 92) * 3.5 + meLen * (trSz / 52) * 3.0);
      }
      return 300;
    }
    set innerHTML(html) {
      for (const ch of this.childNodes) ch.parentNode = null;
      this.children = [];
      this.childNodes = [];
      this._textContent = "";
      const raw = String(html || "");
      if (!raw) {
        if (this.tagName === "SELECT") this._value = "";
        return;
      }
      const stack = [this];
      const tokRx = /<\/?([a-zA-Z0-9-]+)([^>]*)>|([^<]+)/g;
      let m;
      while ((m = tokRx.exec(raw)) !== null) {
        if (m[3]) {
          stack[stack.length - 1].appendChild(new MockTextNode(decodeHtmlText(m[3])));
        } else if (m[0].startsWith("</")) {
          if (stack.length > 1) stack.pop();
        } else {
          const tag = m[1];
          const attrs = parseAttrs(m[2]);
          const el = new MockElement(tag, attrs.id || "");
          Object.keys(attrs).forEach((k) => {
            el.setAttribute(k, attrs[k]);
          });
          stack[stack.length - 1].appendChild(el);
          if (!/\/>\s*$/.test(m[0]) && !VOID_TAGS.has(tag.toLowerCase())) {
            stack.push(el);
          }
        }
      }
      if (this.tagName === "SELECT") {
        this._value = this.children.length ? this.children[0]._value : "";
      }
    }
    get innerHTML() { return ""; }
    appendChild(child) { return appendChildNode(this, child); }
    remove() {
      if (!this.parentNode) return;
      this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
      this.parentNode.childNodes = this.parentNode.childNodes.filter((c) => c !== this);
      this.parentNode = null;
    }
    setAttribute(k, v) {
      const str = String(v);
      this.attributes[k] = str;
      if (k === "class") this.className = str;
      if (k === "id") this.id = str;
      if (k === "value") this._value = str;
      if (k === "hidden") this.hidden = true;
      if (k === "disabled") this.disabled = true;
      if (k === "checked") this.checked = true;
      if (k.startsWith("data-")) {
        const dk = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this._dataset[dk] = str;
      }
    }
    removeAttribute(k) {
      delete this.attributes[k];
      if (k === "class") this.className = "";
      if (k === "hidden") this.hidden = false;
      if (k === "disabled") this.disabled = false;
      if (k === "checked") this.checked = false;
      if (k.startsWith("data-")) {
        const dk = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        delete this._dataset[dk];
      }
    }
    getAttribute(k) {
      if (k === "class" && this._className) return this._className;
      if (k === "id" && this.id) return this.id;
      return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
    }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    dispatchEvent(evt) {
      const bubbleDefault = evt.type === "click" || evt.type === "dblclick" || evt.type === "input" || evt.type === "change" || evt.type === "keydown" || evt.type.startsWith("pointer") || evt.type.startsWith("touch");
      const e = Object.assign({
        target: this,
        currentTarget: this,
        bubbles: bubbleDefault,
        cancelable: true,
        _stopped: false,
        preventDefault() {},
        stopPropagation() { this._stopped = true; }
      }, evt);
      if (!e.target) e.target = this;
      let cur = this;
      while (cur) {
        e.currentTarget = cur;
        const list = cur._listeners.get(e.type) || [];
        for (const fn of list) fn.call(cur, e);
        if (!e.bubbles || e._stopped) break;
        cur = cur.parentNode;
      }
      if (e.bubbles && !e._stopped) {
        e.currentTarget = doc;
        doc.dispatchEvent(e);
      }
    }
    click() { if (this.disabled) return; this.dispatchEvent({ type: "click" }); }
    focus() { doc.activeElement = this; this.dispatchEvent({ type: "focus" }); }
    blur() { if (doc.activeElement === this) doc.activeElement = null; this.dispatchEvent({ type: "blur" }); }
    select() {}
    scrollIntoView() {}
    setPointerCapture() {}
    getBoundingClientRect() { return { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 }; }
    matches(sel) {
      return sel.split(",").some((part) => {
        const s = part.trim();
        if (!s) return false;
        const chunks = s.match(/(?:[^\s\[]+|\[[^\]]*\])+/g) || [];
        if (!chunks.length) return false;
        const last = chunks[chunks.length - 1];
        if (!matchSimple(this, last)) return false;
        if (chunks.length === 1) return true;
        let p = this.parentNode;
        let idx = chunks.length - 2;
        while (p && idx >= 0) {
          if (p.nodeType === 1 && matchSimple(p, chunks[idx])) idx--;
          p = p.parentNode;
        }
        return idx < 0;
      });
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.nodeType === 1 && typeof cur.matches === "function" && cur.matches(sel)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
    querySelectorAll(sel) { return queryAllDescendants(this, sel); }
  }

  function matchSimple(el, s) {
    if (!el || el.nodeType !== 1) return false;
    let rem = s;
    const tagM = rem.match(/^([a-zA-Z][a-zA-Z0-9]*|\*)/);
    if (tagM) {
      if (tagM[1] !== "*" && el.tagName !== tagM[1].toUpperCase()) return false;
      rem = rem.slice(tagM[0].length);
    }
    while (rem.length) {
      if (rem[0] === "#") {
        const idM = rem.match(/^#([a-zA-Z0-9_-]+)/);
        if (!idM || el.id !== idM[1]) return false;
        rem = rem.slice(idM[0].length);
      } else if (rem[0] === ".") {
        const cm = rem.match(/^\.([a-zA-Z0-9_-]+)/);
        if (!cm || !el.classList.contains(cm[1])) return false;
        rem = rem.slice(cm[0].length);
      } else if (rem[0] === "[") {
        const am = rem.match(/^\[([a-zA-Z0-9_-]+)(?:=(?:"([^"]*)"|'([^']*)'))?\]/);
        if (!am) return false;
        const val = el.getAttribute(am[1]);
        if (val == null) return false;
        const expected = am[2] !== undefined ? am[2] : am[3];
        if (expected !== undefined && val !== expected) return false;
        rem = rem.slice(am[0].length);
      } else {
        return false;
      }
    }
    return true;
  }

  const byId = new Map();
  const rootEl = new MockElement("html");
  const headEl = new MockElement("head");
  const bodyEl = new MockElement("body");
  rootEl.appendChild(headEl);
  rootEl.appendChild(bodyEl);

  const selectIds = new Set(["ayahStart", "ayahEnd", "mealSelect", "themeSelect"]);
  const ids = [
    "qdata", "stage", "cardsRow", "sureInput", "sureList", "ayahStart", "ayahEnd",
    "ayahStartInput", "ayahEndInput", "fSource", "fArabic", "fMeal",
    "arRange", "trRange", "srcRange", "authorRange", "pageRange", "besRange", "tightRange",
    "arVal", "trVal", "srcVal", "authorVal", "pageVal",
    "arNum", "trNum", "srcNum", "authorNum", "pageNum", "besNum", "tightNum",
    "autoFit", "besmeleTgl", "spreadTgl", "compactTgl", "mealJustify", "mealJustFit", "arJustify",
    "toast", "mealSelect", "mealCount", "mealNote", "colorSel", "sizeSel",
    "bgSwatches", "inkSwatches", "srcInkSwatches", "besAuto", "authorAuto",
    "arFontSeg", "mealFontSeg", "frameSeg", "splitSeg", "arTextSeg", "arFontUpload", "arFontFile", "mealItalic",
    "settingsOverlay", "settingsBtn", "settingsClose", "settingsBg",
    "shareBtn", "themeSelect", "themeIcon",
    "diceBtn", "prevBtn", "nextBtn", "editBtn",
    "randDays", "randInfo", "randClear",
    "modal", "modalTitle", "modalSub", "exportStatus", "exportStatusText", "exportRetry",
    "resultImgs", "mCopy", "mDownload", "modalClose", "saveHint",
    "mealModal", "mealModalSub", "mealEdits", "mealModalClose", "mealDone", "mealRevertAll"
  ];
  ids.forEach((id) => {
    const tag = selectIds.has(id) ? "select"
      : (id.includes("Input") || id.includes("Num") || id.includes("Range") || id === "randDays") ? "input" : "div";
    const el = new MockElement(tag, id);
    bodyEl.appendChild(el);
  });

  byId.get("qdata")._textContent = JSON.stringify(sample.qdata);
  byId.get("stage").clientWidth = 800;
  byId.get("stage").clientHeight = 1200;
  byId.get("stage").appendChild(byId.get("cardsRow"));
  const settingsPanel = new MockElement("div");
  settingsPanel.className = "settings-panel";
  byId.get("settingsOverlay").appendChild(settingsPanel);

  byId.get("frameSeg").innerHTML = '<button data-frame="none"></button><button data-frame="simple"></button><button data-frame="ornate"></button>';
  byId.get("splitSeg").innerHTML = '<button data-split="auto"></button><button data-split="off"></button><button data-split="on"></button>';
  byId.get("arTextSeg").innerHTML = '<button data-artext="simple"></button><button data-artext="uthmani"></button>';
  byId.get("themeSelect").innerHTML = '<option value="sistem">Sistem</option><option value="acik">Gündüz</option><option value="koyu">Gece</option><option value="mavi">Mavi</option><option value="okyanus">Okyanus</option><option value="kagit">Kâğıt</option><option value="karsitlik">Yüksek karşıtlık</option>';
  byId.get("autoFit").checked = true;
  byId.get("spreadTgl").checked = true;
  byId.get("besmeleTgl").checked = true;
  byId.get("mealJustFit").checked = true;

  const modalEl = byId.get("modal");
  ["whatsapp", "telegram", "instagram", "x", "facebook", "more"].forEach((p) => {
    const b = new MockElement("button");
    b.setAttribute("data-share", p);
    modalEl.appendChild(b);
  });
  modalEl.appendChild(byId.get("mCopy"));
  modalEl.appendChild(byId.get("mDownload"));
  modalEl.appendChild(byId.get("exportRetry"));

  const doc = {
    documentElement: rootEl,
    head: headEl,
    body: bodyEl,
    activeElement: null,
    visibilityState: "visible",
    fonts: { ready: Promise.resolve(), load: () => Promise.resolve() },
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => new MockElement(tag),
    createTextNode: (t) => new MockTextNode(t),
    createDocumentFragment: () => new MockFragment(),
    createRange: () => ({ selectNodeContents() {}, getClientRects: () => [] }),
    querySelector: (sel) => rootEl.querySelector(sel),
    querySelectorAll: (sel) => rootEl.querySelectorAll(sel),
    addEventListener: (type, fn) => {
      if (!listeners.has("doc:" + type)) listeners.set("doc:" + type, []);
      listeners.get("doc:" + type).push(fn);
    },
    dispatchEvent: (evt) => {
      for (const fn of listeners.get("doc:" + evt.type) || []) fn(evt);
    }
  };

  let fetchCalls = [];
  const defaultFetch = options.fetchImpl || (async (url) => {
    fetchCalls.push(url);
    if (url === "ar/simple.json") return { ok: true, status: 200, json: async () => ({ ar: sample.arSimple }) };
    if (url === "meals/index.json") return { ok: true, status: 200, json: async () => sample.qdata.catalog };
    const m = url.match(/^meals\/([^/.]+)\.json$/);
    if (m && sample.remoteMeals[m[1]]) return { ok: true, status: 200, json: async () => sample.remoteMeals[m[1]] };
    return { ok: false, status: 404 };
  });

  const sandbox = {
    document: doc,
    console,
    Math,
    Date,
    JSON,
    Promise,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    parseInt,
    parseFloat,
    isFinite,
    setTimeout: trackedSetTimeout,
    clearTimeout: trackedClearTimeout,
    Blob: typeof Blob !== "undefined" ? Blob : function MockBlob(parts, opts) { this.parts = parts; this.type = opts && opts.type; },
    File: typeof File !== "undefined" ? File : function MockFile(parts, name, opts) { this.parts = parts; this.name = name; this.type = opts && opts.type; },
    URL: {
      createObjectURL: () => "blob:mock-" + Math.random(),
      revokeObjectURL: () => {}
    },
    Image: function MockImage() { this.decode = () => Promise.resolve(); },
    ClipboardItem: function MockClipboardItem(data) { this.data = data; },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: (k) => { store.delete(k); }
    },
    fetch: (url) => defaultFetch(url),
    matchMedia: (q) => {
      if (q.includes("prefers-color-scheme: dark")) {
        return {
          matches: prefersDark,
          addEventListener: (ev, fn) => { if (ev === "change") darkMediaListeners.push(fn); }
        };
      }
      return { matches: q.includes("pointer: coarse") ? coarsePointer : false };
    },
    ResizeObserver: function MockResizeObserver(cb) {
      this.observe = (target) => { resizeObservers.push({ cb, target }); };
      this.disconnect = () => {};
    },
    getComputedStyle: (el) => {
      if (el.classList && el.classList.contains("card-inner")) {
        return { paddingTop: "292", paddingBottom: "300", paddingLeft: "150", paddingRight: "150" };
      }
      return {
        fontSize: "40",
        getPropertyValue: (k) => (el.style ? el.style.getPropertyValue(k) : "")
      };
    },
    navigator: {
      maxTouchPoints: coarsePointer ? 5 : 0,
      canShare: (arg) => (canShareImpl ? canShareImpl(arg) : !!(arg && arg.files && arg.files.length)),
      share: (arg) => (shareImpl ? shareImpl(arg) : Promise.resolve()),
      clipboard: {
        write: async (items) => { clipboardWrites.push(items); }
      }
    },
    htmlToImage: {
      toBlob: async (el, opts) => {
        toBlobCalls++;
        return toBlobImpl(el, opts, toBlobCalls);
      }
    },
    Capacitor: options.capacitor || null,
    open: (url) => { openedUrls.push(url); return {}; },
    scrollTo: () => {},
    innerWidth: coarsePointer ? 375 : 1280,
    addEventListener: (type, fn) => {
      if (!listeners.has("win:" + type)) listeners.set("win:" + type, []);
      listeners.get("win:" + type).push(fn);
    },
    dispatchEvent: (evt) => {
      for (const fn of listeners.get("win:" + evt.type) || []) fn(evt);
    }
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  const scripts = [...SRC_HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.ok(scripts.length >= 1, "Uygulama script bloğu bulunmalı");
  const rawScript = scripts[scripts.length - 1][1].replace("/* @@CORE_JS@@ */", () => CORE_JS);

  vm.createContext(sandbox);
  vm.runInContext(rawScript, sandbox);

  return {
    sandbox,
    doc,
    byId,
    store,
    toasts,
    openedUrls,
    clipboardWrites,
    fetchCalls,
    getToBlobCalls: () => toBlobCalls,
    setToBlobImpl: (fn) => { toBlobImpl = fn; },
    setCoarsePointer: (v) => {
      coarsePointer = !!v;
      sandbox.navigator.maxTouchPoints = v ? 5 : 0;
      sandbox.innerWidth = v ? 375 : 1280;
    },
    setPrefersDark: (v) => {
      prefersDark = !!v;
      darkMediaListeners.forEach((fn) => fn({ matches: prefersDark }));
    },
    triggerResizeObserver: () => {
      resizeObservers.forEach((o) => o.cb([{ target: o.target }]));
    },
    setShareImpl: (fn) => { shareImpl = fn; },
    setCanShareImpl: (fn) => { canShareImpl = fn; },
    cleanup: () => {
      for (const id of activeTimers) clearTimeout(id);
      activeTimers.clear();
    },
    async flush(turns = 12) {
      for (let i = 0; i < turns; i++) await Promise.resolve();
      // Mikro görev sayısına bağlı kalma: kalan zincir de bitsin (450 ms'lik zamanlayıcılar tetiklenmez).
      await new Promise((r) => setImmediate(r));
    }
  };
}

// ---------- 1. Saf Çekirdek Birim Testleri (atelier-core.js) ----------

test("Birleşik meâl aralığı sabit noktaya kadar genişletilir ve tekilleşir", () => {
  const counts = [7, 10];
  const merged = {
    "1:2": "A",
    "1:3": "B-C",
    "1:4": "B-C",
    "1:5": "D-E",
    "1:6": "D-E",
    "1:7": "F"
  };
  const sureCount = (s) => counts[s - 1];
  const ayahTr = (s, v) => merged[`${s}:${v}`] || `${s}:${v}`;

  assert.deepEqual(core.normalizeRange(1, 4, 4, sureCount, ayahTr), { sure: 1, a1: 3, a2: 4 });
  assert.deepEqual(core.normalizeRange(1, 4, 5, sureCount, ayahTr), { sure: 1, a1: 3, a2: 6 });
  assert.deepEqual(core.normalizeRange(1, 2, 3, sureCount, ayahTr), { sure: 1, a1: 2, a2: 4 });

  const parts = core.partitionMealGroups(1, 2, 6, sureCount, ayahTr);
  assert.deepEqual(parts, [
    { a: 2, b: 2, text: "A" },
    { a: 3, b: 4, text: "B-C" },
    { a: 5, b: 6, text: "D-E" }
  ]);
});

test("Grup adımlama birleşik grupta takılmaz ve sûre sınırlarında doğru sarar", () => {
  const counts = { 1: 7, 2: 4, 114: 6 };
  const sureCount = (s) => counts[s] || 5;
  const ayahTr = (s, v) => {
    if (s === 1 && (v === 3 || v === 4)) return "ortak-3-4";
    if (s === 1 && (v === 6 || v === 7)) return "ortak-6-7";
    if (s === 114 && (v === 5 || v === 6)) return "ortak-nas-5-6";
    return `t-${s}-${v}`;
  };

  assert.deepEqual(core.stepRef(1, 3, 4, 1, sureCount, ayahTr), { sure: 1, a1: 5, a2: 5 });
  assert.deepEqual(core.stepRef(1, 3, 4, -1, sureCount, ayahTr), { sure: 1, a1: 2, a2: 2 });
  assert.deepEqual(core.stepRef(1, 6, 7, 1, sureCount, ayahTr), { sure: 2, a1: 1, a2: 1 });
  assert.deepEqual(core.stepRef(2, 1, 1, -1, sureCount, ayahTr), { sure: 1, a1: 6, a2: 7 });
  assert.deepEqual(core.stepRef(1, 1, 1, -1, sureCount, ayahTr), { sure: 114, a1: 5, a2: 6 });
  assert.deepEqual(core.stepRef(114, 5, 6, 1, sureCount, ayahTr), { sure: 1, a1: 1, a2: 1 });
});

test("Doğrudan yazılan ayet numarası doğrulama sınırları ve tek-ayet geçişi", () => {
  // Tek ayet seçiliyken 1 -> 280 yazınca 280-286 değil 280-280 seçilir
  assert.deepEqual(core.resolveTypedAyah("start", "280", 1, 1, 286, true), { valid: true, a1: 280, a2: 280 });
  // Tek ayet seçiliyken 5 -> 2 yazınca 2-5 değil 2-2 seçilir
  assert.deepEqual(core.resolveTypedAyah("start", "2", 5, 5, 286, true), { valid: true, a1: 2, a2: 2 });
  // Çoklu aralık seçiliyken başlangıcı öne çekmek aralığı korur
  assert.deepEqual(core.resolveTypedAyah("start", "3", 1, 10, 286, false), { valid: true, a1: 3, a2: 10 });
  // Çoklu aralıkta bitişin ötesine başlangıç yazılırsa tek ayete geçer
  assert.deepEqual(core.resolveTypedAyah("start", "280", 1, 10, 286, false), { valid: true, a1: 280, a2: 280 });
  // Ters aralık: başlangıç 10 iken bitiş 5 yazılırsa 10-10'a sabitlenir
  assert.deepEqual(core.resolveTypedAyah("end", "5", 10, 12, 286, false), { valid: true, a1: 10, a2: 10 });
  // Boş, sıfır, çok büyük değerler
  assert.deepEqual(core.resolveTypedAyah("start", "", 5, 5, 7, true), { valid: false, a1: 5, a2: 5 });
  assert.deepEqual(core.resolveTypedAyah("start", "0", 5, 5, 7, true), { valid: true, a1: 1, a2: 1 });
  assert.deepEqual(core.resolveTypedAyah("end", "999", 3, 5, 7, false), { valid: true, a1: 3, a2: 7 });
});

test("Grup bölme yardımcı fonksiyonları çoklu ayet ve grup önekini bozmaz", () => {
  const [m1, m2] = core.splitMealBySentence("“3-4. Birinci cümle burada biter. İkinci cümle de burada devam eder.”");
  assert.match(m1, /^“3-4\.\s+/);
  assert.ok(!m2.includes("3-4."));
  const [a1, a2] = core.splitArabicByWaqf("آيَةٌ ٣ ﴿٣﴾ آيَةٌ ٤ ﴿٤﴾");
  assert.equal(a1, "آيَةٌ ٣ ﴿٣﴾");
  assert.equal(a2, "آيَةٌ ٤ ﴿٤﴾");
});

test("authorSize otomatik oranı, v4 göçü ve bozuk localStorage toleransı", () => {
  const sureCount = () => 286;
  assert.equal(core.computeAuthorSize(52, null), 45);
  assert.equal(core.computeAuthorSize(40, null), 35);
  assert.equal(core.computeAuthorSize(52, 28), 28);

  const corrupt = core.parseStoredState("{bozuk json", "[1,2]", sureCount);
  assert.equal(corrupt.sure, 2);
  assert.equal(corrupt.a1, 255);
  assert.equal(corrupt.a2, 255);
  assert.equal(corrupt.mealKey, "diyanetisleriyeni");
  assert.equal(corrupt.authorSize, null);

  const v4 = JSON.stringify({
    frame: "simple",
    mealKey: "elmalili",
    authorSize: 24,
    pageNumSize: 32,
    last: [18, 10, 10],
    shared: [94, 5, 6]
  });
  const migrated = core.parseStoredState(null, v4, sureCount);
  assert.equal(migrated.frame, "simple");
  assert.equal(migrated.mealKey, "elmalili");
  assert.equal(migrated.authorSize, null);
  assert.equal(migrated.pageNumSize, 32);
  assert.deepEqual([migrated.sure, migrated.a1, migrated.a2], [18, 10, 10]);

  const v4Manual = core.parseStoredState(null, JSON.stringify({ authorSize: 34 }), sureCount);
  assert.equal(v4Manual.authorSize, 34);

  const v5Manual24 = core.parseStoredState(JSON.stringify({ v: 5, authorSize: 24 }), null, sureCount);
  assert.equal(v5Manual24.authorSize, 24);
});

test("Swipe jesti yön, eşik, yatay baskınlık ve dışlama kuralları", () => {
  assert.equal(core.evalSwipeGesture({ startX: 200, startY: 100, endX: 110, endY: 105, durationMs: 180 }), 1);
  assert.equal(core.evalSwipeGesture({ startX: 100, startY: 100, endX: 190, endY: 110, durationMs: 180 }), -1);
  assert.equal(core.evalSwipeGesture({ startX: 100, startY: 100, endX: 102, endY: 100, durationMs: 80 }), 0);
  assert.equal(core.evalSwipeGesture({ startX: 100, startY: 100, endX: 180, endY: 220, durationMs: 180 }), 0);
  assert.equal(core.evalSwipeGesture({ startX: 200, startY: 100, endX: 100, endY: 100, durationMs: 180, cancelled: true }), 0);
  assert.equal(core.evalSwipeGesture({ startX: 200, startY: 100, endX: 100, endY: 100, durationMs: 180, activePointers: 2 }), 0);
  assert.equal(core.evalSwipeGesture({ startX: 200, startY: 100, endX: 100, endY: 100, durationMs: 180, excludedTarget: true }), 0);
  assert.equal(core.evalSwipeGesture({ startX: 200, startY: 100, endX: 100, endY: 100, durationMs: 180, hasSelection: true }), 0);
});

test("Export cache paralel tıklamayı tekilleştirir ve eski PNG yarışını engeller", async () => {
  let runs = 0;
  let releaseFirst;
  const cache = core.createExportCache((isStale, gen) => new Promise((resolve) => {
    runs++;
    if (runs === 1) {
      releaseFirst = () => resolve([`file-gen-${gen}`]);
    } else {
      resolve([`file-gen-${gen}`]);
    }
  }));

  const p1 = cache.prepare({ ref: [2, 255, 255], title: "2:255" });
  const p2 = cache.prepare({ ref: [2, 255, 255], title: "2:255" });
  assert.equal(p1, p2);
  await new Promise((r) => setImmediate(r)); // iş bir mikro görev sonra başlar
  assert.equal(runs, 1);

  cache.invalidate();
  releaseFirst();
  const staleRes = await p1;
  assert.equal(staleRes.status, "stale");
  assert.equal(cache.getState().status, "idle");

  const freshRes = await cache.prepare({ ref: [2, 256, 256], title: "2:256" });
  assert.equal(freshRes.status, "ready");
  assert.deepEqual(freshRes.files, ["file-gen-1"]);
});

// ---------- 2. Gerçek Kaynak VM Entegrasyon Testleri (gunun-ayeti-atolyesi.src.html) ----------

test("VM: İlk açılış deterministik 2:255 + diyanetisleriyeni ile başlar, rastgele çalışmaz", async (t) => {
  const env = createDomEnv();
  t.after(() => env.cleanup());
  await env.flush();

  assert.equal(env.byId.get("ayahStartInput").value, "255");
  assert.equal(env.byId.get("ayahEndInput").value, "255");
  assert.equal(env.byId.get("mealSelect").value, "diyanetisleriyeni");
  const card = env.byId.get("cardsRow").children[0];
  assert.ok(card.querySelector(".c-source").textContent.includes("255"));
  assert.ok(card.querySelector(".c-meal").textContent.includes("Yeni 2:255"));
  assert.equal(card.querySelector(".c-author").textContent, "Diyanet İşleri Meali (Yeni)");

  env.byId.get("diceBtn").click();
  await env.flush();
  const saved = JSON.parse(env.store.get("gunun-ayeti-atolyesi.v5"));
  assert.ok(Array.isArray(saved.last));
});

test("VM: İlk açılışta default meâl çevrimdışıysa açıklamalı fallback, online olunca güncelleme", async (t) => {
  let online = false;
  const sample = makeSampleQData();
  const env = createDomEnv({
    fetchImpl: async (url) => {
      if (url === "ar/simple.json") return { ok: true, status: 200, json: async () => ({ ar: sample.arSimple }) };
      if (url === "meals/index.json") return { ok: true, status: 200, json: async () => sample.qdata.catalog };
      if (url === "meals/diyanetisleriyeni.json") {
        if (!online) throw new Error("offline");
        return { ok: true, status: 200, json: async () => sample.remoteMeals.diyanetisleriyeni };
      }
      return { ok: false, status: 404 };
    }
  });
  t.after(() => env.cleanup());
  await env.flush();

  const savedOffline = JSON.parse(env.store.get("gunun-ayeti-atolyesi.v5"));
  assert.equal(savedOffline.mealKey, "diyanetisleriyeni");
  const card = env.byId.get("cardsRow").children[0];
  assert.ok(card.querySelector(".c-author").textContent.includes("çevrimdışı"));
  assert.ok(card.querySelector(".c-meal").textContent.includes("Diyanet 2:255"));

  online = true;
  env.sandbox.dispatchEvent({ type: "online" });
  await env.flush(20);
  const updatedCard = env.byId.get("cardsRow").children[0];
  assert.equal(updatedCard.querySelector(".c-author").textContent, "Diyanet İşleri Meali (Yeni)");
  assert.ok(updatedCard.querySelector(".c-meal").textContent.includes("Yeni 2:255"));
});

test("VM: Birleşik meâl aralığı normalizasyonu, çoklu kartta grup bütünlüğü ve Diyanet fallback", async (t) => {
  const env = createDomEnv();
  t.after(() => env.cleanup());
  await env.flush();

  env.byId.get("sureInput").value = "1";
  env.byId.get("sureInput").dispatchEvent({ type: "keydown", key: "Enter" });
  await env.flush();

  env.byId.get("ayahStartInput").value = "4";
  env.byId.get("ayahStartInput").dispatchEvent({ type: "keydown", key: "Enter" });
  await env.flush();

  assert.equal(env.byId.get("ayahStartInput").value, "3");
  assert.equal(env.byId.get("ayahEndInput").value, "4");
  assert.equal(env.byId.get("ayahStart").value, "3");
  assert.equal(env.byId.get("ayahEnd").value, "4");
  const card = env.byId.get("cardsRow").children[0];
  assert.equal(card.querySelector(".c-source").textContent, "1-Fâtiha Sûresi: 3-4");
  assert.ok(card.querySelector(".c-arabic").textContent.includes("﴿٣﴾"));
  assert.ok(card.querySelector(".c-arabic").textContent.includes("﴿٤﴾"));

  const splitOnBtn = env.byId.get("splitSeg").querySelector('[data-split="on"]');
  splitOnBtn.click();
  await env.flush();
  const cards = env.byId.get("cardsRow").children;
  assert.equal(cards.length, 2);
  assert.equal(cards[0].querySelector(".c-source").textContent, "1-Fâtiha Sûresi: 3-4");
  assert.equal(cards[1].querySelector(".c-source").textContent, "1-Fâtiha Sûresi: 3-4");

  env.byId.get("mealSelect").value = "kuranyolu";
  env.byId.get("mealSelect").dispatchEvent({ type: "change" });
  await env.flush();
  assert.equal(env.byId.get("ayahStartInput").value, "2");
  assert.equal(env.byId.get("ayahEndInput").value, "4");

  env.byId.get("ayahStartInput").value = "5";
  env.byId.get("ayahStartInput").dispatchEvent({ type: "keydown", key: "Enter" });
  await env.flush();
  const fbCard = env.byId.get("cardsRow").children[0];
  assert.ok(fbCard.querySelector(".c-meal").textContent.includes("Diyanet 1:5"));
  assert.ok(fbCard.querySelector(".c-author").textContent.includes("eksik ayetlerde Diyanet"));
});

test("VM: Panoda yatay swipe grup atlar, masaüstü click ve hariç tutulan hedefler ayeti değiştirmez", async (t) => {
  const env = createDomEnv();
  t.after(() => env.cleanup());
  await env.flush();

  env.byId.get("sureInput").value = "1";
  env.byId.get("sureInput").dispatchEvent({ type: "keydown", key: "Enter" });
  env.byId.get("ayahStartInput").value = "3";
  env.byId.get("ayahStartInput").dispatchEvent({ type: "keydown", key: "Enter" });
  await env.flush();
  assert.equal(env.byId.get("ayahStartInput").value, "3");
  assert.equal(env.byId.get("ayahEndInput").value, "4");

  const stage = env.byId.get("stage");
  stage.dispatchEvent({ type: "pointerdown", pointerId: 1, button: 0, clientX: 300, clientY: 200, target: stage });
  stage.dispatchEvent({ type: "pointermove", pointerId: 1, clientX: 200, clientY: 205, target: stage });
  stage.dispatchEvent({ type: "pointerup", pointerId: 1, clientX: 180, clientY: 205, target: stage });
  await env.flush();
  assert.equal(env.byId.get("ayahStartInput").value, "5");

  stage.dispatchEvent({ type: "pointerdown", pointerId: 2, button: 0, clientX: 200, clientY: 200, target: stage });
  stage.dispatchEvent({ type: "pointerup", pointerId: 2, clientX: 201, clientY: 200, target: stage });
  await env.flush();
  assert.equal(env.byId.get("ayahStartInput").value, "5");

  const rz = env.byId.get("cardsRow").children[0].querySelector(".rz");
  stage.dispatchEvent({ type: "pointerdown", pointerId: 3, button: 0, clientX: 300, clientY: 200, target: rz });
  stage.dispatchEvent({ type: "pointerup", pointerId: 3, clientX: 100, clientY: 200, target: rz });
  await env.flush();
  assert.equal(env.byId.get("ayahStartInput").value, "5");
});

test("VM: Yenileme sonrası meâl editleri, kart renk/boyut/manuel metin/seçili kart ve last önceliği geri yüklenir", async (t) => {
  const env1 = createDomEnv();
  t.after(() => env1.cleanup());
  await env1.flush();

  env1.byId.get("sureInput").value = "1";
  env1.byId.get("sureInput").dispatchEvent({ type: "keydown", key: "Enter" });
  env1.byId.get("ayahStartInput").value = "2";
  env1.byId.get("ayahStartInput").dispatchEvent({ type: "keydown", key: "Enter" });
  env1.byId.get("ayahEndInput").value = "4";
  env1.byId.get("ayahEndInput").dispatchEvent({ type: "keydown", key: "Enter" });
  env1.byId.get("splitSeg").querySelector('[data-split="on"]').click();
  await env1.flush();

  const cards = env1.byId.get("cardsRow").children;
  assert.equal(cards.length, 2);
  cards[1].click();
  env1.byId.get("fSource").value = "Özel Başlık";
  env1.byId.get("fSource").dispatchEvent({ type: "input" });
  env1.byId.get("arNum").value = "66";
  env1.byId.get("arNum").dispatchEvent({ type: "input" });
  env1.byId.get("authorNum").value = "31";
  env1.byId.get("authorNum").dispatchEvent({ type: "input" });
  env1.byId.get("pageNum").value = "35";
  env1.byId.get("pageNum").dispatchEvent({ type: "input" });

  env1.byId.get("editBtn").click();
  const ta = env1.byId.get("mealEdits").querySelector("textarea");
  ta.value = "Elle düzenlenmiş 2. ayet meâli.";
  ta.dispatchEvent({ type: "input" });
  env1.byId.get("mealDone").click();
  await env1.flush();

  const persisted = Object.fromEntries(env1.store.entries());
  const parsedV5 = JSON.parse(persisted["gunun-ayeti-atolyesi.v5"]);
  parsedV5.shared = [114, 1, 1];
  persisted["gunun-ayeti-atolyesi.v5"] = JSON.stringify(parsedV5);

  const env2 = createDomEnv({ storage: persisted });
  t.after(() => env2.cleanup());
  await env2.flush();

  assert.equal(env2.byId.get("ayahStartInput").value, "2");
  assert.equal(env2.byId.get("ayahEndInput").value, "4");
  const cards2 = env2.byId.get("cardsRow").children;
  assert.equal(cards2.length, 2);
  assert.ok(cards2[1].classList.contains("sel"));
  assert.equal(cards2[1].querySelector(".c-source").textContent, "Özel Başlık");
  assert.equal(cards2[1].style.getPropertyValue("--arabic-size"), "66px");
  assert.equal(cards2[1].style.getPropertyValue("--author-size"), "31px");
  assert.equal(cards2[1].style.getPropertyValue("--page-size"), "35px");
  assert.ok(cards2[0].querySelector(".c-meal").textContent.includes("Elle düzenlenmiş 2. ayet meâli"));
  assert.equal(env2.byId.get("authorAuto").disabled, false);

  env2.byId.get("authorAuto").click();
  assert.equal(env2.byId.get("authorAuto").disabled, true);
  assert.notEqual(cards2[1].style.getPropertyValue("--author-size"), "31px");
});

test("VM: Paylaş modalı hemen açılır, çift 2x render yoktur, mobilde tüm düğmeler yerel Web Share kullanır", async (t) => {
  let resolveRender;
  const shareCalls = [];
  const env = createDomEnv({
    coarsePointer: true,
    toBlobImpl: () => new Promise((res) => { resolveRender = res; }),
    shareImpl: (payload) => {
      shareCalls.push(payload);
      return Promise.reject(Object.assign(new Error("cancelled"), { name: "AbortError" }));
    }
  });
  t.after(() => env.cleanup());
  await env.flush();

  env.byId.get("shareBtn").click();
  assert.ok(env.byId.get("modal").classList.contains("open"));
  const waBtn = env.byId.get("modal").querySelector('[data-share="whatsapp"]');
  assert.equal(waBtn.disabled, true);
  await env.flush(8);
  assert.equal(env.getToBlobCalls(), 1);

  env.byId.get("shareBtn").click();
  await env.flush(8);
  assert.equal(env.getToBlobCalls(), 1);

  resolveRender(new env.sandbox.Blob(["png"], { type: "image/png" }));
  await env.flush(8);
  assert.equal(waBtn.disabled, false);

  waBtn.click();
  await env.flush(8);
  assert.equal(shareCalls.length, 1);
  assert.equal(env.openedUrls.length, 0);
  assert.equal(env.store.get("gunun-ayeti-atolyesi.paylasilan.v1"), undefined);

  env.setShareImpl((payload) => { shareCalls.push(payload); return Promise.resolve(); });
  waBtn.click();
  await env.flush(8);
  assert.equal(shareCalls.length, 2);
  const rh = JSON.parse(env.store.get("gunun-ayeti-atolyesi.paylasilan.v1"));
  assert.ok(rh["2:255"]);
});

test("VM: Render hatasında yeniden dene yolu çalışır ve stale PNG paylaşılmaz", async (t) => {
  let failNext = true;
  let delayedRes;
  const shareCalls = [];
  const env = createDomEnv({
    coarsePointer: true,
    toBlobImpl: async () => {
      if (failNext) throw new Error("canvas hatası");
      return new Promise((res) => { delayedRes = res; });
    },
    shareImpl: (payload) => {
      shareCalls.push(payload);
      return Promise.resolve();
    }
  });
  t.after(() => env.cleanup());
  await env.flush();

  env.byId.get("shareBtn").click();
  await env.flush(8);
  assert.equal(env.byId.get("exportRetry").hidden, false);
  assert.ok(env.byId.get("exportStatusText").textContent.includes("canvas hatası"));

  failNext = false;
  env.byId.get("exportRetry").click();
  await env.flush(8);
  const firstResolve = delayedRes;
  assert.equal(typeof firstResolve, "function");

  env.byId.get("nextBtn").click();
  firstResolve(new env.sandbox.Blob(["old"], { type: "image/png" }));
  await env.flush(8);
  const waBtn = env.byId.get("modal").querySelector('[data-share="whatsapp"]');
  assert.equal(waBtn.disabled, true);

  delayedRes(new env.sandbox.Blob(["new"], { type: "image/png" }));
  await env.flush(8);
  assert.equal(waBtn.disabled, false);
  waBtn.click();
  await env.flush(8);
  assert.equal(shareCalls.length, 1);
  assert.ok(shareCalls[0].title.includes("256"));
  const rh = JSON.parse(env.store.get("gunun-ayeti-atolyesi.paylasilan.v1"));
  assert.ok(rh["2:256"]);
  assert.equal(rh["2:255"], undefined);
});

test("PNG'ye yalnız kartta kullanılan font yüzleri gömülür", () => {
  const css = [
    "@font-face { font-family: 'Lora'; src: url(a.woff2); unicode-range: U+0000-00FF, U+0131; }",
    "@font-face { font-family: 'Lora'; src: url(b.woff2); unicode-range: U+0400-045F; }",
    "@font-face { font-family: 'Poppins'; src: url(c.woff2); }",
    "@font-face{font-family:UthmanicHafs;src:url(data:x)}"
  ].join("\n");
  const got = core.pickFontFaces(css, ["lora", "uthmanichafs"], [0x41, 0x131]);
  assert.equal(got.length, 2);
  assert.ok(got[0].includes("a.woff2") && got[1].includes("UthmanicHafs"));
});

test("Meâl göçü: mealChosen yoksa diyanet -> diyanetisleriyeni, diğer meâl ve düzenlemeler korunur", () => {
  const sureCount = () => 286;

  // v4 ve v5: mealChosen yok/false + diyanet -> INITIAL_DEFAULT_MEAL
  const v4Diyanet = core.parseStoredState(null, JSON.stringify({
    mealKey: "diyanet",
    theme: "dark",
    edits: { "diyanet|2|255": "Eski Diyanet düzenlemesi" }
  }), sureCount);
  assert.equal(v4Diyanet.mealKey, "diyanetisleriyeni");
  assert.equal(v4Diyanet.mealChosen, false);
  assert.equal(v4Diyanet.theme, "koyu");
  assert.equal(v4Diyanet.edits["diyanet|2|255"], "Eski Diyanet düzenlemesi");

  const v5Diyanet = core.parseStoredState(JSON.stringify({
    v: 5,
    mealKey: "diyanet",
    mealChosen: false,
    theme: "light",
    edits: { "diyanet|2|255": "V5 Diyanet düzenlemesi" },
    draft: { v: 1, ref: [2, 255, 255], mealKey: "diyanet", sel: 0, pages: [{ manual: true, arSize: 70, trSize: 40, srcSize: 38 }] }
  }), null, sureCount);
  assert.equal(v5Diyanet.mealKey, "diyanetisleriyeni");
  assert.equal(v5Diyanet.mealChosen, false);
  assert.equal(v5Diyanet.theme, "acik");
  assert.equal(v5Diyanet.edits["diyanet|2|255"], "V5 Diyanet düzenlemesi");
  assert.equal(core.isDraftMatch(v5Diyanet.draft, 2, 255, 255, v5Diyanet.mealKey), false);

  // mealChosen true ise diyanet korunur
  const v5Chosen = core.parseStoredState(JSON.stringify({
    v: 5,
    mealKey: "diyanet",
    mealChosen: true,
    theme: "mavi"
  }), null, sureCount);
  assert.equal(v5Chosen.mealKey, "diyanet");
  assert.equal(v5Chosen.mealChosen, true);
  assert.equal(v5Chosen.theme, "mavi");

  // Başka meâle dokunulmaz
  const v4Other = core.parseStoredState(null, JSON.stringify({ mealKey: "elmalili" }), sureCount);
  assert.equal(v4Other.mealKey, "elmalili");
  assert.equal(v4Other.mealChosen, false);
  assert.equal(v4Other.theme, "sistem");
});

test("Tema eşleme ve yakınlaştırma/pan sınırlama saf fonksiyonları", () => {
  assert.equal(core.normalizeTheme("dark"), "koyu");
  assert.equal(core.normalizeTheme("light"), "acik");
  assert.equal(core.normalizeTheme(""), "sistem");
  assert.equal(core.normalizeTheme("bilinmeyen"), "sistem");
  ["sistem", "acik", "koyu", "mavi", "okyanus", "kagit", "karsitlik"].forEach((t) => {
    assert.equal(core.normalizeTheme(t), t);
  });

  assert.equal(core.clampZoom(0.4), 1);
  assert.equal(core.clampZoom(9), 4);
  assert.equal(core.clampZoom("x"), 1);
  assert.equal(core.clampZoom(2.5), 2.5);

  const b1 = core.computePanBounds(800, 1200, 1080, 1920, 0.5, 1);
  assert.deepEqual(b1, { maxX: 0, maxY: 0 });
  const b2 = core.computePanBounds(800, 1200, 1080, 1920, 0.5, 2);
  assert.deepEqual(b2, { maxX: 140, maxY: 360 });
  assert.deepEqual(core.clampPan(999, -999, b2), { x: 140, y: -360 });

  // Pinch orta noktası sabit kalır
  const res = core.computePinchTransform({
    zoom0: 1, panX0: 0, panY0: 0, baseScale: 0.5,
    midRelX0: 80, midRelY0: -120, midRelX1: 80, midRelY1: -120,
    dist0: 100, dist1: 200,
    stageW: 800, stageH: 1200, contentW: 1080, contentH: 1920
  });
  assert.equal(res.zoom, 2);
  assert.equal(res.panX, -80);
  assert.equal(res.panY, 120);

  // Yakınlaşmışken veya pinch sonrası swipe kapalı
  assert.equal(core.evalSwipeGesture({ startX: 200, startY: 100, endX: 100, endY: 100, durationMs: 150, zoom: 1.5 }), 0);
  assert.equal(core.evalSwipeGesture({ startX: 200, startY: 100, endX: 100, endY: 100, durationMs: 150, pinched: true }), 0);
});

test("VM: Meâl göçü, mealChosen kalıcılığı ve düzenlemelerin korunması", async (t) => {
  const env1 = createDomEnv({
    storage: {
      "gunun-ayeti-atolyesi.v5": JSON.stringify({
        v: 5,
        mealKey: "diyanet",
        last: [2, 255, 255],
        edits: { "diyanet|2|255": "Eski Diyanet el yazısı" },
        draft: { v: 1, ref: [2, 255, 255], mealKey: "diyanet", sel: 0, pages: [{ manual: true, arSize: 64, trSize: 40, srcSize: 36 }] }
      })
    }
  });
  t.after(() => env1.cleanup());
  await env1.flush();

  assert.equal(env1.byId.get("mealSelect").value, "diyanetisleriyeni");
  const card = env1.byId.get("cardsRow").children[0];
  assert.ok(card.querySelector(".c-meal").textContent.includes("Yeni 2:255"));
  assert.notEqual(card.style.getPropertyValue("--arabic-size"), "64px");

  const savedAfterMigration = JSON.parse(env1.store.get("gunun-ayeti-atolyesi.v5"));
  assert.equal(savedAfterMigration.mealChosen, false);
  assert.equal(savedAfterMigration.edits["diyanet|2|255"], "Eski Diyanet el yazısı");

  // Kullanıcı mealSelect'ten diyanet seçerse mealChosen true olur ve korunur
  env1.byId.get("mealSelect").value = "diyanet";
  env1.byId.get("mealSelect").dispatchEvent({ type: "change" });
  await env1.flush();

  const savedChosen = JSON.parse(env1.store.get("gunun-ayeti-atolyesi.v5"));
  assert.equal(savedChosen.mealChosen, true);
  assert.equal(savedChosen.mealKey, "diyanet");

  const env2 = createDomEnv({ storage: Object.fromEntries(env1.store.entries()) });
  t.after(() => env2.cleanup());
  await env2.flush();
  assert.equal(env2.byId.get("mealSelect").value, "diyanet");
  assert.ok(env2.byId.get("cardsRow").children[0].querySelector(".c-meal").textContent.includes("Eski Diyanet el yazısı"));
});

test("VM: Tema eşleme, kalıcılık, sistem tercihi takibi ve kart rengi bağımsızlığı", async (t) => {
  const env = createDomEnv({
    prefersDark: false,
    storage: {
      "gunun-ayeti-atolyesi.v4": JSON.stringify({ theme: "dark" })
    }
  });
  t.after(() => env.cleanup());
  await env.flush();

  assert.equal(env.doc.documentElement.getAttribute("data-theme"), "koyu");
  assert.equal(env.byId.get("themeSelect").value, "koyu");

  env.byId.get("themeSelect").value = "okyanus";
  env.byId.get("themeSelect").dispatchEvent({ type: "change" });
  await env.flush();
  assert.equal(env.doc.documentElement.getAttribute("data-theme"), "okyanus");
  assert.equal(JSON.parse(env.store.get("gunun-ayeti-atolyesi.v5")).theme, "okyanus");
  assert.equal(env.byId.get("cardsRow").children[0].style.getPropertyValue("--card-bg"), "#F4ECE0");

  // Sistem modunda OS tercihi değişimini izler
  env.byId.get("themeSelect").value = "sistem";
  env.byId.get("themeSelect").dispatchEvent({ type: "change" });
  await env.flush();
  env.setPrefersDark(true);
  assert.equal(env.doc.documentElement.getAttribute("data-theme"), "sistem");
  assert.equal(JSON.parse(env.store.get("gunun-ayeti-atolyesi.v5")).theme, "sistem");

  // Açık kaynakta özel kurum adı geçmez
  assert.equal(/kaski/i.test(SRC_HTML), false);
  assert.equal(/kaski/i.test(CORE_JS), false);
});

test("VM: Panoda pinch yakınlaştırma, pan, çift dokunma, swipe engeli ve .rz tutamaç uyumu", async (t) => {
  const env = createDomEnv();
  t.after(() => env.cleanup());
  await env.flush();

  const stage = env.byId.get("stage");
  const cardsRow = env.byId.get("cardsRow");
  const baseScale = parseFloat(cardsRow.style.getPropertyValue("--preview-scale"));
  assert.ok(baseScale > 0 && baseScale < 1);

  // 2 parmak pinch -> 2x yakınlaştır
  stage.dispatchEvent({ type: "pointerdown", pointerId: 1, button: 0, clientX: 350, clientY: 600, target: stage });
  stage.dispatchEvent({ type: "pointerdown", pointerId: 2, button: 0, clientX: 450, clientY: 600, target: stage });
  stage.dispatchEvent({ type: "pointermove", pointerId: 1, clientX: 300, clientY: 600, target: stage });
  stage.dispatchEvent({ type: "pointermove", pointerId: 2, clientX: 500, clientY: 600, target: stage });
  stage.dispatchEvent({ type: "pointerup", pointerId: 2, clientX: 500, clientY: 600, target: stage });
  // Pinch sonrası kalan parmağı sürükleyip bırakmak swipe tetiklememeli
  stage.dispatchEvent({ type: "pointermove", pointerId: 1, clientX: 120, clientY: 600, target: stage });
  stage.dispatchEvent({ type: "pointerup", pointerId: 1, clientX: 120, clientY: 600, target: stage });
  await env.flush();

  const zoomedScale = parseFloat(cardsRow.style.getPropertyValue("--preview-scale"));
  assert.ok(Math.abs(zoomedScale - baseScale * 2) < 0.01);
  assert.ok(stage.classList.contains("zoomed"));
  assert.equal(env.byId.get("ayahStartInput").value, "255");

  // ResizeObserver zoom'u sıfırlamamalı
  env.triggerResizeObserver();
  await env.flush();
  assert.ok(stage.classList.contains("zoomed"));

  // Yakınlaşmışken yatay kaydırma pan yapar, ayet değiştirmez
  stage.dispatchEvent({ type: "pointerdown", pointerId: 3, button: 0, clientX: 400, clientY: 600, target: stage });
  stage.dispatchEvent({ type: "pointermove", pointerId: 3, clientX: 250, clientY: 560, target: stage });
  stage.dispatchEvent({ type: "pointerup", pointerId: 3, clientX: 250, clientY: 560, target: stage });
  await env.flush();
  assert.equal(env.byId.get("ayahStartInput").value, "255");
  assert.notEqual(cardsRow.style.getPropertyValue("--pan-x"), "0.0px");

  // Yakınlaşmışken .rz sürükleme güncel ölçeği kullanır
  const card = cardsRow.children[0];
  const rzBot = card.querySelector(".rz-b");
  rzBot.dispatchEvent({ type: "pointerdown", pointerId: 4, button: 0, clientX: 400, clientY: 900, target: rzBot });
  rzBot.dispatchEvent({ type: "pointermove", pointerId: 4, clientX: 400, clientY: 850, target: rzBot });
  rzBot.dispatchEvent({ type: "pointerup", pointerId: 4, clientX: 400, clientY: 850, target: rzBot });
  await env.flush();
  const hAfterRz = parseInt(card.style.getPropertyValue("--card-h"), 10);
  assert.ok(hAfterRz < 1920);
  assert.ok(stage.classList.contains("zoomed"));

  // Çift dokunma / dblclick 1x'e döndürür
  stage.dispatchEvent({ type: "dblclick", target: stage });
  await env.flush();
  assert.equal(stage.classList.contains("zoomed"), false);
  assert.equal(cardsRow.style.getPropertyValue("--pan-x"), "0.0px");

  // Tekrar yakınlaştırıp ayet değiştirince 1x'e döner
  stage.dispatchEvent({ type: "pointerdown", pointerId: 5, button: 0, clientX: 350, clientY: 600, target: stage });
  stage.dispatchEvent({ type: "pointerdown", pointerId: 6, button: 0, clientX: 450, clientY: 600, target: stage });
  stage.dispatchEvent({ type: "pointermove", pointerId: 6, clientX: 550, clientY: 600, target: stage });
  stage.dispatchEvent({ type: "pointerup", pointerId: 6, clientX: 550, clientY: 600, target: stage });
  stage.dispatchEvent({ type: "pointerup", pointerId: 5, clientX: 350, clientY: 600, target: stage });
  assert.ok(stage.classList.contains("zoomed"));
  env.byId.get("nextBtn").click();
  await env.flush();
  assert.equal(stage.classList.contains("zoomed"), false);
  assert.equal(env.byId.get("ayahStartInput").value, "256");
});

test("SW ve build/mkdata statik kontrat kontrolleri", () => {
  assert.match(SW_JS, /ayet-atolyesi-v4/);
  assert.match(SW_JS, /req\.mode === 'navigate'/);
  assert.match(MKDATA_JS, /const DEFAULT = 'diyanetisleriyeni'/);
  assert.match(BUILD_JS, /@@CORE_JS@@/);
});
