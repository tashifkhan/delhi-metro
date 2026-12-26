/**
 * Runs a page's own scripts against its own HTML, without a browser.
 *
 * Reads `{ tree, scripts, scenario }` as JSON on stdin and prints what the
 * scenario returns. It covers only the parts of the DOM the docs pages use.
 * What matters is kept faithful: events bubble, and disabling the focused
 * element drops focus to the body.
 */
const vm = require('node:vm');

const { tree, scripts, scenario } = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
const document = { listeners: {}, activeElement: null };
const window = { listeners: {} };
const listen = (target) => (type, handler) => (target.listeners[type] ??= []).push(handler);

function matchesOne(element, compound) {
  return (compound.match(/:not\([^)]*\)|\[[^\]]*\]|[.#]?[\w-]+/g) ?? []).every((part) => {
    if (part.startsWith(':not(')) return !matchesOne(element, part.slice(5, -1));
    if (part.startsWith('#')) return element.id === part.slice(1);
    if (part.startsWith('.')) return element.className.split(/\s+/).includes(part.slice(1));
    if (!part.startsWith('[')) return element.tagName === part.toUpperCase();
    const [, name, operator, value] = part.match(/^\[([\w-]+)(?:([$^]?=)"?([^"\]]*)"?)?\]$/);
    const actual = element.getAttribute(name);
    if (actual === null || !operator) return actual !== null;
    return { '=': actual === value, '$=': actual.endsWith(value), '^=': actual.startsWith(value) }[operator];
  });
}

class Element {
  constructor(tag, attributes = {}) {
    Object.assign(this, { tagName: tag.toUpperCase(), attributes: { ...attributes }, children: [], parent: null, listeners: {} });
    this.addEventListener = listen(this);
    this.value = attributes.value ?? '';
  }
  get id() { return this.attributes.id ?? ''; }
  get className() { return this.attributes.class ?? ''; }
  set className(value) { this.attributes.class = value; }
  get dataset() {
    return Object.fromEntries(Object.entries(this.attributes).filter(([k]) => k.startsWith('data-')).map(([k, v]) => [k.slice(5), v]));
  }
  get hash() { return (this.attributes.href ?? '').replace(/^[^#]*/, ''); }
  get elements() { return Object.fromEntries(this.querySelectorAll('input').map((input) => [input.getAttribute('name'), input])); }
  get textContent() { return this.children.map((child) => (typeof child === 'string' ? child : child.textContent)).join(''); }
  set textContent(value) { this.children = [String(value)]; }
  set innerHTML(value) { this.children = [String(value).replace(/<[^>]*>/g, '')]; }
  getAttribute(name) { return this.attributes[name] ?? null; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  removeAttribute(name) { delete this.attributes[name]; }
  matches(selector) {
    const parts = selector.trim().split(/\s+/);
    if (!matchesOne(this, parts.pop())) return false;
    let above = this.parent;
    while (parts.length && above) {
      if (matchesOne(above, parts.at(-1))) parts.pop();
      above = above.parent;
    }
    return parts.length === 0;
  }
  closest(selector) { return this.matches(selector) ? this : (this.parent?.closest(selector) ?? null); }
  *descendants() {
    for (const child of this.children) if (child instanceof Element) { yield child; yield* child.descendants(); }
  }
  querySelectorAll(selector) { return [...this.descendants()].filter((element) => element.matches(selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  appendChild(child) { child.parent = this; this.children.push(child); }
  focus() { document.activeElement = this; }
  scrollIntoView() {}
  reportValidity() { return true; }
  fire(type) {
    const event = { type, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    for (let at = this; at; at = at.parent) for (const handler of at.listeners[type] ?? []) handler.call(at, event);
    for (const handler of document.listeners[type] ?? []) handler(event);
    return !event.defaultPrevented;
  }
  click() {
    if (this.disabled || !this.fire('click')) return;
    if (this.tagName === 'BUTTON' && this.getAttribute('type') !== 'button') this.closest('form')?.fire('submit');
    if (this.tagName === 'A' && this.hash && this.hash !== location.hash) {
      location.hash = this.hash;
      for (const handler of window.listeners.hashchange ?? []) handler({});
    }
  }
}
for (const name of ['hidden', 'open', 'disabled']) {
  Object.defineProperty(Element.prototype, name, {
    get() { return name in this.attributes; },
    set(on) {
      if (on) this.attributes[name] = '';
      else delete this.attributes[name];
      if (on && name === 'disabled' && document.activeElement === this) document.activeElement = document.body;
    },
  });
}

function build([tag, attributes, children]) {
  const element = new Element(tag, attributes);
  for (const child of children) {
    if (typeof child === 'string') element.children.push(child);
    else element.appendChild(build(child));
  }
  return element;
}

const root = build(tree);
const location = { hash: '' };
Object.assign(document, {
  addEventListener: listen(document),
  createElement: (tag) => new Element(tag),
  getElementById: (id) => [...root.descendants()].find((element) => element.id === id) ?? null,
  querySelector: (selector) => root.querySelector(selector),
  querySelectorAll: (selector) => root.querySelectorAll(selector),
  body: root.querySelector('body'),
});
document.activeElement = document.body;

/** Requests stay open until the scenario settles them. */
const requests = [];
const context = vm.createContext({
  document,
  location,
  requests,
  addEventListener: listen(window),
  fetch: (url) => new Promise((resolve, reject) => requests.push({ url, resolve, reject })),
  FormData: class {
    constructor(form) { this.inputs = form.querySelectorAll('input'); }
    forEach(visit) { this.inputs.forEach((input) => visit(input.value, input.getAttribute('name'))); }
  },
  IntersectionObserver: class { observe() {} },
  localStorage: { getItem: () => null, setItem() {} },
  URLSearchParams,
  performance,
  setTimeout,
  settled: () => new Promise((resolve) => setImmediate(resolve)),
});
for (const script of scripts) vm.runInContext(script, context);
vm.runInContext(`(async () => { ${scenario} })()`, context).then((result) => console.log(JSON.stringify(result)));
