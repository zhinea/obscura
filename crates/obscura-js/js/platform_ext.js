// ===== Platform extensions =====
//
// Interfaces and members that pages feature-detect and then use. This file is
// spliced into bootstrap.js (at the PLATFORM_EXT marker, inside its closure and
// before the sweep that marks builtins native), so it runs once at snapshot
// build time.
//
// Rules kept throughout, because the engine is chosen for its small footprint:
// - Interfaces are defined once, on prototypes. Nothing here allocates per
//   page, per node or per event; every backing store (cache storage, cookie
//   store, trusted type policies, the navigation history view, media sources)
//   is created the first time script touches it.
// - Internal state lives in WeakMaps or private fields, never in string-keyed
//   properties a page could enumerate.
// - A feature the engine cannot really perform reports that the way a browser
//   does (a rejected promise with the right DOMException), not with a silent
//   success.

const _extIllegal = () => { throw new TypeError('Illegal constructor'); };
function _extBrand(map, receiver) {
  const value = map.get(receiver);
  if (value === undefined) throw new TypeError('Illegal invocation');
  return value;
}
// Gives an interface the WebIDL shape: enumerable operations and attributes on
// the prototype, a non-enumerable toStringTag, a non-enumerable global.
function _extInterface(name, ctor, options) {
  const proto = ctor.prototype;
  for (const key of Object.getOwnPropertyNames(proto)) {
    if (key === 'constructor') continue;
    const d = Object.getOwnPropertyDescriptor(proto, key);
    if (!d.configurable || d.enumerable) continue;
    d.enumerable = true;
    Object.defineProperty(proto, key, d);
  }
  Object.defineProperty(proto, Symbol.toStringTag, { value: name, configurable: true });
  if (!options || options.expose !== false) {
    Object.defineProperty(globalThis, name, { value: ctor, writable: true, enumerable: false, configurable: true });
  }
  return ctor;
}
// A WebIDL attribute on an existing prototype (or on the global object).
function _extAttribute(target, name, get, set) {
  Object.defineProperty(target, name, {
    get: _markNativeAs(get, 'function get ' + name + '() { [native code] }'),
    set: set ? _markNativeAs(set, 'function set ' + name + '() { [native code] }') : undefined,
    enumerable: true,
    configurable: true,
  });
}
// A WebIDL operation on an existing prototype (or on the global object).
function _extOperation(target, name, fn) {
  Object.defineProperty(fn, 'name', { value: name, configurable: true });
  Object.defineProperty(target, name, { value: _markNative(fn), writable: true, enumerable: true, configurable: true });
}
// Only fills gaps: a member another part of the bootstrap already provides wins.
function _extMissing(target, name) {
  for (let o = target; o; o = Object.getPrototypeOf(o)) {
    if (Object.prototype.hasOwnProperty.call(o, name)) return false;
  }
  return true;
}
function _extUsvString(value) { return String(value); }
function _extRejected(name, message) { return Promise.reject(new DOMException(message, name)); }
// Where Chrome keeps HTMLElement-only members. Until every HTML element
// inherits from HTMLElement.prototype here, Element.prototype is the object
// they actually share.
const _extHtmlProto = (function () {
  try {
    if (typeof HTMLElement === 'function' && HTMLElement !== Element
        && Element.prototype.isPrototypeOf(HTMLElement.prototype)
        && typeof HTMLDivElement === 'function' && HTMLElement.prototype.isPrototypeOf(HTMLDivElement.prototype)) {
      return HTMLElement.prototype;
    }
  } catch (_) {}
  return Element.prototype;
})();
// Navigator members go on Navigator.prototype when the navigator object has
// one, otherwise on the object itself.
const _extNavProto = (function () {
  const proto = Object.getPrototypeOf(globalThis.navigator);
  return proto && proto !== Object.prototype ? proto : globalThis.navigator;
})();

// ---- Window: small attributes and legacy operations ----

if (_extMissing(globalThis, 'isSecureContext')) {
  _extAttribute(globalThis, 'isSecureContext', function () {
    let url;
    try { url = new URL(globalThis.location.href); } catch (_) { return false; }
    if (url.protocol === 'https:' || url.protocol === 'wss:' || url.protocol === 'file:') return true;
    const host = url.hostname;
    return host === 'localhost' || host.endsWith('.localhost') || host === '[::1]' || /^127(\.\d{1,3}){3}$/.test(host);
  });
}
if (_extMissing(globalThis, 'crossOriginIsolated')) {
  _extAttribute(globalThis, 'crossOriginIsolated', function () { return false; });
}
if (_extMissing(globalThis, 'originAgentCluster')) {
  _extAttribute(globalThis, 'originAgentCluster', function () { return false; });
}
if (_extMissing(globalThis, 'clientInformation')) {
  _extAttribute(globalThis, 'clientInformation', function () { return globalThis.navigator; },
    function (value) { Object.defineProperty(globalThis, 'clientInformation', { value, writable: true, enumerable: true, configurable: true }); });
}
if (_extMissing(globalThis, 'webkitURL')) {
  Object.defineProperty(globalThis, 'webkitURL', { value: globalThis.URL, writable: true, enumerable: false, configurable: true });
}
if (_extMissing(globalThis, 'webkitRequestAnimationFrame') && typeof globalThis.requestAnimationFrame === 'function') {
  _extOperation(globalThis, 'webkitRequestAnimationFrame', function (callback) { return globalThis.requestAnimationFrame(callback); });
  _extOperation(globalThis, 'webkitCancelAnimationFrame', function (handle) { return globalThis.cancelAnimationFrame(handle); });
}
if (_extMissing(globalThis, 'status')) {
  let status = '';
  _extAttribute(globalThis, 'status', function () { return status; }, function (value) { status = String(value); });
}
if (_extMissing(globalThis, 'offscreenBuffering')) {
  _extAttribute(globalThis, 'offscreenBuffering', function () { return true; },
    function (value) { Object.defineProperty(globalThis, 'offscreenBuffering', { value, writable: true, enumerable: true, configurable: true }); });
}
// A window that cannot be moved or resized by script (a normal tab) ignores
// these, exactly as Chrome does for a tabbed window.
for (const name of ['moveTo', 'moveBy', 'resizeTo', 'resizeBy']) {
  if (_extMissing(globalThis, name)) _extOperation(globalThis, name, function (_x, _y) {});
}
for (const name of ['captureEvents', 'releaseEvents']) {
  if (_extMissing(globalThis, name)) _extOperation(globalThis, name, function () {});
}
if (_extMissing(globalThis, 'find')) {
  // window.find(): case-insensitive by default, searches the rendered text.
  _extOperation(globalThis, 'find', function (string, caseSensitive) {
    const needle = string === undefined ? '' : String(string);
    if (!needle) return false;
    const body = globalThis.document && globalThis.document.body;
    const text = body ? String(body.innerText || body.textContent || '') : '';
    return caseSensitive ? text.includes(needle) : text.toLowerCase().includes(needle.toLowerCase());
  });
}

if (typeof globalThis.BarProp === 'undefined') {
  const bars = new WeakSet();
  class BarProp {
    constructor() { _extIllegal(); }
    get visible() { if (!bars.has(this)) throw new TypeError('Illegal invocation'); return true; }
  }
  _extInterface('BarProp', BarProp);
  for (const name of ['locationbar', 'menubar', 'personalbar', 'scrollbars', 'statusbar', 'toolbar']) {
    if (!_extMissing(globalThis, name)) continue;
    let bar = null;
    _extAttribute(globalThis, name, function () {
      if (!bar) { bar = Object.create(BarProp.prototype); bars.add(bar); }
      return bar;
    }, function (value) { Object.defineProperty(globalThis, name, { value, writable: true, enumerable: true, configurable: true }); });
  }
}
if (typeof globalThis.External === 'undefined') {
  class External {
    constructor() { _extIllegal(); }
    AddSearchProvider() {}
    IsSearchProviderInstalled() {}
  }
  _extInterface('External', External);
  let external = null;
  _extAttribute(globalThis, 'external', function () { return external || (external = Object.create(External.prototype)); },
    function (value) { Object.defineProperty(globalThis, 'external', { value, writable: true, enumerable: true, configurable: true }); });
}
if (_extMissing(globalThis, 'styleMedia')) {
  class StyleMedia {
    constructor() { _extIllegal(); }
    get type() { return 'screen'; }
    matchMedium(query) { return typeof globalThis.matchMedia === 'function' ? !!globalThis.matchMedia(String(query)).matches : false; }
  }
  _extInterface('StyleMedia', StyleMedia, { expose: false });
  let media = null;
  _extAttribute(globalThis, 'styleMedia', function () { return media || (media = Object.create(StyleMedia.prototype)); });
}

// ---- Events ----

// The Event base class keeps its init members as own properties, so a
// subclass only has to add its own. `init` maps member name -> default.
function _extEvent(name, base, members, requiredInit) {
  const state = new WeakMap();
  const ctor = ({ [name]: class extends base {
    constructor(type, init) {
      if (arguments.length < 1) {
        throw new TypeError("Failed to construct '" + name + "': 1 argument required, but only 0 present.");
      }
      if (requiredInit && (init === undefined || init === null)) {
        throw new TypeError("Failed to construct '" + name + "': 2 arguments required, but only 1 present.");
      }
      super(type, init === undefined || init === null ? {} : init);
      const values = {};
      const dict = init === undefined || init === null ? {} : init;
      for (const key in members) {
        const spec = members[key];
        const given = dict[key];
        values[key] = given === undefined ? (typeof spec.default === 'function' ? spec.default() : spec.default)
          : (spec.convert ? spec.convert(given) : given);
      }
      state.set(this, values);
    }
  } })[name];
  for (const key in members) {
    Object.defineProperty(ctor.prototype, key, {
      get() { return _extBrand(state, this)[key]; },
      enumerable: true, configurable: true,
    });
  }
  _extInterface(name, ctor);
  return ctor;
}
const _extBool = { default: false, convert: Boolean };
const _extStr = { default: '', convert: String };
const _extNum = { default: 0, convert: Number };
const _extUShort = { default: 0, convert: (v) => (Number(v) & 0xffff) };
const _extULong = { default: 0, convert: (v) => (Number(v) >>> 0) };
const _extNullable = { default: null };

if (typeof globalThis.CloseEvent === 'undefined') {
  _extEvent('CloseEvent', Event, { wasClean: _extBool, code: _extUShort, reason: _extStr });
}
if (typeof globalThis.PageTransitionEvent === 'undefined') {
  _extEvent('PageTransitionEvent', Event, { persisted: _extBool });
}
if (typeof globalThis.FormDataEvent === 'undefined') {
  _extEvent('FormDataEvent', Event, { formData: { default: null, convert(value) {
    if (!(value instanceof FormData)) throw new TypeError("Failed to construct 'FormDataEvent': Failed to read the 'formData' property from 'FormDataEventInit': Failed to convert value to 'FormData'.");
    return value;
  } } }, true);
}
if (typeof globalThis.SecurityPolicyViolationEvent === 'undefined') {
  _extEvent('SecurityPolicyViolationEvent', Event, {
    documentURI: _extStr, referrer: _extStr, blockedURI: _extStr, violatedDirective: _extStr,
    effectiveDirective: _extStr, originalPolicy: _extStr, sourceFile: _extStr, sample: _extStr,
    disposition: { default: 'enforce', convert: String }, statusCode: _extUShort,
    lineNumber: _extULong, columnNumber: _extULong,
  });
}
if (typeof globalThis.Touch === 'undefined') {
  const touches = new WeakMap();
  class Touch {
    constructor(init) {
      if (init === undefined || init === null || init.identifier === undefined || init.target === undefined) {
        throw new TypeError("Failed to construct 'Touch': Failed to read the 'identifier' property from 'TouchInit': Required member is undefined.");
      }
      const n = (key, fallback) => (init[key] === undefined ? fallback : Number(init[key]));
      touches.set(this, {
        identifier: Number(init.identifier) | 0, target: init.target,
        clientX: n('clientX', 0), clientY: n('clientY', 0), screenX: n('screenX', 0), screenY: n('screenY', 0),
        pageX: n('pageX', 0), pageY: n('pageY', 0), radiusX: n('radiusX', 0), radiusY: n('radiusY', 0),
        rotationAngle: n('rotationAngle', 0), force: n('force', 0),
      });
    }
  }
  for (const key of ['identifier', 'target', 'screenX', 'screenY', 'clientX', 'clientY', 'pageX', 'pageY',
    'radiusX', 'radiusY', 'rotationAngle', 'force']) {
    Object.defineProperty(Touch.prototype, key, { get() { return _extBrand(touches, this)[key]; }, enumerable: true, configurable: true });
  }
  _extInterface('Touch', Touch);
  const lists = new WeakMap();
  class TouchList {
    constructor() { _extIllegal(); }
    get length() { return _extBrand(lists, this).length; }
    item(index) { return _extBrand(lists, this)[index >>> 0] || null; }
    [Symbol.iterator]() { return _extBrand(lists, this)[Symbol.iterator](); }
  }
  _extInterface('TouchList', TouchList);
  const touchList = (value) => {
    const items = [];
    if (value != null) for (const touch of value) {
      if (!touches.has(touch)) throw new TypeError("Failed to construct 'TouchEvent': Failed to convert value to 'Touch'.");
      items.push(touch);
    }
    const list = Object.create(TouchList.prototype);
    lists.set(list, items);
    for (let i = 0; i < items.length; i++) Object.defineProperty(list, i, { value: items[i], enumerable: true, configurable: true });
    return list;
  };
  const listMember = { default: () => touchList(null), convert: touchList };
  _extEvent('TouchEvent', typeof UIEvent === 'function' ? UIEvent : Event, {
    touches: listMember, targetTouches: listMember, changedTouches: listMember,
    altKey: _extBool, metaKey: _extBool, ctrlKey: _extBool, shiftKey: _extBool,
  });
}

// ---- DataTransfer, drag and clipboard ----

if (typeof globalThis.DataTransfer === 'undefined') {
  // store: { items: [{kind, type, data}], dropEffect, effectAllowed, mode }
  const stores = new WeakMap();
  const itemState = new WeakMap();
  const listState = new WeakMap();
  const makeFileList = (files) => {
    // FileList has no public constructor; build one over the real prototype.
    const list = Object.create(FileList.prototype);
    for (let i = 0; i < files.length; i++) Object.defineProperty(list, i, { value: files[i], enumerable: true, configurable: true });
    Object.defineProperty(list, 'length', { value: files.length, configurable: true });
    return list;
  };
  class DataTransferItem {
    constructor() { _extIllegal(); }
    get kind() { return _extBrand(itemState, this).kind; }
    get type() { return _extBrand(itemState, this).type; }
    getAsString(callback) {
      const item = _extBrand(itemState, this);
      if (callback == null || item.kind !== 'string') return;
      if (typeof callback !== 'function') throw new TypeError("Failed to execute 'getAsString' on 'DataTransferItem': parameter 1 is not of type 'Function'.");
      const data = item.data;
      queueMicrotask(() => callback(data));
    }
    getAsFile() {
      const item = _extBrand(itemState, this);
      return item.kind === 'file' ? item.data : null;
    }
    webkitGetAsEntry() { _extBrand(itemState, this); return null; }
  }
  _extInterface('DataTransferItem', DataTransferItem);
  const wrapItem = (entry) => {
    if (!entry.wrapper) { entry.wrapper = Object.create(DataTransferItem.prototype); itemState.set(entry.wrapper, entry); }
    return entry.wrapper;
  };
  class DataTransferItemList {
    constructor() { _extIllegal(); }
    get length() { return _extBrand(listState, this).items.length; }
    add(data, type) {
      const store = _extBrand(listState, this);
      if (arguments.length < 1) throw new TypeError("Failed to execute 'add' on 'DataTransferItemList': 1 argument required, but only 0 present.");
      if (data instanceof Blob && arguments.length < 2) {
        const file = data instanceof File ? data : new File([data], 'blob', { type: data.type });
        const entry = { kind: 'file', type: file.type, data: file };
        store.items.push(entry);
        return wrapItem(entry);
      }
      if (arguments.length < 2) throw new TypeError("Failed to execute 'add' on 'DataTransferItemList': parameter 1 is not of type 'File'.");
      const format = String(type).toLowerCase();
      if (store.items.some(item => item.kind === 'string' && item.type === format)) {
        throw new DOMException("Failed to execute 'add' on 'DataTransferItemList': An item already exists for type '" + format + "'.", 'NotSupportedError');
      }
      const entry = { kind: 'string', type: format, data: String(data) };
      store.items.push(entry);
      return wrapItem(entry);
    }
    remove(index) {
      const store = _extBrand(listState, this);
      index = index >>> 0;
      if (index < store.items.length) store.items.splice(index, 1);
    }
    clear() { _extBrand(listState, this).items.length = 0; }
    [Symbol.iterator]() { return _extBrand(listState, this).items.map(wrapItem)[Symbol.iterator](); }
  }
  _extInterface('DataTransferItemList', DataTransferItemList);
  const normalizeFormat = (format) => {
    format = String(format).toLowerCase();
    if (format === 'text') return 'text/plain';
    if (format === 'url') return 'text/uri-list';
    return format;
  };
  class DataTransfer {
    constructor() { stores.set(this, { items: [], dropEffect: 'none', effectAllowed: 'none', list: null }); }
    get dropEffect() { return _extBrand(stores, this).dropEffect; }
    set dropEffect(value) {
      const store = _extBrand(stores, this);
      if (['none', 'copy', 'link', 'move'].includes(value)) store.dropEffect = value;
    }
    get effectAllowed() { return _extBrand(stores, this).effectAllowed; }
    set effectAllowed(value) {
      const store = _extBrand(stores, this);
      if (['none', 'copy', 'copyLink', 'copyMove', 'link', 'linkMove', 'move', 'all', 'uninitialized'].includes(value)) store.effectAllowed = value;
    }
    get items() {
      const store = _extBrand(stores, this);
      if (!store.list) {
        // Indexed access is live, so the list is a thin proxy over the store.
        const target = Object.create(DataTransferItemList.prototype);
        store.list = new Proxy(target, {
          get(target, key, receiver) {
            if (typeof key === 'string' && /^(0|[1-9]\d*)$/.test(key)) {
              const entry = store.items[+key];
              return entry ? wrapItem(entry) : undefined;
            }
            return Reflect.get(target, key, receiver);
          },
          has(target, key) {
            if (typeof key === 'string' && /^(0|[1-9]\d*)$/.test(key)) return +key < store.items.length;
            return Reflect.has(target, key);
          },
        });
        listState.set(target, store);
        listState.set(store.list, store);
      }
      return store.list;
    }
    get types() {
      const store = _extBrand(stores, this);
      const types = [];
      let files = false;
      for (const item of store.items) {
        if (item.kind === 'file') files = true;
        else types.push(item.type);
      }
      if (files) types.push('Files');
      return Object.freeze(types);
    }
    get files() {
      return makeFileList(_extBrand(stores, this).items.filter(item => item.kind === 'file').map(item => item.data));
    }
    getData(format) {
      const store = _extBrand(stores, this);
      if (arguments.length < 1) throw new TypeError("Failed to execute 'getData' on 'DataTransfer': 1 argument required, but only 0 present.");
      const type = normalizeFormat(format);
      const item = store.items.find(entry => entry.kind === 'string' && entry.type === type);
      if (!item) return '';
      if (String(format).toLowerCase() === 'url') {
        return item.data.split(/\r?\n/).find(line => line && line[0] !== '#') || '';
      }
      return item.data;
    }
    setData(format, data) {
      const store = _extBrand(stores, this);
      if (arguments.length < 2) throw new TypeError("Failed to execute 'setData' on 'DataTransfer': 2 arguments required, but only " + arguments.length + " present.");
      const type = normalizeFormat(format);
      const existing = store.items.find(entry => entry.kind === 'string' && entry.type === type);
      if (existing) existing.data = String(data);
      else store.items.push({ kind: 'string', type, data: String(data) });
    }
    clearData(format) {
      const store = _extBrand(stores, this);
      if (format === undefined) { store.items = store.items.filter(entry => entry.kind === 'file'); }
      else {
        const type = normalizeFormat(format);
        store.items = store.items.filter(entry => entry.kind === 'file' || entry.type !== type);
      }
    }
    setDragImage(image, _x, _y) {
      _extBrand(stores, this);
      if (!(image instanceof Element)) throw new TypeError("Failed to execute 'setDragImage' on 'DataTransfer': parameter 1 is not of type 'Element'.");
    }
  }
  _extInterface('DataTransfer', DataTransfer);
  const transferMember = { default: null, convert(value) {
    if (value !== null && !stores.has(value)) throw new TypeError("Failed to convert value to 'DataTransfer'.");
    return value;
  } };
  if (typeof globalThis.DragEvent === 'undefined') {
    _extEvent('DragEvent', typeof MouseEvent === 'function' ? MouseEvent : Event, { dataTransfer: transferMember });
  }
  // ClipboardEvent existed as an empty subclass; give it its one attribute.
  if (typeof globalThis.ClipboardEvent === 'function' && _extMissing(ClipboardEvent.prototype, 'clipboardData')) {
    const clipboardData = new WeakMap();
    const Base = Object.getPrototypeOf(ClipboardEvent) === Event ? Event : Object.getPrototypeOf(ClipboardEvent);
    const Replacement = class ClipboardEvent extends Base {
      constructor(type, init) {
        if (arguments.length < 1) throw new TypeError("Failed to construct 'ClipboardEvent': 1 argument required, but only 0 present.");
        super(type, init === undefined || init === null ? {} : init);
        const data = init && init.clipboardData !== undefined ? transferMember.convert(init.clipboardData) : null;
        if (data) clipboardData.set(this, data);
      }
      get clipboardData() {
        if (!(this instanceof Replacement)) throw new TypeError('Illegal invocation');
        return clipboardData.get(this) || null;
      }
    };
    _extInterface('ClipboardEvent', Replacement);
  }
}
if (typeof globalThis.ClipboardItem === 'undefined') {
  const itemsState = new WeakMap();
  class ClipboardItem {
    constructor(items, options) {
      if (items === undefined || items === null || typeof items !== 'object') {
        throw new TypeError("Failed to construct 'ClipboardItem': 1 argument required, but only 0 present.");
      }
      const keys = Object.keys(items);
      if (!keys.length) throw new TypeError("Failed to construct 'ClipboardItem': Empty dictionary argument");
      const entries = new Map();
      for (const key of keys) entries.set(key, items[key]);
      itemsState.set(this, { entries, presentationStyle: (options && options.presentationStyle) || 'unspecified' });
    }
    get types() { return Object.freeze(Array.from(_extBrand(itemsState, this).entries.keys())); }
    get presentationStyle() { return _extBrand(itemsState, this).presentationStyle; }
    getType(type) {
      let state;
      try { state = _extBrand(itemsState, this); } catch (error) { return Promise.reject(error); }
      type = String(type);
      if (!state.entries.has(type)) return _extRejected('NotFoundError', "Failed to execute 'getType' on 'ClipboardItem': The type was not found");
      return Promise.resolve(state.entries.get(type)).then(value =>
        value instanceof Blob ? value : new Blob([String(value)], { type }));
    }
    static supports(type) {
      type = String(type);
      return type === 'text/plain' || type === 'text/html' || type === 'image/png' || type === 'image/svg+xml' || type.startsWith('web ');
    }
  }
  _extInterface('ClipboardItem', ClipboardItem);
}

// ---- Geometry ----

if (typeof globalThis.DOMPointReadOnly === 'undefined') {
  let write;
  class DOMPointReadOnly {
    #x; #y; #z; #w;
    static { write = (point, index, value) => { if (index === 0) point.#x = value; else if (index === 1) point.#y = value; else if (index === 2) point.#z = value; else point.#w = value; }; }
    constructor(x = 0, y = 0, z = 0, w = 1) { this.#x = +x; this.#y = +y; this.#z = +z; this.#w = +w; }
    get x() { return this.#x; }
    get y() { return this.#y; }
    get z() { return this.#z; }
    get w() { return this.#w; }
    matrixTransform(matrix) { return DOMMatrixReadOnly.fromMatrix(matrix).transformPoint(this); }
    toJSON() { return { x: this.#x, y: this.#y, z: this.#z, w: this.#w }; }
    static fromPoint(point = {}) { return new this(point.x, point.y, point.z, point.w); }
  }
  _extInterface('DOMPointReadOnly', DOMPointReadOnly);
  // The mutable point was a bare bag of fields; rebuild it on the read-only
  // interface so both share one implementation and one prototype chain.
  class DOMPoint extends DOMPointReadOnly {
    get x() { return super.x; }
    set x(value) { write(this, 0, +value); }
    get y() { return super.y; }
    set y(value) { write(this, 1, +value); }
    get z() { return super.z; }
    set z(value) { write(this, 2, +value); }
    get w() { return super.w; }
    set w(value) { write(this, 3, +value); }
  }
  _extInterface('DOMPoint', DOMPoint);
}
if (typeof globalThis.DOMRectReadOnly === 'undefined') {
  let write;
  class DOMRectReadOnly {
    #x; #y; #w; #h;
    static { write = (rect, index, value) => { if (index === 0) rect.#x = value; else if (index === 1) rect.#y = value; else if (index === 2) rect.#w = value; else rect.#h = value; }; }
    constructor(x = 0, y = 0, width = 0, height = 0) { this.#x = +x; this.#y = +y; this.#w = +width; this.#h = +height; }
    get x() { return this.#x; }
    get y() { return this.#y; }
    get width() { return this.#w; }
    get height() { return this.#h; }
    get top() { return Math.min(this.#y, this.#y + this.#h); }
    get right() { return Math.max(this.#x, this.#x + this.#w); }
    get bottom() { return Math.max(this.#y, this.#y + this.#h); }
    get left() { return Math.min(this.#x, this.#x + this.#w); }
    toJSON() {
      return { x: this.#x, y: this.#y, width: this.#w, height: this.#h,
        top: this.top, right: this.right, bottom: this.bottom, left: this.left };
    }
    static fromRect(rect = {}) { return new this(rect.x, rect.y, rect.width, rect.height); }
  }
  _extInterface('DOMRectReadOnly', DOMRectReadOnly);
  class DOMRect extends DOMRectReadOnly {
    get x() { return super.x; }
    set x(value) { write(this, 0, +value); }
    get y() { return super.y; }
    set y(value) { write(this, 1, +value); }
    get width() { return super.width; }
    set width(value) { write(this, 2, +value); }
    get height() { return super.height; }
    set height(value) { write(this, 3, +value); }
  }
  _extInterface('DOMRect', DOMRect);
}
if (typeof globalThis.DOMMatrixReadOnly === 'undefined') {
  // Column-major 4x4, as the Geometry Interfaces spec names it (m11..m44).
  const values = new WeakMap();
  const NAMES = ['m11', 'm12', 'm13', 'm14', 'm21', 'm22', 'm23', 'm24', 'm31', 'm32', 'm33', 'm34', 'm41', 'm42', 'm43', 'm44'];
  const ALIAS = { a: 0, b: 1, c: 4, d: 5, e: 12, f: 13 };
  const identity = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const is2D = (m) => m[2] === 0 && m[3] === 0 && m[6] === 0 && m[7] === 0 && m[8] === 0 && m[9] === 0
    && m[10] === 1 && m[11] === 0 && m[14] === 0 && m[15] === 1;
  const mul = (a, b) => {
    // result = a * b (apply b first, then a), column-major.
    const out = new Array(16);
    for (let col = 0; col < 4; col++) {
      for (let row = 0; row < 4; row++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) sum += a[k * 4 + row] * b[col * 4 + k];
        out[col * 4 + row] = sum;
      }
    }
    return out;
  };
  const parseInit = (init) => {
    if (init === undefined) return identity();
    if (typeof init === 'string') {
      const text = init.trim();
      if (text === '' || text === 'none') return identity();
      let m = identity();
      const re = /([a-zA-Z0-9]+)\(([^)]*)\)/g;
      let match, any = false;
      while ((match = re.exec(text))) {
        any = true;
        const args = match[2].split(/[\s,]+/).filter(Boolean).map(parseFloat);
        const fn = match[1];
        let t = identity();
        if (fn === 'matrix' && args.length === 6) t = [args[0], args[1], 0, 0, args[2], args[3], 0, 0, 0, 0, 1, 0, args[4], args[5], 0, 1];
        else if (fn === 'matrix3d' && args.length === 16) t = args;
        else if (fn === 'translate' || fn === 'translateX') { t[12] = args[0] || 0; t[13] = fn === 'translate' ? (args[1] || 0) : 0; }
        else if (fn === 'translateY') t[13] = args[0] || 0;
        else if (fn === 'translate3d') { t[12] = args[0] || 0; t[13] = args[1] || 0; t[14] = args[2] || 0; }
        else if (fn === 'scale') { t[0] = args[0]; t[5] = args.length > 1 ? args[1] : args[0]; }
        else if (fn === 'scaleX') t[0] = args[0];
        else if (fn === 'scaleY') t[5] = args[0];
        else if (fn === 'rotate' || fn === 'rotateZ') {
          const unit = /rad\s*$/.test(match[2]) ? 1 : (/turn\s*$/.test(match[2]) ? 2 * Math.PI : Math.PI / 180);
          const r = (args[0] || 0) * unit;
          t[0] = Math.cos(r); t[1] = Math.sin(r); t[4] = -Math.sin(r); t[5] = Math.cos(r);
        } else throw new DOMException("Failed to construct 'DOMMatrix': Failed to parse '" + init + "'.", 'SyntaxError');
        m = mul(m, t);
      }
      if (!any) throw new DOMException("Failed to construct 'DOMMatrix': Failed to parse '" + init + "'.", 'SyntaxError');
      return m;
    }
    const list = Array.from(init, Number);
    if (list.length === 6) return [list[0], list[1], 0, 0, list[2], list[3], 0, 0, 0, 0, 1, 0, list[4], list[5], 0, 1];
    if (list.length === 16) return list;
    throw new TypeError("Failed to construct 'DOMMatrix': The sequence must contain 6 elements for a 2D matrix or 16 elements for a 3D matrix.");
  };
  const fromDict = (other) => {
    if (other && values.has(other)) return values.get(other).slice();
    const o = other || {};
    const m = identity();
    for (let i = 0; i < 16; i++) if (o[NAMES[i]] !== undefined) m[i] = +o[NAMES[i]];
    for (const key in ALIAS) if (o[key] !== undefined && o[NAMES[ALIAS[key]]] === undefined) m[ALIAS[key]] = +o[key];
    return m;
  };
  const invert = (m) => {
    const inv = new Array(16);
    inv[0] = m[5] * m[10] * m[15] - m[5] * m[11] * m[14] - m[9] * m[6] * m[15] + m[9] * m[7] * m[14] + m[13] * m[6] * m[11] - m[13] * m[7] * m[10];
    inv[4] = -m[4] * m[10] * m[15] + m[4] * m[11] * m[14] + m[8] * m[6] * m[15] - m[8] * m[7] * m[14] - m[12] * m[6] * m[11] + m[12] * m[7] * m[10];
    inv[8] = m[4] * m[9] * m[15] - m[4] * m[11] * m[13] - m[8] * m[5] * m[15] + m[8] * m[7] * m[13] + m[12] * m[5] * m[11] - m[12] * m[7] * m[9];
    inv[12] = -m[4] * m[9] * m[14] + m[4] * m[10] * m[13] + m[8] * m[5] * m[14] - m[8] * m[6] * m[13] - m[12] * m[5] * m[10] + m[12] * m[6] * m[9];
    inv[1] = -m[1] * m[10] * m[15] + m[1] * m[11] * m[14] + m[9] * m[2] * m[15] - m[9] * m[3] * m[14] - m[13] * m[2] * m[11] + m[13] * m[3] * m[10];
    inv[5] = m[0] * m[10] * m[15] - m[0] * m[11] * m[14] - m[8] * m[2] * m[15] + m[8] * m[3] * m[14] + m[12] * m[2] * m[11] - m[12] * m[3] * m[10];
    inv[9] = -m[0] * m[9] * m[15] + m[0] * m[11] * m[13] + m[8] * m[1] * m[15] - m[8] * m[3] * m[13] - m[12] * m[1] * m[11] + m[12] * m[3] * m[9];
    inv[13] = m[0] * m[9] * m[14] - m[0] * m[10] * m[13] - m[8] * m[1] * m[14] + m[8] * m[2] * m[13] + m[12] * m[1] * m[10] - m[12] * m[2] * m[9];
    inv[2] = m[1] * m[6] * m[15] - m[1] * m[7] * m[14] - m[5] * m[2] * m[15] + m[5] * m[3] * m[14] + m[13] * m[2] * m[7] - m[13] * m[3] * m[6];
    inv[6] = -m[0] * m[6] * m[15] + m[0] * m[7] * m[14] + m[4] * m[2] * m[15] - m[4] * m[3] * m[14] - m[12] * m[2] * m[7] + m[12] * m[3] * m[6];
    inv[10] = m[0] * m[5] * m[15] - m[0] * m[7] * m[13] - m[4] * m[1] * m[15] + m[4] * m[3] * m[13] + m[12] * m[1] * m[7] - m[12] * m[3] * m[5];
    inv[14] = -m[0] * m[5] * m[14] + m[0] * m[6] * m[13] + m[4] * m[1] * m[14] - m[4] * m[2] * m[13] - m[12] * m[1] * m[6] + m[12] * m[2] * m[5];
    inv[3] = -m[1] * m[6] * m[11] + m[1] * m[7] * m[10] + m[5] * m[2] * m[11] - m[5] * m[3] * m[10] - m[9] * m[2] * m[7] + m[9] * m[3] * m[6];
    inv[7] = m[0] * m[6] * m[11] - m[0] * m[7] * m[10] - m[4] * m[2] * m[11] + m[4] * m[3] * m[10] + m[8] * m[2] * m[7] - m[8] * m[3] * m[6];
    inv[11] = -m[0] * m[5] * m[11] + m[0] * m[7] * m[9] + m[4] * m[1] * m[11] - m[4] * m[3] * m[9] - m[8] * m[1] * m[7] + m[8] * m[3] * m[5];
    inv[15] = m[0] * m[5] * m[10] - m[0] * m[6] * m[9] - m[4] * m[1] * m[10] + m[4] * m[2] * m[9] + m[8] * m[1] * m[6] - m[8] * m[2] * m[5];
    const det = m[0] * inv[0] + m[1] * inv[4] + m[2] * inv[8] + m[3] * inv[12];
    if (!det) return new Array(16).fill(NaN);
    return inv.map(v => v / det);
  };
  const translation = (x, y, z) => { const t = identity(); t[12] = +x || 0; t[13] = +y || 0; t[14] = +z || 0; return t; };
  const scaling = (sx, sy, sz, ox, oy, oz) => {
    sx = sx === undefined ? 1 : +sx; sy = sy === undefined ? sx : +sy; sz = sz === undefined ? 1 : +sz;
    const s = identity(); s[0] = sx; s[5] = sy; s[10] = sz;
    if (!ox && !oy && !oz) return s;
    return mul(mul(translation(ox, oy, oz), s), translation(-ox || 0, -oy || 0, -oz || 0));
  };
  const rotationAxis = (x, y, z, degrees) => {
    const len = Math.hypot(x, y, z);
    if (!len) return identity();
    x /= len; y /= len; z /= len;
    const r = degrees * Math.PI / 180, c = Math.cos(r), s = Math.sin(r), t = 1 - c;
    return [t * x * x + c, t * x * y + s * z, t * x * z - s * y, 0,
      t * x * y - s * z, t * y * y + c, t * y * z + s * x, 0,
      t * x * z + s * y, t * y * z - s * x, t * z * z + c, 0, 0, 0, 0, 1];
  };
  const rotation = (rx, ry, rz) => {
    rx = +rx || 0;
    if (ry === undefined && rz === undefined) { rz = rx; rx = 0; ry = 0; }
    ry = +ry || 0; rz = +rz || 0;
    return mul(mul(rotationAxis(0, 0, 1, rz), rotationAxis(0, 1, 0, ry)), rotationAxis(1, 0, 0, rx));
  };
  const skew = (ax, ay) => { const t = identity(); t[4] = Math.tan(ax * Math.PI / 180); t[1] = Math.tan(ay * Math.PI / 180); return t; };
  let Mutable = null;
  const make = (m) => { const out = Object.create((Mutable || DOMMatrixReadOnly).prototype); values.set(out, m); return out; };
  const self = (receiver) => _extBrand(values, receiver);
  class DOMMatrixReadOnly {
    constructor(init) { values.set(this, parseInit(init)); }
    get is2D() { return is2D(self(this)); }
    get isIdentity() { const m = self(this); return identity().every((v, i) => m[i] === v); }
    translate(tx = 0, ty = 0, tz = 0) { return make(mul(self(this), translation(tx, ty, tz))); }
    scale(sx, sy, sz, ox, oy, oz) { return make(mul(self(this), scaling(sx, sy, sz, ox, oy, oz))); }
    scaleNonUniform(sx = 1, sy = 1) { return make(mul(self(this), scaling(sx, sy, 1))); }
    scale3d(scale = 1, ox = 0, oy = 0, oz = 0) { return make(mul(self(this), scaling(scale, scale, scale, ox, oy, oz))); }
    rotate(rx, ry, rz) { return make(mul(self(this), rotation(rx, ry, rz))); }
    rotateFromVector(x = 0, y = 0) { return make(mul(self(this), rotationAxis(0, 0, 1, (x || y) ? Math.atan2(y, x) * 180 / Math.PI : 0))); }
    rotateAxisAngle(x = 0, y = 0, z = 0, angle = 0) { return make(mul(self(this), rotationAxis(+x, +y, +z, +angle))); }
    skewX(sx = 0) { return make(mul(self(this), skew(+sx, 0))); }
    skewY(sy = 0) { return make(mul(self(this), skew(0, +sy))); }
    multiply(other) { return make(mul(self(this), fromDict(other))); }
    flipX() { const f = identity(); f[0] = -1; return make(mul(self(this), f)); }
    flipY() { const f = identity(); f[5] = -1; return make(mul(self(this), f)); }
    inverse() { return make(invert(self(this))); }
    transformPoint(point = {}) {
      const m = self(this);
      const x = +point.x || 0, y = +point.y || 0, z = +point.z || 0, w = point.w === undefined ? 1 : +point.w;
      return new DOMPoint(m[0] * x + m[4] * y + m[8] * z + m[12] * w, m[1] * x + m[5] * y + m[9] * z + m[13] * w,
        m[2] * x + m[6] * y + m[10] * z + m[14] * w, m[3] * x + m[7] * y + m[11] * z + m[15] * w);
    }
    toFloat32Array() { return new Float32Array(self(this)); }
    toFloat64Array() { return new Float64Array(self(this)); }
    toJSON() {
      const m = self(this);
      const json = { a: m[0], b: m[1], c: m[4], d: m[5], e: m[12], f: m[13] };
      for (let i = 0; i < 16; i++) json[NAMES[i]] = m[i];
      json.is2D = is2D(m);
      json.isIdentity = this.isIdentity;
      return json;
    }
    toString() {
      const m = self(this);
      if (m.some(v => !Number.isFinite(v))) throw new DOMException("Failed to execute 'toString' on 'DOMMatrixReadOnly': DOMMatrix cannot be serialized with NaN or Infinity values.", 'InvalidStateError');
      return is2D(m) ? 'matrix(' + [m[0], m[1], m[4], m[5], m[12], m[13]].join(', ') + ')' : 'matrix3d(' + m.join(', ') + ')';
    }
    static fromMatrix(other) { const out = Object.create(this.prototype); values.set(out, fromDict(other)); return out; }
    static fromFloat32Array(array) { const out = Object.create(this.prototype); values.set(out, parseInit(Array.from(array))); return out; }
    static fromFloat64Array(array) { const out = Object.create(this.prototype); values.set(out, parseInit(Array.from(array))); return out; }
  }
  const defineComponents = (proto, writable) => {
    const define = (name, index) => Object.defineProperty(proto, name, {
      get() { return self(this)[index]; },
      set: writable ? function (value) { self(this)[index] = +value; } : undefined,
      enumerable: true, configurable: true,
    });
    for (const key in ALIAS) define(key, ALIAS[key]);
    for (let i = 0; i < 16; i++) define(NAMES[i], i);
  };
  defineComponents(DOMMatrixReadOnly.prototype, false);
  _extInterface('DOMMatrixReadOnly', DOMMatrixReadOnly);
  // The mutable DOMMatrix that existed was an identity stub; replace it with
  // one that shares this implementation.
  const assign = (receiver, m) => { values.set(receiver, m); return receiver; };
  class DOMMatrix extends DOMMatrixReadOnly {
    multiplySelf(other) { return assign(this, mul(self(this), fromDict(other))); }
    preMultiplySelf(other) { return assign(this, mul(fromDict(other), self(this))); }
    translateSelf(tx = 0, ty = 0, tz = 0) { return assign(this, mul(self(this), translation(tx, ty, tz))); }
    scaleSelf(sx, sy, sz, ox, oy, oz) { return assign(this, mul(self(this), scaling(sx, sy, sz, ox, oy, oz))); }
    scale3dSelf(scale = 1, ox = 0, oy = 0, oz = 0) { return assign(this, mul(self(this), scaling(scale, scale, scale, ox, oy, oz))); }
    rotateSelf(rx, ry, rz) { return assign(this, mul(self(this), rotation(rx, ry, rz))); }
    rotateFromVectorSelf(x = 0, y = 0) { return assign(this, mul(self(this), rotationAxis(0, 0, 1, (x || y) ? Math.atan2(y, x) * 180 / Math.PI : 0))); }
    rotateAxisAngleSelf(x = 0, y = 0, z = 0, angle = 0) { return assign(this, mul(self(this), rotationAxis(+x, +y, +z, +angle))); }
    skewXSelf(sx = 0) { return assign(this, mul(self(this), skew(+sx, 0))); }
    skewYSelf(sy = 0) { return assign(this, mul(self(this), skew(0, +sy))); }
    invertSelf() { return assign(this, invert(self(this))); }
    setMatrixValue(text) { return assign(this, parseInit(String(text))); }
  }
  defineComponents(DOMMatrix.prototype, true);
  Mutable = DOMMatrix;
  _extInterface('DOMMatrix', DOMMatrix);
  if (_extMissing(globalThis, 'WebKitCSSMatrix')) {
    Object.defineProperty(globalThis, 'WebKitCSSMatrix', { value: DOMMatrix, writable: true, enumerable: false, configurable: true });
  }
}
if (typeof globalThis.DOMQuad === 'undefined') {
  const quads = new WeakMap();
  const point = (p) => (p instanceof DOMPoint ? p : DOMPoint.fromPoint(p || {}));
  class DOMQuad {
    constructor(p1, p2, p3, p4) { quads.set(this, [point(p1), point(p2), point(p3), point(p4)]); }
    get p1() { return _extBrand(quads, this)[0]; }
    get p2() { return _extBrand(quads, this)[1]; }
    get p3() { return _extBrand(quads, this)[2]; }
    get p4() { return _extBrand(quads, this)[3]; }
    getBounds() {
      const p = _extBrand(quads, this);
      const xs = p.map(v => v.x), ys = p.map(v => v.y);
      const left = Math.min(...xs), top = Math.min(...ys);
      return new DOMRect(left, top, Math.max(...xs) - left, Math.max(...ys) - top);
    }
    toJSON() { const p = _extBrand(quads, this); return { p1: p[0], p2: p[1], p3: p[2], p4: p[3] }; }
    static fromRect(rect = {}) {
      const x = +rect.x || 0, y = +rect.y || 0, w = +rect.width || 0, h = +rect.height || 0;
      return new DOMQuad({ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h });
    }
    static fromQuad(quad = {}) { return new DOMQuad(quad.p1, quad.p2, quad.p3, quad.p4); }
  }
  _extInterface('DOMQuad', DOMQuad);
}
// ---- Ranges, idle periods, reporting, stream strategies ----

if (typeof globalThis.AbstractRange === 'undefined') {
  class AbstractRange { constructor() { _extIllegal(); } }
  _extInterface('AbstractRange', AbstractRange);
  for (const name of ['Range', 'StaticRange']) {
    const ctor = globalThis[name];
    if (typeof ctor === 'function' && Object.getPrototypeOf(ctor.prototype) === Object.prototype) {
      Object.setPrototypeOf(ctor.prototype, AbstractRange.prototype);
      Object.setPrototypeOf(ctor, AbstractRange);
    }
  }
}
if (typeof globalThis.IdleDeadline === 'undefined') {
  const deadlines = new WeakMap();
  class IdleDeadline {
    constructor() { _extIllegal(); }
    get didTimeout() { return _extBrand(deadlines, this).didTimeout; }
    timeRemaining() { return Math.max(0, _extBrand(deadlines, this).until - performance.now()); }
  }
  _extInterface('IdleDeadline', IdleDeadline);
  // Idle callbacks run from a short timer; a `timeout` option bounds the wait
  // the same way, since nothing here delays an idle period further.
  const pending = new Map();
  let nextHandle = 0;
  _extOperation(globalThis, 'requestIdleCallback', function (callback, options) {
    if (typeof callback !== 'function') throw new TypeError("Failed to execute 'requestIdleCallback' on 'Window': parameter 1 is not of type 'Function'.");
    const handle = ++nextHandle;
    pending.set(handle, setTimeout(() => {
      pending.delete(handle);
      const deadline = Object.create(IdleDeadline.prototype);
      deadlines.set(deadline, { didTimeout: false, until: performance.now() + 50 });
      callback(deadline);
    }, 1));
    return handle;
  });
  _extOperation(globalThis, 'cancelIdleCallback', function (handle) {
    const timer = pending.get(handle >>> 0);
    if (timer !== undefined) { clearTimeout(timer); pending.delete(handle >>> 0); }
  });
}
if (typeof globalThis.ReportingObserver === 'undefined') {
  // No report is ever generated by this engine (no deprecation, intervention
  // or CSP reporting), so an observer legitimately never fires.
  const observers = new WeakMap();
  class ReportingObserver {
    constructor(callback, options) {
      if (typeof callback !== 'function') throw new TypeError("Failed to construct 'ReportingObserver': parameter 1 is not of type 'Function'.");
      observers.set(this, { callback, options: options || {}, observing: false });
    }
    observe() { _extBrand(observers, this).observing = true; }
    disconnect() { _extBrand(observers, this).observing = false; }
    takeRecords() { _extBrand(observers, this); return []; }
  }
  _extInterface('ReportingObserver', ReportingObserver);
}
if (typeof globalThis.CountQueuingStrategy === 'undefined') {
  const marks = new WeakMap();
  const init = (name, receiver, options) => {
    if (options === undefined || options === null || typeof options !== 'object' || !('highWaterMark' in options)) {
      throw new TypeError("Failed to construct '" + name + "': Failed to read the 'highWaterMark' property from 'QueuingStrategyInit': Required member is undefined.");
    }
    marks.set(receiver, +options.highWaterMark);
  };
  const countSize = _markNative(function size() { return 1; });
  const byteSize = _markNative(function size(chunk) { return chunk.byteLength; });
  class CountQueuingStrategy {
    constructor(options) { init('CountQueuingStrategy', this, options); }
    get highWaterMark() { return _extBrand(marks, this); }
    get size() { _extBrand(marks, this); return countSize; }
  }
  class ByteLengthQueuingStrategy {
    constructor(options) { init('ByteLengthQueuingStrategy', this, options); }
    get highWaterMark() { return _extBrand(marks, this); }
    get size() { _extBrand(marks, this); return byteSize; }
  }
  _extInterface('CountQueuingStrategy', CountQueuingStrategy);
  _extInterface('ByteLengthQueuingStrategy', ByteLengthQueuingStrategy);
}
if (typeof globalThis.CompressionStream === 'undefined' && typeof TransformStream === 'function') {
  // The codec runs in the host. Chunks are collected and coded when the
  // writable side closes; a page reads the result as a stream either way.
  const FORMATS = { 'gzip': 0, 'deflate': 1, 'deflate-raw': 2 };
  const pairs = new WeakMap();
  const build = (name, receiver, format, decompress) => {
    if (format === undefined) throw new TypeError("Failed to construct '" + name + "': 1 argument required, but only 0 present.");
    const code = FORMATS[String(format)];
    if (code === undefined) throw new TypeError("Failed to construct '" + name + "': Unsupported compression format: '" + format + "'");
    let chunks = [], total = 0;
    const stream = new TransformStream({
      transform(chunk) {
        let bytes;
        if (chunk instanceof ArrayBuffer) bytes = new Uint8Array(chunk);
        else if (ArrayBuffer.isView(chunk)) bytes = new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength);
        else throw new TypeError('The provided value is not of type \'(ArrayBuffer or ArrayBufferView)\'');
        chunks.push(bytes.slice());
        total += bytes.byteLength;
      },
      flush(controller) {
        const input = new Uint8Array(total);
        let offset = 0;
        for (const chunk of chunks) { input.set(chunk, offset); offset += chunk.byteLength; }
        chunks = [];
        let output;
        try { output = __obscuraCore.ops.op_compression(code, decompress, input); }
        catch (_) { throw new TypeError(decompress ? 'The compressed data was not valid.' : 'Compression failed.'); }
        for (let at = 0; at < output.byteLength; at += 65536) controller.enqueue(output.subarray(at, Math.min(output.byteLength, at + 65536)));
      },
    });
    pairs.set(receiver, stream);
  };
  class CompressionStream {
    constructor(format) { build('CompressionStream', this, format, false); }
    get readable() { return _extBrand(pairs, this).readable; }
    get writable() { return _extBrand(pairs, this).writable; }
  }
  class DecompressionStream {
    constructor(format) { build('DecompressionStream', this, format, true); }
    get readable() { return _extBrand(pairs, this).readable; }
    get writable() { return _extBrand(pairs, this).writable; }
  }
  _extInterface('CompressionStream', CompressionStream);
  _extInterface('DecompressionStream', DecompressionStream);
}

// ---- Trusted Types ----
//
// A working policy factory. Enforcement (`require-trusted-types-for`) is a CSP
// feature and CSP is not enforced by this engine, so sinks accept strings and
// trusted values alike; a trusted value reaches a sink as its string.
if (_extMissing(globalThis, 'trustedTypes')) {
  const trusted = new WeakMap(); // trusted value -> { kind, value }
  const policies = new WeakMap(); // policy -> { name, options }
  const factories = new WeakSet();
  const makeType = (name) => {
    const ctor = ({ [name]: class {
      constructor() { _extIllegal(); }
      toString() { return _extBrand(trusted, this).value; }
      toJSON() { return _extBrand(trusted, this).value; }
    } })[name];
    return _extInterface(name, ctor);
  };
  const TrustedHTML = makeType('TrustedHTML');
  const TrustedScript = makeType('TrustedScript');
  const TrustedScriptURL = makeType('TrustedScriptURL');
  const TYPES = { TrustedHTML, TrustedScript, TrustedScriptURL };
  const mint = (kind, value) => {
    const out = Object.create(TYPES[kind].prototype);
    trusted.set(out, { kind, value });
    return Object.freeze(out);
  };
  const create = (policy, kind, hook, input, args) => {
    const state = _extBrand(policies, policy);
    const fn = state.options[hook];
    if (fn === undefined || fn === null) {
      if (state.name === 'default') return null;
      throw new TypeError("Failed to execute '" + hook + "' on 'TrustedTypePolicy': Policy " + state.name + "'s TrustedTypePolicyOptions did not specify a '" + hook + "' member.");
    }
    const result = fn.call(state.options, String(input), ...args);
    return mint(kind, result === undefined || result === null ? '' : String(result));
  };
  class TrustedTypePolicy {
    constructor() { _extIllegal(); }
    get name() { return _extBrand(policies, this).name; }
    createHTML(input, ...args) { return create(this, 'TrustedHTML', 'createHTML', input, args); }
    createScript(input, ...args) { return create(this, 'TrustedScript', 'createScript', input, args); }
    createScriptURL(input, ...args) { return create(this, 'TrustedScriptURL', 'createScriptURL', input, args); }
  }
  _extInterface('TrustedTypePolicy', TrustedTypePolicy);
  let defaultPolicy = null, emptyHTML = null, emptyScript = null;
  const is = (value, kind) => { const t = value !== null && typeof value === 'object' ? trusted.get(value) : undefined; return !!t && t.kind === kind; };
  const check = (receiver) => { if (!factories.has(receiver)) throw new TypeError('Illegal invocation'); };
  // The injection sinks of HTML: [element (or *), attribute or property] -> type.
  const sinkType = (tag, name, isProperty) => {
    tag = String(tag).toLowerCase();
    const key = isProperty ? String(name) : String(name).toLowerCase();
    if (!isProperty && key.startsWith('on')) return 'TrustedScript';
    if ((tag === 'script' || tag === 'embed') && key === 'src') return 'TrustedScriptURL';
    if (tag === 'object' && (key === 'data' || key === 'codebase' || key === 'codeBase')) return 'TrustedScriptURL';
    if (tag === 'iframe' && key === 'srcdoc') return 'TrustedHTML';
    if (isProperty) {
      if (tag === 'script' && (key === 'text' || key === 'innerText' || key === 'textContent')) return 'TrustedScript';
      if (key === 'innerHTML' || key === 'outerHTML') return 'TrustedHTML';
    }
    return null;
  };
  class TrustedTypePolicyFactory {
    constructor() { _extIllegal(); }
    createPolicy(policyName, policyOptions) {
      check(this);
      if (arguments.length < 1) throw new TypeError("Failed to execute 'createPolicy' on 'TrustedTypePolicyFactory': 1 argument required, but only 0 present.");
      const name = String(policyName);
      if (name === 'default' && defaultPolicy) {
        throw new TypeError("Failed to execute 'createPolicy' on 'TrustedTypePolicyFactory': Policy with name \"default\" already exists.");
      }
      const source = policyOptions === undefined || policyOptions === null ? {} : policyOptions;
      const options = {};
      for (const hook of ['createHTML', 'createScript', 'createScriptURL']) {
        const fn = source[hook];
        if (fn !== undefined && fn !== null && typeof fn !== 'function') {
          throw new TypeError("Failed to execute 'createPolicy' on 'TrustedTypePolicyFactory': Failed to read the '" + hook + "' property from 'TrustedTypePolicyOptions': The provided value is not of type 'Function'.");
        }
        if (typeof fn === 'function') options[hook] = fn;
      }
      const policy = Object.create(TrustedTypePolicy.prototype);
      policies.set(policy, { name, options });
      Object.freeze(policy);
      if (name === 'default') defaultPolicy = policy;
      return policy;
    }
    isHTML(value) { check(this); return is(value, 'TrustedHTML'); }
    isScript(value) { check(this); return is(value, 'TrustedScript'); }
    isScriptURL(value) { check(this); return is(value, 'TrustedScriptURL'); }
    get emptyHTML() { check(this); return emptyHTML || (emptyHTML = mint('TrustedHTML', '')); }
    get emptyScript() { check(this); return emptyScript || (emptyScript = mint('TrustedScript', '')); }
    getAttributeType(tagName, attribute, elementNs, attrNs) {
      check(this);
      if (arguments.length < 2) throw new TypeError("Failed to execute 'getAttributeType' on 'TrustedTypePolicyFactory': 2 arguments required, but only " + arguments.length + " present.");
      if (attrNs) return null;
      if (elementNs && elementNs !== 'http://www.w3.org/1999/xhtml') return null;
      return sinkType(tagName, attribute, false);
    }
    getPropertyType(tagName, property, elementNs) {
      check(this);
      if (arguments.length < 2) throw new TypeError("Failed to execute 'getPropertyType' on 'TrustedTypePolicyFactory': 2 arguments required, but only " + arguments.length + " present.");
      if (elementNs && elementNs !== 'http://www.w3.org/1999/xhtml') return null;
      return sinkType(tagName, property, true);
    }
    get defaultPolicy() { check(this); return defaultPolicy; }
  }
  _extInterface('TrustedTypePolicyFactory', TrustedTypePolicyFactory);
  let factory = null;
  _extAttribute(globalThis, 'trustedTypes', function () {
    if (!factory) { factory = Object.create(TrustedTypePolicyFactory.prototype); factories.add(factory); }
    return factory;
  });
}

// ---- Cache Storage ----
//
// In-memory and scoped to the document: there is no service worker here, so a
// cache is only ever a store the page itself fills and reads. Nothing is
// allocated until `caches` is first read. Entries keep the response bytes, so
// what a page puts in is held until it deletes the entry or the document goes.
if (_extMissing(globalThis, 'caches')) {
  const cacheState = new WeakMap(); // Cache -> [{ url, method, vary, response }]
  const storages = new WeakMap();   // CacheStorage -> Map(name -> Cache)
  const toRequest = (input) => (input instanceof Request ? input : new Request(new URL(String(input), globalThis.location.href).href));
  const keyUrl = (url, options) => {
    const parsed = new URL(url);
    parsed.hash = '';
    if (options && options.ignoreSearch) parsed.search = '';
    return parsed.href;
  };
  const matches = (entry, request, options) => {
    if (!(options && options.ignoreMethod) && request.method !== 'GET') return false;
    if (keyUrl(entry.url, options) !== keyUrl(request.url, options)) return false;
    if (options && options.ignoreVary) return true;
    for (const name in entry.vary) {
      if ((request.headers.get(name) || '') !== entry.vary[name]) return false;
    }
    return true;
  };
  const revive = (stored) => new Response(stored.body.byteLength || stored.status === 200 ? stored.body.slice() : null,
    { status: stored.status, statusText: stored.statusText, headers: stored.headers });
  const rejectAsync = (fn) => function (...args) {
    try { return Promise.resolve(fn.apply(this, args)); } catch (error) { return Promise.reject(error); }
  };
  class Cache {
    constructor() { _extIllegal(); }
    match(request, options) {
      return this.matchAll(request, options).then(all => all[0]);
    }
    matchAll(request, options) {
      let entries;
      try { entries = _extBrand(cacheState, this); } catch (error) { return Promise.reject(error); }
      try {
        const wanted = request === undefined ? null : toRequest(request);
        return Promise.resolve(entries.filter(entry => !wanted || matches(entry, wanted, options)).map(entry => revive(entry.response)));
      } catch (error) { return Promise.reject(error); }
    }
    add(request) { return this.addAll([request]); }
    addAll(requests) {
      let entries;
      try { entries = _extBrand(cacheState, this); } catch (error) { return Promise.reject(error); }
      const list = Array.from(requests, toRequest);
      for (const request of list) {
        if (!/^https?:/.test(request.url) || request.method !== 'GET') {
          return Promise.reject(new TypeError("Failed to execute 'addAll' on 'Cache': Request scheme or method is unsupported"));
        }
      }
      return Promise.all(list.map(request => fetch(request).then(response => {
        if (!response.ok) throw new TypeError("Failed to execute 'addAll' on 'Cache': Request failed");
        return this.put(request, response);
      }))).then(() => undefined);
    }
    put(request, response) {
      let entries;
      try { entries = _extBrand(cacheState, this); } catch (error) { return Promise.reject(error); }
      let key;
      try {
        key = toRequest(request);
        if (!/^https?:/.test(key.url)) throw new TypeError("Failed to execute 'put' on 'Cache': Request scheme '" + new URL(key.url).protocol.slice(0, -1) + "' is unsupported");
        if (key.method !== 'GET') throw new TypeError("Failed to execute 'put' on 'Cache': Request method '" + key.method + "' is unsupported");
        if (!(response instanceof Response)) throw new TypeError("Failed to execute 'put' on 'Cache': parameter 2 is not of type 'Response'.");
        if (response.status === 206) throw new TypeError("Failed to execute 'put' on 'Cache': Partial response (status code 206) is unsupported");
        if (response.bodyUsed) throw new TypeError("Failed to execute 'put' on 'Cache': Response body is already used");
        if ((response.headers.get('vary') || '').split(',').some(v => v.trim() === '*')) throw new TypeError("Failed to execute 'put' on 'Cache': Vary header contains *");
      } catch (error) { return Promise.reject(error); }
      const vary = {};
      for (const name of (response.headers.get('vary') || '').split(',').map(v => v.trim().toLowerCase()).filter(Boolean)) {
        vary[name] = key.headers.get(name) || '';
      }
      const headers = {};
      response.headers.forEach((value, name) => { headers[name] = value; });
      const status = response.status, statusText = response.statusText;
      return response.arrayBuffer().then(buffer => {
        const stored = { url: key.url, method: 'GET', vary, response: { status, statusText, headers, body: new Uint8Array(buffer) } };
        for (let i = entries.length - 1; i >= 0; i--) if (matches(entries[i], key, null)) entries.splice(i, 1);
        entries.push(stored);
      });
    }
    delete(request, options) {
      let entries;
      try { entries = _extBrand(cacheState, this); } catch (error) { return Promise.reject(error); }
      try {
        const wanted = toRequest(request);
        let removed = false;
        for (let i = entries.length - 1; i >= 0; i--) if (matches(entries[i], wanted, options)) { entries.splice(i, 1); removed = true; }
        return Promise.resolve(removed);
      } catch (error) { return Promise.reject(error); }
    }
    keys(request, options) {
      let entries;
      try { entries = _extBrand(cacheState, this); } catch (error) { return Promise.reject(error); }
      try {
        const wanted = request === undefined ? null : toRequest(request);
        return Promise.resolve(entries.filter(entry => !wanted || matches(entry, wanted, options)).map(entry => new Request(entry.url)));
      } catch (error) { return Promise.reject(error); }
    }
  }
  _extInterface('Cache', Cache);
  class CacheStorage {
    constructor() { _extIllegal(); }
    open(cacheName) {
      let map;
      try { map = _extBrand(storages, this); } catch (error) { return Promise.reject(error); }
      const name = String(cacheName);
      let cache = map.get(name);
      if (!cache) { cache = Object.create(Cache.prototype); cacheState.set(cache, []); map.set(name, cache); }
      return Promise.resolve(cache);
    }
    has(cacheName) { return rejectAsync(function () { return _extBrand(storages, this).has(String(cacheName)); }).call(this); }
    delete(cacheName) { return rejectAsync(function () { return _extBrand(storages, this).delete(String(cacheName)); }).call(this); }
    keys() { return rejectAsync(function () { return Array.from(_extBrand(storages, this).keys()); }).call(this); }
    match(request, options) {
      let map;
      try { map = _extBrand(storages, this); } catch (error) { return Promise.reject(error); }
      if (options && options.cacheName !== undefined) {
        const cache = map.get(String(options.cacheName));
        return cache ? cache.match(request, options) : Promise.resolve(undefined);
      }
      return Array.from(map.values()).reduce(
        (found, cache) => found.then(hit => hit || cache.match(request, options)), Promise.resolve(undefined));
    }
  }
  _extInterface('CacheStorage', CacheStorage);
  let storage = null;
  _extAttribute(globalThis, 'caches', function () {
    // Like Chrome, only a secure context has cache storage.
    if (!globalThis.isSecureContext) return undefined;
    if (!storage) { storage = Object.create(CacheStorage.prototype); storages.set(storage, new Map()); }
    return storage;
  });
}

// ---- Cookie Store ----
//
// The asynchronous view of the same jar document.cookie reads and writes.
// `change` events report changes made through this API; a cookie set by a
// response or by document.cookie is not observed.
if (_extMissing(globalThis, 'cookieStore') && typeof EventTarget === 'function') {
  const stores = new WeakSet();
  const read = () => {
    const out = [];
    for (const part of String(globalThis.document.cookie || '').split(/;\s*/)) {
      if (!part) continue;
      const eq = part.indexOf('=');
      out.push({ name: eq < 0 ? '' : part.slice(0, eq), value: eq < 0 ? part : part.slice(eq + 1) });
    }
    return out;
  };
  const describe = (cookie) => ({ name: cookie.name, value: cookie.value, domain: null, path: '/', expires: null,
    secure: globalThis.location.protocol === 'https:', sameSite: 'lax', partitioned: false });
  let ChangeEvent = null;
  const notify = (store, changed, deleted) => {
    if (!ChangeEvent) return;
    queueMicrotask(() => {
      const event = new ChangeEvent('change', { changed, deleted });
      store.dispatchEvent(event);
    });
  };
  class CookieStore extends EventTarget {
    constructor() { _extIllegal(); super(); }
    get(name) {
      if (!stores.has(this)) return Promise.reject(new TypeError('Illegal invocation'));
      if (arguments.length < 1) return Promise.reject(new TypeError("Failed to execute 'get' on 'CookieStore': CookieStoreGetOptions must not be empty"));
      const wanted = name !== null && typeof name === 'object' ? name.name : name;
      try {
        const hit = read().find(cookie => wanted === undefined || cookie.name === String(wanted));
        return Promise.resolve(hit ? describe(hit) : null);
      } catch (error) { return Promise.reject(error); }
    }
    getAll(name) {
      if (!stores.has(this)) return Promise.reject(new TypeError('Illegal invocation'));
      const wanted = name !== null && typeof name === 'object' ? name.name : name;
      try {
        return Promise.resolve(read().filter(cookie => wanted === undefined || cookie.name === String(wanted)).map(describe));
      } catch (error) { return Promise.reject(error); }
    }
    set(name, value) {
      if (!stores.has(this)) return Promise.reject(new TypeError('Illegal invocation'));
      try {
        const options = name !== null && typeof name === 'object' ? name : { name, value };
        if (options.name === undefined || options.value === undefined) throw new TypeError("Failed to execute 'set' on 'CookieStore': required member name is undefined.");
        const cookieName = String(options.name), cookieValue = String(options.value);
        if (/[;\r\n\x00-\x08\x0a-\x1f\x7f]/.test(cookieName + cookieValue) || cookieName.includes('=')) {
          throw new TypeError("Failed to execute 'set' on 'CookieStore': Cookie name or value contains invalid characters.");
        }
        let text = cookieName + '=' + cookieValue + '; Path=' + (options.path === undefined ? '/' : String(options.path));
        if (options.domain != null) {
          const domain = String(options.domain);
          const host = globalThis.location.hostname;
          if (domain.startsWith('.') || !(host === domain || host.endsWith('.' + domain))) {
            throw new TypeError("Failed to execute 'set' on 'CookieStore': Cookie domain must domain-match current host");
          }
          text += '; Domain=' + domain;
        }
        if (options.expires != null) text += '; Expires=' + new Date(Number(options.expires)).toUTCString();
        const sameSite = options.sameSite === undefined ? 'strict' : String(options.sameSite);
        if (!['strict', 'lax', 'none'].includes(sameSite)) throw new TypeError("Failed to execute 'set' on 'CookieStore': The provided value '" + sameSite + "' is not a valid enum value of type CookieSameSite.");
        text += '; SameSite=' + sameSite[0].toUpperCase() + sameSite.slice(1);
        // Cookies written through this API are always Secure.
        text += '; Secure';
        const expired = options.expires != null && Number(options.expires) <= Date.now();
        globalThis.document.cookie = text;
        const cookie = describe({ name: cookieName, value: cookieValue });
        notify(this, expired ? [] : [cookie], expired ? [cookie] : []);
        return Promise.resolve(undefined);
      } catch (error) { return Promise.reject(error); }
    }
    delete(name) {
      if (!stores.has(this)) return Promise.reject(new TypeError('Illegal invocation'));
      try {
        const options = name !== null && typeof name === 'object' ? name : { name };
        if (options.name === undefined) throw new TypeError("Failed to execute 'delete' on 'CookieStore': required member name is undefined.");
        const cookieName = String(options.name);
        const existed = read().find(cookie => cookie.name === cookieName);
        globalThis.document.cookie = cookieName + '=; Path=' + (options.path === undefined ? '/' : String(options.path))
          + (options.domain != null ? '; Domain=' + String(options.domain) : '') + '; Expires=Thu, 01 Jan 1970 00:00:00 GMT';
        if (existed) notify(this, [], [describe(existed)]);
        return Promise.resolve(undefined);
      } catch (error) { return Promise.reject(error); }
    }
  }
  _extInterface('CookieStore', CookieStore);
  ChangeEvent = _extEvent('CookieChangeEvent', Event, {
    changed: { default: () => Object.freeze([]), convert: (list) => Object.freeze(Array.from(list)) },
    deleted: { default: () => Object.freeze([]), convert: (list) => Object.freeze(Array.from(list)) },
  });
  let store = null;
  _extAttribute(globalThis, 'cookieStore', function () {
    if (!globalThis.isSecureContext) return undefined;
    if (!store) {
      // EventTarget's constructor must run, so build through Reflect.construct
      // with the interface as new.target instead of calling the guarded ctor.
      store = Reflect.construct(EventTarget, [], CookieStore);
      stores.add(store);
      let onchange = null;
      Object.defineProperty(store, 'onchange', {
        get() { return onchange; },
        set(handler) {
          if (onchange) store.removeEventListener('change', onchange);
          onchange = typeof handler === 'function' ? handler : null;
          if (onchange) store.addEventListener('change', onchange);
        },
        enumerable: false, configurable: true,
      });
    }
    return store;
  });
}

// ---- Media: type support, MediaSource, MediaCapabilities, MediaSession ----
//
// The engine has no decoder: a media element ends in MEDIA_ERR_SRC_NOT_SUPPORTED
// when loaded. What is answered here is the question "which types does this
// browser build know", which pages ask before choosing a format, and the
// answers are the ones the Chrome build this engine presents as would give.
const _extMediaSupport = (function () {
  const CONTAINERS = {
    'video/mp4': ['avc1', 'avc3', 'mp4a', 'av01', 'vp09', 'opus', 'flac', 'mp3'],
    'audio/mp4': ['mp4a', 'opus', 'flac', 'mp3'],
    'video/x-m4v': ['avc1', 'avc3', 'mp4a'],
    'audio/x-m4a': ['mp4a'],
    'video/webm': ['vp8', 'vp9', 'vp09', 'av01', 'opus', 'vorbis'],
    'audio/webm': ['opus', 'vorbis'],
    'video/ogg': ['opus', 'vorbis', 'flac', 'vp8'],
    'audio/ogg': ['opus', 'vorbis', 'flac'],
    'application/ogg': ['opus', 'vorbis', 'flac'],
    'audio/mpeg': ['mp3'],
    'audio/mp3': ['mp3'],
    'audio/wav': ['1'],
    'audio/wave': ['1'],
    'audio/x-wav': ['1'],
    'audio/flac': ['flac'],
    'audio/aac': ['mp4a'],
  };
  // A type whose container implies its one codec is "probably" without a
  // codecs parameter.
  const UNAMBIGUOUS = new Set(['audio/mpeg', 'audio/mp3', 'audio/flac', 'audio/aac']);
  const MSE = new Set(['video/mp4', 'audio/mp4', 'video/webm', 'audio/webm', 'audio/mpeg', 'audio/aac']);
  const codecKnown = (codec, allowed) => {
    const family = codec.split('.')[0].toLowerCase();
    if (!allowed.includes(family)) return false;
    if (family === 'mp4a') {
      // AAC-LC / HE-AAC / HE-AACv2, MPEG-2 AAC-LC, MP3-in-MP4.
      return /^mp4a\.(40\.(2|5|29|02|05)|67|69|6b)$/i.test(codec) || codec.toLowerCase() === 'mp4a';
    }
    if (family === 'avc1' || family === 'avc3') return /^avc[13](\.[0-9a-f]{6})?$/i.test(codec);
    if (family === 'vp09') return /^vp09\.\d\d\.\d\d\.\d\d/.test(codec);
    if (family === 'av01') return /^av01\.\d\.\d\d[MH]\.\d\d/.test(codec);
    return true;
  };
  return function support(type, forMse) {
    const text = String(type);
    const semi = text.indexOf(';');
    const mime = (semi < 0 ? text : text.slice(0, semi)).trim().toLowerCase();
    const allowed = CONTAINERS[mime];
    if (!allowed || (forMse && !MSE.has(mime))) return '';
    const match = /;\s*codecs\s*=\s*("([^"]*)"|[^;]*)/i.exec(text);
    if (!match) return (UNAMBIGUOUS.has(mime) || forMse) ? 'probably' : 'maybe';
    const codecs = (match[2] !== undefined ? match[2] : match[1]).split(',').map(c => c.trim()).filter(Boolean);
    if (!codecs.length) return '';
    return codecs.every(codec => codecKnown(codec, allowed)) ? 'probably' : '';
  };
})();
if (typeof HTMLMediaElement === 'function') {
  _extOperation(HTMLMediaElement.prototype, 'canPlayType', function (type) {
    if (arguments.length < 1) throw new TypeError("Failed to execute 'canPlayType' on 'HTMLMediaElement': 1 argument required, but only 0 present.");
    return _extMediaSupport(type, false);
  });
}
if (typeof globalThis.MediaSource === 'undefined' && typeof EventTarget === 'function') {
  const sources = new WeakMap();
  const emptyList = (Interface, lists) => { const list = Reflect.construct(EventTarget, [], Interface); lists.add(list); return list; };
  const lists = new WeakSet();
  class SourceBufferList extends EventTarget {
    constructor() { _extIllegal(); super(); }
    get length() { if (!lists.has(this)) throw new TypeError('Illegal invocation'); return 0; }
  }
  _extInterface('SourceBufferList', SourceBufferList);
  class SourceBuffer extends EventTarget {
    constructor() { _extIllegal(); super(); }
  }
  _extInterface('SourceBuffer', SourceBuffer);
  // A MediaSource opens when a media element starts loading it. Elements here
  // cannot load media, so a source stays "closed" and the operations that
  // need an open source fail the way the specification says they do.
  class MediaSource extends EventTarget {
    constructor() { super(); sources.set(this, { duration: NaN, buffers: null, active: null }); }
    get sourceBuffers() { const s = _extBrand(sources, this); return s.buffers || (s.buffers = emptyList(SourceBufferList, lists)); }
    get activeSourceBuffers() { const s = _extBrand(sources, this); return s.active || (s.active = emptyList(SourceBufferList, lists)); }
    get readyState() { _extBrand(sources, this); return 'closed'; }
    get duration() { return _extBrand(sources, this).duration; }
    set duration(_value) {
      _extBrand(sources, this);
      throw new DOMException("Failed to set the 'duration' property on 'MediaSource': The MediaSource's readyState is not 'open'.", 'InvalidStateError');
    }
    addSourceBuffer(type) {
      _extBrand(sources, this);
      if (arguments.length < 1) throw new TypeError("Failed to execute 'addSourceBuffer' on 'MediaSource': 1 argument required, but only 0 present.");
      if (String(type) === '') throw new TypeError("Failed to execute 'addSourceBuffer' on 'MediaSource': The type provided is empty.");
      if (!_extMediaSupport(type, true)) {
        throw new DOMException("Failed to execute 'addSourceBuffer' on 'MediaSource': The type provided ('" + type + "') is unsupported.", 'NotSupportedError');
      }
      throw new DOMException("Failed to execute 'addSourceBuffer' on 'MediaSource': The MediaSource's readyState is not 'open'.", 'InvalidStateError');
    }
    removeSourceBuffer(_buffer) {
      _extBrand(sources, this);
      throw new DOMException("Failed to execute 'removeSourceBuffer' on 'MediaSource': The SourceBuffer provided is not contained in this MediaSource.", 'NotFoundError');
    }
    endOfStream(_error) {
      _extBrand(sources, this);
      throw new DOMException("Failed to execute 'endOfStream' on 'MediaSource': The MediaSource's readyState is not 'open'.", 'InvalidStateError');
    }
    setLiveSeekableRange(_start, _end) {
      _extBrand(sources, this);
      throw new DOMException("Failed to execute 'setLiveSeekableRange' on 'MediaSource': The MediaSource's readyState is not 'open'.", 'InvalidStateError');
    }
    clearLiveSeekableRange() {
      _extBrand(sources, this);
      throw new DOMException("Failed to execute 'clearLiveSeekableRange' on 'MediaSource': The MediaSource's readyState is not 'open'.", 'InvalidStateError');
    }
    static isTypeSupported(type) {
      if (arguments.length < 1) throw new TypeError("Failed to execute 'isTypeSupported' on 'MediaSource': 1 argument required, but only 0 present.");
      return _extMediaSupport(type, true) !== '';
    }
    static get canConstructInDedicatedWorker() { return true; }
  }
  _extInterface('MediaSource', MediaSource);
}
if (typeof globalThis.MediaCapabilities === 'undefined') {
  const instances = new WeakSet();
  const describe = (configuration, encoding) => {
    if (configuration === undefined || configuration === null || typeof configuration !== 'object') {
      throw new TypeError("Failed to execute '" + (encoding ? 'encodingInfo' : 'decodingInfo') + "' on 'MediaCapabilities': 1 argument required, but only 0 present.");
    }
    const kinds = encoding ? ['record', 'webrtc'] : ['file', 'media-source', 'webrtc'];
    if (!kinds.includes(configuration.type)) {
      throw new TypeError("Failed to execute '" + (encoding ? 'encodingInfo' : 'decodingInfo') + "' on 'MediaCapabilities': The provided value '" + configuration.type + "' is not a valid enum value.");
    }
    if (!configuration.audio && !configuration.video) {
      throw new TypeError("Failed to execute '" + (encoding ? 'encodingInfo' : 'decodingInfo') + "' on 'MediaCapabilities': The configuration dictionary has neither |video| nor |audio| specified and needs at least one of them.");
    }
    let supported = true;
    for (const track of [configuration.audio, configuration.video]) {
      if (!track) continue;
      if (typeof track.contentType !== 'string') throw new TypeError('The provided contentType is not valid.');
      if (!_extMediaSupport(track.contentType, configuration.type === 'media-source')) supported = false;
    }
    return { supported, smooth: supported, powerEfficient: supported, configuration };
  };
  class MediaCapabilities {
    constructor() { _extIllegal(); }
    decodingInfo(configuration) {
      if (!instances.has(this)) return Promise.reject(new TypeError('Illegal invocation'));
      try { return Promise.resolve(describe(configuration, false)); } catch (error) { return Promise.reject(error); }
    }
    encodingInfo(configuration) {
      if (!instances.has(this)) return Promise.reject(new TypeError('Illegal invocation'));
      // Nothing here encodes media.
      try { const info = describe(configuration, true); info.supported = info.smooth = info.powerEfficient = false; return Promise.resolve(info); }
      catch (error) { return Promise.reject(error); }
    }
  }
  _extInterface('MediaCapabilities', MediaCapabilities);
  let capabilities = null;
  // Replaces the placeholder object navigator carried before.
  try { delete globalThis.navigator.mediaCapabilities; } catch (_) {}
  _extAttribute(_extNavProto, 'mediaCapabilities', function () {
    if (!capabilities) { capabilities = Object.create(MediaCapabilities.prototype); instances.add(capabilities); }
    return capabilities;
  });
}
if (typeof globalThis.MediaSession === 'undefined') {
  const metadata = new WeakMap();
  class MediaMetadata {
    constructor(init) {
      const source = init === undefined || init === null ? {} : init;
      metadata.set(this, {
        title: source.title === undefined ? '' : String(source.title),
        artist: source.artist === undefined ? '' : String(source.artist),
        album: source.album === undefined ? '' : String(source.album),
        artwork: Object.freeze(Array.from(source.artwork || [], (image) => Object.freeze({
          src: new URL(String(image.src), globalThis.location.href).href,
          sizes: image.sizes === undefined ? '' : String(image.sizes),
          type: image.type === undefined ? '' : String(image.type),
        }))),
      });
    }
  }
  for (const key of ['title', 'artist', 'album']) {
    Object.defineProperty(MediaMetadata.prototype, key, {
      get() { return _extBrand(metadata, this)[key]; },
      set(value) { _extBrand(metadata, this)[key] = String(value); },
      enumerable: true, configurable: true,
    });
  }
  Object.defineProperty(MediaMetadata.prototype, 'artwork', {
    get() { return _extBrand(metadata, this).artwork; },
    set(value) { _extBrand(metadata, this).artwork = Object.freeze(Array.from(value, image => Object.freeze(Object.assign({}, image)))); },
    enumerable: true, configurable: true,
  });
  _extInterface('MediaMetadata', MediaMetadata);
  const sessions = new WeakMap();
  const ACTIONS = ['play', 'pause', 'seekbackward', 'seekforward', 'previoustrack', 'nexttrack', 'skipad', 'stop', 'seekto',
    'togglemicrophone', 'togglecamera', 'togglescreenshare', 'hangup', 'previousslide', 'nextslide', 'enterpictureinpicture', 'voiceactivity'];
  class MediaSession {
    constructor() { _extIllegal(); }
    get metadata() { return _extBrand(sessions, this).metadata; }
    set metadata(value) {
      const state = _extBrand(sessions, this);
      if (value !== null && !metadata.has(value)) throw new TypeError("Failed to set the 'metadata' property on 'MediaSession': Failed to convert value to 'MediaMetadata'.");
      state.metadata = value;
    }
    get playbackState() { return _extBrand(sessions, this).playbackState; }
    set playbackState(value) {
      const state = _extBrand(sessions, this);
      if (['none', 'paused', 'playing'].includes(value)) state.playbackState = value;
    }
    setActionHandler(action, handler) {
      const state = _extBrand(sessions, this);
      if (!ACTIONS.includes(action)) throw new TypeError("Failed to execute 'setActionHandler' on 'MediaSession': The provided value '" + action + "' is not a valid enum value of type MediaSessionAction.");
      if (handler === null || handler === undefined) state.handlers.delete(action); else state.handlers.set(action, handler);
    }
    setPositionState(_state) { _extBrand(sessions, this); }
    setMicrophoneActive(_active) { _extBrand(sessions, this); return Promise.resolve(); }
    setCameraActive(_active) { _extBrand(sessions, this); return Promise.resolve(); }
    setScreenshareActive(_active) { _extBrand(sessions, this); return Promise.resolve(); }
  }
  _extInterface('MediaSession', MediaSession);
  let session = null;
  if (_extMissing(globalThis.navigator, 'mediaSession')) {
    _extAttribute(_extNavProto, 'mediaSession', function () {
      if (!session) { session = Object.create(MediaSession.prototype); sessions.set(session, { metadata: null, playbackState: 'none', handlers: new Map() }); }
      return session;
    });
  }
}

// ---- Navigator: activation, scheduling, legacy quota ----

if (typeof globalThis.UserActivation === 'undefined') {
  // Tracked from trusted input events. Listeners go on at first use; the
  // event being dispatched at that moment (window.event) covers the very
  // common "ask from inside the click handler" case.
  const activations = new WeakSet();
  let tracking = false, hasBeenActive = false, lastActive = -Infinity;
  const TYPES = ['pointerdown', 'pointerup', 'mousedown', 'keydown', 'touchend', 'click'];
  const note = (event) => {
    if (!event || !event.isTrusted) return;
    if (event.type === 'keydown' && (event.key === 'Escape' || event.key === 'Esc')) return;
    hasBeenActive = true;
    lastActive = performance.now();
  };
  const observe = () => {
    if (!tracking) {
      tracking = true;
      for (const type of TYPES) globalThis.addEventListener(type, note, { capture: true, passive: true });
    }
    const current = globalThis.event;
    if (current && TYPES.includes(current.type)) note(current);
  };
  class UserActivation {
    constructor() { _extIllegal(); }
    get hasBeenActive() { if (!activations.has(this)) throw new TypeError('Illegal invocation'); observe(); return hasBeenActive; }
    // Transient activation lasts five seconds in Chrome.
    get isActive() { if (!activations.has(this)) throw new TypeError('Illegal invocation'); observe(); return performance.now() - lastActive < 5000; }
  }
  _extInterface('UserActivation', UserActivation);
  let activation = null;
  if (_extMissing(globalThis.navigator, 'userActivation')) {
    _extAttribute(_extNavProto, 'userActivation', function () {
      if (!activation) { activation = Object.create(UserActivation.prototype); activations.add(activation); observe(); }
      return activation;
    });
  }
}
if (typeof globalThis.Scheduling === 'undefined') {
  const instances = new WeakSet();
  class Scheduling {
    constructor() { _extIllegal(); }
    // Input is dispatched between tasks here, never queued behind one.
    isInputPending(_options) { if (!instances.has(this)) throw new TypeError('Illegal invocation'); return false; }
  }
  _extInterface('Scheduling', Scheduling);
  let scheduling = null;
  if (_extMissing(globalThis.navigator, 'scheduling')) {
    _extAttribute(_extNavProto, 'scheduling', function () {
      if (!scheduling) { scheduling = Object.create(Scheduling.prototype); instances.add(scheduling); }
      return scheduling;
    });
  }
}
if (_extMissing(globalThis.navigator, 'webkitTemporaryStorage')) {
  const quotas = new WeakMap();
  class DeprecatedStorageQuota {
    constructor() { _extIllegal(); }
    queryUsageAndQuota(success, failure) {
      const persistent = _extBrand(quotas, this).persistent;
      if (typeof success !== 'function') throw new TypeError("Failed to execute 'queryUsageAndQuota' on 'DeprecatedStorageQuota': parameter 1 is not of type 'Function'.");
      const estimate = globalThis.navigator.storage && typeof globalThis.navigator.storage.estimate === 'function'
        ? globalThis.navigator.storage.estimate() : Promise.resolve({ usage: 0, quota: 0 });
      estimate.then(
        (value) => success(persistent ? 0 : (value.usage || 0), persistent ? 0 : (value.quota || 0)),
        (error) => { if (typeof failure === 'function') failure(error); });
    }
    requestQuota(newQuota, success, failure) {
      const persistent = _extBrand(quotas, this).persistent;
      if (persistent) {
        // Persistent quota was removed from Chrome; the request is refused.
        if (typeof failure === 'function') queueMicrotask(() => failure(new DOMException('Persistent storage quota is not supported.', 'NotSupportedError')));
        return;
      }
      if (typeof success === 'function') queueMicrotask(() => success(0));
    }
  }
  _extInterface('DeprecatedStorageQuota', DeprecatedStorageQuota, { expose: false });
  for (const [name, persistent] of [['webkitTemporaryStorage', false], ['webkitPersistentStorage', true]]) {
    let quota = null;
    _extAttribute(_extNavProto, name, function () {
      if (!quota) { quota = Object.create(DeprecatedStorageQuota.prototype); quotas.set(quota, { persistent }); }
      return quota;
    });
  }
}
// ContentIndex exists only in Chrome for Android; a desktop identity does not
// have the interface.
if (typeof globalThis.ContentIndex === 'function' && Object.getOwnPropertyNames(globalThis.ContentIndex.prototype).length === 1) {
  delete globalThis.ContentIndex;
}

// ---- Document members ----

(function () {
  const proto = Document.prototype;
  const attribute = (name, get, set) => { if (_extMissing(proto, name)) _extAttribute(proto, name, get, set); };
  const operation = (name, fn) => { if (_extMissing(proto, name)) _extOperation(proto, name, fn); };
  // Fullscreen and picture-in-picture are available as features, but entering
  // either needs a display surface this engine does not have: nothing is ever
  // the fullscreen element, and requests are refused (see Element below).
  attribute('fullscreenEnabled', function () { return true; });
  attribute('webkitFullscreenEnabled', function () { return true; });
  attribute('fullscreenElement', function () { return null; });
  attribute('webkitFullscreenElement', function () { return null; });
  attribute('fullscreen', function () { return false; });
  attribute('webkitIsFullScreen', function () { return false; });
  attribute('pictureInPictureEnabled', function () { return true; });
  attribute('pictureInPictureElement', function () { return null; });
  attribute('pointerLockElement', function () { return null; });
  attribute('wasDiscarded', function () { return false; });
  attribute('prerendering', function () { return false; });
  attribute('xmlEncoding', function () { return null; });
  attribute('xmlVersion', function () { return null; });
  attribute('xmlStandalone', function () { return false; });
  attribute('rootElement', function () { return null; });
  operation('exitFullscreen', function () { return Promise.reject(new TypeError('Document not active')); });
  operation('webkitExitFullscreen', function () {});
  operation('webkitCancelFullScreen', function () {});
  operation('exitPictureInPicture', function () {
    return _extRejected('InvalidStateError', "Failed to execute 'exitPictureInPicture' on 'Document': There is no Picture-in-Picture element in this document.");
  });
  operation('exitPointerLock', function () {});
  // First-party documents always have access to their own storage.
  operation('hasStorageAccess', function () { return Promise.resolve(true); });
  operation('requestStorageAccess', function () { return Promise.resolve(undefined); });
  operation('hasUnpartitionedCookieAccess', function () { return Promise.resolve(true); });
  const designModes = new WeakMap();
  attribute('designMode', function () { return designModes.get(this) || 'off'; }, function (value) {
    const mode = String(value).toLowerCase();
    if (mode === 'on' || mode === 'off') designModes.set(this, mode);
  });
  attribute('dir', function () {
    const root = this.documentElement;
    const value = root ? String(root.getAttribute('dir') || '').toLowerCase() : '';
    return value === 'ltr' || value === 'rtl' || value === 'auto' ? value : '';
  }, function (value) { if (this.documentElement) this.documentElement.setAttribute('dir', String(value)); });
  attribute('lastModified', function () {
    // No Last-Modified header is kept, so this is the current time, which is
    // what a browser reports for a document served without one.
    const now = new Date();
    const two = (n) => String(n).padStart(2, '0');
    return two(now.getMonth() + 1) + '/' + two(now.getDate()) + '/' + now.getFullYear() + ' '
      + two(now.getHours()) + ':' + two(now.getMinutes()) + ':' + two(now.getSeconds());
  });
  attribute('anchors', function () { return this.querySelectorAll('a[name]'); });
  attribute('embeds', function () { return this.querySelectorAll('embed'); });
  attribute('plugins', function () { return this.querySelectorAll('embed'); });
  attribute('applets', function () { return this.querySelectorAll('applet:not(*)'); });
  // Editing commands: nothing is editable through execCommand here, so no
  // command is ever enabled, active or valued.
  operation('queryCommandEnabled', function (_command) { return false; });
  operation('queryCommandIndeterm', function (_command) { return false; });
  operation('queryCommandState', function (_command) { return false; });
  operation('queryCommandValue', function (_command) { return ''; });
})();

// ---- Element members ----

(function () {
  const element = Element.prototype;
  const html = _extHtmlProto;
  const attribute = (proto, name, get, set) => { if (_extMissing(proto, name)) _extAttribute(proto, name, get, set); };
  const operation = (proto, name, fn) => { if (_extMissing(proto, name)) _extOperation(proto, name, fn); };
  const reflectString = (proto, name, attr) => attribute(proto, name,
    function () { return this.getAttribute(attr) || ''; },
    function (value) { this.setAttribute(attr, String(value)); });
  const reflectEnum = (proto, name, attr, allowed) => attribute(proto, name,
    function () { const v = String(this.getAttribute(attr) || '').toLowerCase(); return allowed.includes(v) ? v : ''; },
    function (value) { this.setAttribute(attr, String(value)); });
  const reflectBoolean = (proto, name, attr) => attribute(proto, name,
    function () { return this.hasAttribute(attr); },
    function (value) { if (value) this.setAttribute(attr, ''); else this.removeAttribute(attr); });

  reflectBoolean(html, 'inert', 'inert');
  reflectString(html, 'nonce', 'nonce');
  reflectEnum(html, 'enterKeyHint', 'enterkeyhint', ['enter', 'done', 'go', 'next', 'previous', 'search', 'send']);
  reflectEnum(html, 'inputMode', 'inputmode', ['none', 'text', 'tel', 'url', 'email', 'numeric', 'decimal', 'search']);
  reflectEnum(html, 'virtualKeyboardPolicy', 'virtualkeyboardpolicy', ['auto', 'manual']);
  reflectString(html, 'autocapitalize', 'autocapitalize');
  attribute(html, 'writingSuggestions', function () {
    const v = String(this.getAttribute('writingsuggestions') || '').toLowerCase();
    return v === 'false' ? 'false' : 'true';
  }, function (value) { this.setAttribute('writingsuggestions', String(value)); });
  attribute(html, 'translate', function () {
    for (let node = this; node && node.nodeType === 1; node = node.parentNode) {
      const v = node.getAttribute('translate');
      if (v === null) continue;
      const lower = v.toLowerCase();
      if (lower === 'no') return false;
      if (lower === 'yes' || lower === '') return true;
    }
    return true;
  }, function (value) { this.setAttribute('translate', value ? 'yes' : 'no'); });
  attribute(html, 'spellcheck', function () {
    for (let node = this; node && node.nodeType === 1; node = node.parentNode) {
      const v = node.getAttribute('spellcheck');
      if (v === null) continue;
      const lower = v.toLowerCase();
      if (lower === 'false') return false;
      if (lower === 'true' || lower === '') return true;
    }
    return true;
  }, function (value) { this.setAttribute('spellcheck', value ? 'true' : 'false'); });
  attribute(html, 'draggable', function () {
    const v = String(this.getAttribute('draggable') || '').toLowerCase();
    if (v === 'true') return true;
    if (v === 'false') return false;
    const tag = this.localName;
    return tag === 'img' || (tag === 'a' && this.hasAttribute('href'));
  }, function (value) { this.setAttribute('draggable', value ? 'true' : 'false'); });
  const editableState = (el) => {
    const v = el.getAttribute('contenteditable');
    if (v === null) return 'inherit';
    const lower = v.toLowerCase();
    if (lower === '' || lower === 'true') return 'true';
    if (lower === 'false') return 'false';
    if (lower === 'plaintext-only') return 'plaintext-only';
    return 'inherit';
  };
  attribute(html, 'contentEditable', function () { return editableState(this); }, function (value) {
    const lower = String(value).toLowerCase();
    if (lower === 'inherit') this.removeAttribute('contenteditable');
    else if (lower === 'true' || lower === 'false' || lower === 'plaintext-only') this.setAttribute('contenteditable', lower);
    else throw new DOMException("Failed to set the 'contentEditable' property on 'HTMLElement': The value provided ('" + value + "') is not one of 'true', 'false', 'plaintext-only', or 'inherit'.", 'SyntaxError');
  });
  attribute(html, 'isContentEditable', function () {
    for (let node = this; node && node.nodeType === 1; node = node.parentNode) {
      const state = editableState(node);
      if (state === 'true' || state === 'plaintext-only') return true;
      if (state === 'false') return false;
    }
    const doc = this.ownerDocument;
    return !!doc && doc.designMode === 'on';
  });
  attribute(html, 'outerText', function () { return this.innerText; }, function (value) {
    const parent = this.parentNode;
    if (!parent) throw new DOMException("Failed to set the 'outerText' property on 'HTMLElement': The element has no parent.", 'NoModificationAllowedError');
    parent.replaceChild(this.ownerDocument.createTextNode(String(value)), this);
  });

  // `part` is a token list over the part attribute, like classList.
  if (_extMissing(element, 'part') && typeof DOMTokenList === 'function') {
    const parts = new WeakMap();
    _extAttribute(element, 'part', function () {
      let list = parts.get(this);
      if (!list) { list = new DOMTokenList(this, 'part'); parts.set(this, list); }
      return list;
    }, function (value) { this.setAttribute('part', String(value)); });
  }
  operation(element, 'hasAttributeNS', function (namespace, localName) {
    if (arguments.length < 2) throw new TypeError("Failed to execute 'hasAttributeNS' on 'Element': 2 arguments required, but only " + arguments.length + " present.");
    return this.getAttributeNS(namespace === undefined ? null : namespace, String(localName)) !== null;
  });
  // moveBefore keeps element state across the move. State (focus, frames,
  // animations) already survives an insertBefore of a connected node here, so
  // the operation is the pre-checks of the specification plus that insert,
  // made through the public method so a patched insertBefore still sees it.
  const moveBefore = function (node, child) {
    if (arguments.length < 2) throw new TypeError("Failed to execute 'moveBefore' on '" + (this.nodeType === 1 ? 'Element' : this.nodeType === 9 ? 'Document' : 'DocumentFragment') + "': 2 arguments required, but only " + arguments.length + " present.");
    if (!(node instanceof Node)) throw new TypeError("Failed to execute 'moveBefore': parameter 1 is not of type 'Node'.");
    if (child !== null && child !== undefined && child.parentNode !== this) {
      throw new DOMException("Failed to execute 'moveBefore': The node before which the new node is to be inserted is not a child of this node.", 'NotFoundError');
    }
    if (node.nodeType !== 1 && node.nodeType !== 3 && node.nodeType !== 4 && node.nodeType !== 7 && node.nodeType !== 8) {
      throw new DOMException("Failed to execute 'moveBefore': The node to be moved is not an Element or CharacterData.", 'HierarchyRequestError');
    }
    if (node.contains(this)) throw new DOMException("Failed to execute 'moveBefore': The new child element contains the parent.", 'HierarchyRequestError');
    const root = (n) => (typeof n.getRootNode === 'function' ? n.getRootNode({ composed: true }) : null);
    if (this.isConnected !== node.isConnected || root(this) !== root(node)) {
      throw new DOMException("Failed to execute 'moveBefore': State-preserving atomic move cannot be performed on nodes participating in an invalid hierarchy.", 'HierarchyRequestError');
    }
    this.insertBefore(node, child === undefined ? null : child);
  };
  for (const proto of [element, Document.prototype, DocumentFragment.prototype]) {
    if (_extMissing(proto, 'moveBefore')) _extOperation(proto, 'moveBefore', function (node, child) { return moveBefore.apply(this, arguments); });
  }

  // Slottables report the slot they are assigned to in an open shadow tree
  // (a closed tree keeps its slots private, as the specification requires).
  const assignedSlot = function () {
    const host = this.parentNode;
    if (!host || host.nodeType !== 1) return null;
    const root = host.shadowRoot;
    if (!root) return null;
    const slots = root.querySelectorAll('slot');
    for (let i = 0; i < slots.length; i++) {
      const assigned = slots[i].assignedNodes();
      for (let j = 0; j < assigned.length; j++) if (assigned[j] === this) return slots[i];
    }
    return null;
  };
  if (_extMissing(element, 'assignedSlot')) _extAttribute(element, 'assignedSlot', function () { return assignedSlot.call(this); });
  if (typeof Text === 'function' && _extMissing(Text.prototype, 'assignedSlot')) {
    _extAttribute(Text.prototype, 'assignedSlot', function () { return assignedSlot.call(this); });
  }

  // Fullscreen and pointer lock need a display and a real pointer.
  operation(element, 'requestFullscreen', function (_options) {
    const target = this;
    queueMicrotask(() => {
      try { target.dispatchEvent(new Event('fullscreenerror', { bubbles: true, composed: true })); } catch (_) {}
    });
    return Promise.reject(new TypeError('Fullscreen request denied'));
  });
  operation(element, 'webkitRequestFullscreen', function (_options) {});
  operation(element, 'webkitRequestFullScreen', function (_options) {});
  operation(element, 'requestPointerLock', function (_options) {
    return _extRejected('NotSupportedError', 'Pointer lock is not available.');
  });
  // Pointer capture: the mouse (pointerId 1) is always an active pointer.
  // Capture is recorded and announced; events are still dispatched to the
  // element under the pointer.
  let captures = null;
  operation(element, 'setPointerCapture', function (pointerId) {
    if (arguments.length < 1) throw new TypeError("Failed to execute 'setPointerCapture' on 'Element': 1 argument required, but only 0 present.");
    pointerId = pointerId | 0;
    if (pointerId !== 1) throw new DOMException("Failed to execute 'setPointerCapture' on 'Element': No active pointer with the given id is found.", 'NotFoundError');
    if (!this.isConnected) throw new DOMException("Failed to execute 'setPointerCapture' on 'Element': InvalidStateError", 'InvalidStateError');
    if (!captures) captures = new Map();
    const previous = captures.get(pointerId);
    if (previous === this) return;
    captures.set(pointerId, this);
    const fire = (target, type) => { try { target.dispatchEvent(new PointerEvent(type, { pointerId, bubbles: true, composed: true, pointerType: 'mouse', isPrimary: true })); } catch (_) {} };
    queueMicrotask(() => { if (previous) fire(previous, 'lostpointercapture'); fire(this, 'gotpointercapture'); });
  });
  operation(element, 'releasePointerCapture', function (pointerId) {
    if (arguments.length < 1) throw new TypeError("Failed to execute 'releasePointerCapture' on 'Element': 1 argument required, but only 0 present.");
    pointerId = pointerId | 0;
    if (pointerId !== 1) throw new DOMException("Failed to execute 'releasePointerCapture' on 'Element': No active pointer with the given id is found.", 'NotFoundError');
    if (!captures || captures.get(pointerId) !== this) return;
    captures.delete(pointerId);
    queueMicrotask(() => { try { this.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId, bubbles: true, composed: true, pointerType: 'mouse', isPrimary: true })); } catch (_) {} });
  });
  operation(element, 'hasPointerCapture', function (pointerId) {
    return !!captures && captures.get(pointerId | 0) === this;
  });
})();

// ---- CSS Typed OM (the declared and computed style maps) ----

if (typeof globalThis.CSSStyleValue === 'undefined') {
  const styleValues = new WeakMap(); // value -> { text } | { value, unit }
  class CSSStyleValue {
    constructor() { _extIllegal(); }
    toString() { const v = _extBrand(styleValues, this); return v.unit !== undefined ? unitText(v.value, v.unit) : v.text; }
    static parse(property, cssText) {
      if (arguments.length < 2) throw new TypeError("Failed to execute 'parse' on 'CSSStyleValue': 2 arguments required, but only " + arguments.length + " present.");
      return parseValue(String(cssText));
    }
    static parseAll(property, cssText) {
      if (arguments.length < 2) throw new TypeError("Failed to execute 'parseAll' on 'CSSStyleValue': 2 arguments required, but only " + arguments.length + " present.");
      return [parseValue(String(cssText))];
    }
  }
  _extInterface('CSSStyleValue', CSSStyleValue);
  const unitText = (value, unit) => String(value) + (unit === 'number' ? '' : unit === 'percent' ? '%' : unit);
  class CSSNumericValue extends CSSStyleValue {}
  _extInterface('CSSNumericValue', CSSNumericValue);
  class CSSUnitValue extends CSSNumericValue {
    constructor(value, unit) {
      if (arguments.length < 2) throw new TypeError("Failed to construct 'CSSUnitValue': 2 arguments required, but only " + arguments.length + " present.");
      const out = Object.create(new.target.prototype);
      styleValues.set(out, { value: +value, unit: String(unit).toLowerCase() });
      return out;
    }
    get value() { return _extBrand(styleValues, this).value; }
    set value(v) { _extBrand(styleValues, this).value = +v; }
    get unit() { return _extBrand(styleValues, this).unit; }
  }
  _extInterface('CSSUnitValue', CSSUnitValue);
  class CSSKeywordValue extends CSSStyleValue {
    constructor(keyword) {
      if (arguments.length < 1) throw new TypeError("Failed to construct 'CSSKeywordValue': 1 argument required, but only 0 present.");
      if (String(keyword) === '') throw new TypeError("Failed to construct 'CSSKeywordValue': CSSKeywordValue does not support empty strings");
      const out = Object.create(new.target.prototype);
      styleValues.set(out, { text: String(keyword) });
      return out;
    }
    get value() { return _extBrand(styleValues, this).text; }
    set value(v) { _extBrand(styleValues, this).text = String(v); }
  }
  _extInterface('CSSKeywordValue', CSSKeywordValue);
  function parseValue(text) {
    text = text.trim();
    const numeric = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|[a-z]+)?$/i.exec(text);
    if (numeric) return new CSSUnitValue(parseFloat(numeric[1]), numeric[2] === '%' ? 'percent' : (numeric[2] || 'number'));
    if (/^-?[a-z_][a-z0-9_-]*$/i.test(text)) return new CSSKeywordValue(text);
    const out = Object.create(CSSStyleValue.prototype);
    styleValues.set(out, { text });
    return out;
  }
  // A map is a view over a CSSStyleDeclaration, read at call time.
  const maps = new WeakMap(); // map -> () => CSSStyleDeclaration
  const dashed = (property) => {
    property = String(property);
    return property.startsWith('--') ? property : property.toLowerCase();
  };
  const names = (style) => { const out = []; for (let i = 0; i < style.length; i++) out.push(style[i]); return out.sort(); };
  class StylePropertyMapReadOnly {
    constructor() { _extIllegal(); }
    get size() { return _extBrand(maps, this)().length; }
    get(property) {
      const text = _extBrand(maps, this)().getPropertyValue(dashed(property));
      return text === '' ? undefined : parseValue(text);
    }
    getAll(property) { const value = this.get(property); return value === undefined ? [] : [value]; }
    has(property) { return _extBrand(maps, this)().getPropertyValue(dashed(property)) !== ''; }
    entries() { const style = _extBrand(maps, this)(); return names(style).map(name => [name, [parseValue(style.getPropertyValue(name))]])[Symbol.iterator](); }
    keys() { return names(_extBrand(maps, this)())[Symbol.iterator](); }
    values() { const style = _extBrand(maps, this)(); return names(style).map(name => [parseValue(style.getPropertyValue(name))])[Symbol.iterator](); }
    forEach(callback, thisArg) { for (const [name, value] of this.entries()) callback.call(thisArg, value, name, this); }
    [Symbol.iterator]() { return this.entries(); }
  }
  _extInterface('StylePropertyMapReadOnly', StylePropertyMapReadOnly);
  class StylePropertyMap extends StylePropertyMapReadOnly {
    set(property, ...values) {
      const style = _extBrand(maps, this)();
      if (arguments.length < 2) throw new TypeError("Failed to execute 'set' on 'StylePropertyMap': 2 arguments required, but only " + arguments.length + " present.");
      style.setProperty(dashed(property), values.map(String).join(' '));
    }
    append(property, ...values) {
      const style = _extBrand(maps, this)();
      const name = dashed(property);
      const current = style.getPropertyValue(name);
      style.setProperty(name, (current ? current + ', ' : '') + values.map(String).join(', '));
    }
    delete(property) { _extBrand(maps, this)().removeProperty(dashed(property)); }
    clear() { const style = _extBrand(maps, this)(); for (const name of names(style)) style.removeProperty(name); }
  }
  _extInterface('StylePropertyMap', StylePropertyMap);
  const declared = new WeakMap();
  if (_extMissing(Element.prototype, 'attributeStyleMap')) {
    _extAttribute(_extHtmlProto, 'attributeStyleMap', function () {
      let map = declared.get(this);
      if (!map) {
        map = Object.create(StylePropertyMap.prototype);
        const element = this;
        maps.set(map, () => element.style);
        declared.set(this, map);
      }
      return map;
    });
  }
  if (_extMissing(Element.prototype, 'computedStyleMap')) {
    _extOperation(Element.prototype, 'computedStyleMap', function () {
      const map = Object.create(StylePropertyMapReadOnly.prototype);
      const element = this;
      maps.set(map, () => globalThis.getComputedStyle(element));
      return map;
    });
  }
}

// ---- Location: ancestorOrigins and the interface object ----

if (typeof globalThis.DOMStringList === 'undefined') {
  const lists = new WeakMap();
  class DOMStringList {
    constructor() { _extIllegal(); }
    get length() { return _extBrand(lists, this).length; }
    item(index) { const v = _extBrand(lists, this)[index >>> 0]; return v === undefined ? null : v; }
    contains(string) { return _extBrand(lists, this).includes(String(string)); }
    [Symbol.iterator]() { return _extBrand(lists, this)[Symbol.iterator](); }
  }
  _extInterface('DOMStringList', DOMStringList);
  const locationObject = globalThis.location;
  if (locationObject && _extMissing(locationObject, 'ancestorOrigins')) {
    let origins = null;
    const target = Object.getPrototypeOf(locationObject) !== Object.prototype ? Object.getPrototypeOf(locationObject) : locationObject;
    _extAttribute(target, 'ancestorOrigins', function () {
      if (!origins) {
        // One entry per ancestor browsing context, nearest first.
        const values = [];
        try {
          for (let w = globalThis; w.parent && w.parent !== w && values.length < 32; w = w.parent) {
            let origin = 'null';
            try { origin = w.parent.location.origin; } catch (_) {}
            values.push(origin);
          }
        } catch (_) {}
        origins = Object.create(DOMStringList.prototype);
        lists.set(origins, values);
        values.forEach((value, index) => Object.defineProperty(origins, index, { value, enumerable: true, configurable: true }));
      }
      return origins;
    });
  }
}
if (typeof globalThis.Location === 'undefined' && globalThis.location) {
  // The interface object for the one Location a realm has.
  const locationObject = globalThis.location;
  const Location = function Location() { _extIllegal(); };
  const proto = Object.getPrototypeOf(locationObject);
  if (proto && proto !== Object.prototype) {
    Location.prototype = proto;
    try { Object.defineProperty(proto, 'constructor', { value: Location, writable: true, enumerable: false, configurable: true }); } catch (_) {}
  } else {
    Object.defineProperty(Location, Symbol.hasInstance, { value: (value) => value === globalThis.location });
    Object.defineProperty(Location.prototype, Symbol.toStringTag, { value: 'Location', configurable: true });
  }
  Object.defineProperty(globalThis, 'Location', { value: Location, writable: true, enumerable: false, configurable: true });
}
