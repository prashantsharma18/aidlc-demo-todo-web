// Story 2.2: the "Download" button.
import { test } from "node:test";
import assert from "node:assert/strict";
import { API_URL, MESSAGES, TEXT_URL, startPage } from "../app.mjs";

class FakeElement {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.className = "";
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.value = "";
    this._text = "";
    this._listeners = {};
    this.parent = null;
  }
  addEventListener(type, listener) {
    (this._listeners[type] ??= []).push(listener);
  }
  async dispatch(type, target = this) {
    const event = { type, target, preventDefault() {} };
    await Promise.all((this._listeners[type] ?? []).map((listener) => listener(event)));
  }
  focus() {}
  scrollIntoView() {}
  appendChild(child) {
    child.remove();
    this.children.push(child);
    child.parent = this;
    return child;
  }
  replaceChildren(...children) {
    for (const child of this.children) child.parent = null;
    this.children = children;
    for (const child of children) child.parent = this;
    this._text = "";
  }
  remove() {
    if (!this.parent) return;
    this.parent.children = this.parent.children.filter((c) => c !== this);
    this.parent = null;
  }
  get textContent() {
    return this._text + this.children.map((c) => c.textContent).join("");
  }
  set textContent(value) {
    this.children = [];
    this._text = String(value);
  }
}

function fakeDocument() {
  const doc = {};
  doc.createElement = (tag) => new FakeElement(tag);
  doc.getElementById = (id) => doc.elements[id] ?? null;
  doc.elements = Object.fromEntries(
    [
      ["add-form", "form"], ["title", "input"], ["add", "button"], ["message", "p"], ["left", "p"], ["list", "ul"],
      ["show-all", "button"], ["show-left", "button"], ["clear-done", "button"], ["download", "button"],
    ].map(([id, tag]) => [id, new FakeElement(tag)]),
  );
  doc.elements.message.hidden = true;
  doc.elements.left.hidden = true;
  return doc;
}

const ITEMS = [
  { id: 1, title: "Buy milk", done: false },
  { id: 2, title: "Call mum", done: true },
  { id: 3, title: "Pay rent", done: false },
];
const TEXT = "[ ] Buy milk\n[x] Call mum\n[ ] Pay rent\n";

function response(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body, text: async () => body };
}

// A fake service: the list answers `items`; the text address answers `onText()`.
function service(onText, calls = []) {
  return async (url, init = {}) => {
    calls.push([url, init.method ?? "GET"]);
    if (url === API_URL) return response(200, { items: ITEMS });
    if (url === TEXT_URL) return onText();
    throw new Error("unexpected call");
  };
}

const shownTitles = (doc) =>
  doc.elements.list.children.filter((li) => li.className !== "empty").map((li) => li.children[0].children[1].textContent);

test("E02-REQ-14, E02-REQ-11: Download saves the text from the text address as todo.txt", async () => {
  const doc = fakeDocument();
  const saved = [];
  const calls = [];
  await startPage(doc, service(() => response(200, TEXT), calls), () => false, (text, name) => saved.push([text, name]));
  await doc.elements.download.dispatch("click");
  assert.deepEqual(saved, [[TEXT, "todo.txt"]]);
  assert.deepEqual(calls.at(-1), [TEXT_URL, "GET"]);
  assert.equal(TEXT_URL, `${API_URL}.txt`);
});

test("E02-REQ-11: with Left chosen, Download still saves the whole list and changes nothing on the page", async () => {
  const doc = fakeDocument();
  const saved = [];
  await startPage(doc, service(() => response(200, TEXT)), () => false, (text) => saved.push(text));
  await doc.elements["show-left"].dispatch("click");
  const before = shownTitles(doc);
  const leftBefore = doc.elements.left.textContent;
  await doc.elements.download.dispatch("click");
  assert.deepEqual(saved, [TEXT]);
  assert.deepEqual(shownTitles(doc), before);
  assert.equal(doc.elements.left.textContent, leftBefore);
  assert.equal(doc.elements["show-left"].className, "chosen");
  assert.equal(doc.elements.message.hidden, true);
});

test("E02-REQ-12: with the service stopped, Download says it can't reach it, saves nothing, changes nothing", async () => {
  const doc = fakeDocument();
  const saved = [];
  await startPage(doc, service(() => { throw new Error("down"); }), () => false, (text) => saved.push(text));
  const before = shownTitles(doc);
  await doc.elements.download.dispatch("click");
  assert.equal(doc.elements.message.textContent, "Can't reach the to-do service. Start it, then reload the page.");
  assert.equal(doc.elements.message.hidden, false);
  assert.deepEqual(saved, []);
  assert.deepEqual(shownTitles(doc), before);
});

test("E02-REQ-13: an error answer says the service couldn't give the list, saves nothing, changes nothing", async () => {
  const doc = fakeDocument();
  const saved = [];
  await startPage(doc, service(() => response(500, "")), () => false, (text) => saved.push(text));
  const before = shownTitles(doc);
  await doc.elements.download.dispatch("click");
  assert.equal(doc.elements.message.textContent, "The to-do service couldn't give the list. Try again.");
  assert.equal(MESSAGES.couldntGiveList, doc.elements.message.textContent);
  assert.deepEqual(saved, []);
  assert.deepEqual(shownTitles(doc), before);
});

test("a later good Download clears the earlier message", async () => {
  const doc = fakeDocument();
  let fail = true;
  await startPage(doc, service(() => (fail ? response(500, "") : response(200, TEXT))), () => false, () => {});
  await doc.elements.download.dispatch("click");
  assert.equal(doc.elements.message.hidden, false);
  fail = false;
  await doc.elements.download.dispatch("click");
  assert.equal(doc.elements.message.hidden, true);
});

test("E02-REQ-15: Download is off while the list loads, and when it failed to load; on once loaded", async () => {
  const doc = fakeDocument();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const calls = [];
  const pending = startPage(doc, async (url, init) => {
    calls.push(url);
    await gate;
    return service(() => response(200, TEXT))(url, init);
  });
  assert.equal(doc.elements.download.disabled, true);
  await doc.elements.download.dispatch("click");
  assert.deepEqual(calls, [API_URL]); // the click sent nothing
  release();
  await pending;
  assert.equal(doc.elements.download.disabled, false);

  const failed = fakeDocument();
  await startPage(failed, async () => { throw new Error("down"); });
  assert.equal(failed.elements.download.disabled, true);
});
