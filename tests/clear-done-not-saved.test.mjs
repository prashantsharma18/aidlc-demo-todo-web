// E01-REQ-19 (P1, test plan P1-011 and P1-012): a clear that was not saved keeps the shown list as it was.
// The unreachable service and a 404 answer (an old service without the clear) are checked here; the 500 answers
// and the 2xx answers that are not an item list are in clear-done.test.mjs and clear-done-state.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { API_URL, startPage } from "../app.mjs";

const CLEAR_URL = `${API_URL}/clear-done`;
const UNREACHABLE = "Can't reach the to-do service. Start it, then reload the page.";
const COULDNT_DELETE_DONE = "The to-do service couldn't delete the done items. Nothing was changed.";

// A minimal fake document, as the other component tests have it, with every control the page looks up.
class FakeElement {
  constructor(tag, doc) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.className = "";
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.value = "";
    this.type = "";
    this._text = "";
    this._doc = doc;
    this._listeners = {};
    this.parent = null;
  }
  addEventListener(type, listener) {
    (this._listeners[type] ??= []).push(listener);
  }
  async dispatch(type, target = this) {
    const event = { type, target, preventDefault() {} };
    await Promise.all((this._listeners[type] ?? []).map((listener) => listener(event)));
    return event;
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
  const doc = { activeElement: null };
  doc.createElement = (tag) => new FakeElement(tag, doc);
  doc.getElementById = (id) => doc.elements[id] ?? null;
  const make = (tag) => new FakeElement(tag, doc);
  doc.elements = {
    "add-form": make("form"),
    title: make("input"),
    add: make("button"),
    message: make("p"),
    left: make("p"),
    list: make("ul"),
    "show-all": make("button"),
    "show-left": make("button"),
    "clear-done": make("button"),
  };
  doc.elements.message.hidden = true;
  doc.elements.left.hidden = true;
  return doc;
}

function jsonResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

// Ten items, five of them done, made up for this file.
const TEN = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, title: `Errand ${i + 1}`, done: i % 2 === 1 }));

// A fake service: the list call answers TEN; the clear answers `clear()`. Every later call is kept in `calls`.
function fakeService(clear) {
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    if (url === API_URL && (init.method ?? "GET") === "GET") return jsonResponse({ items: TEN });
    if (String(url).endsWith("/items/count")) return { ok: false, status: 404 }; // story 1.2's call, not checked here
    calls.push({ url, init });
    if (url === CLEAR_URL) return clear();
    return jsonResponse({ error: { code: "not_found", message: "x" } }, 404);
  };
  return { fetchFn, calls };
}

const yes = () => true;
const itemRows = (doc) => doc.elements.list.children.filter((li) => li.className !== "loading" && li.className !== "empty");

// What a person sees: each row's title, done state and whether it is shown, "N left", the message and the choice.
function shown(doc) {
  return {
    rows: itemRows(doc).map((li) => ({
      title: li.children[0].children[1].textContent,
      done: li.className === "done",
      hidden: li.hidden,
    })),
    left: doc.elements.left.hidden ? null : doc.elements.left.textContent,
    message: doc.elements.message.hidden ? "" : doc.elements.message.textContent,
    chosen: doc.elements["show-left"].className === "chosen" ? "Left" : "All",
  };
}

test("E01-REQ-19: [P1] a clear that cannot reach the service keeps the rows and N left, and Clear done is on again", async () => {
  const service = fakeService(() => Promise.reject(new TypeError("Failed to fetch")));
  const doc = fakeDocument();
  await startPage(doc, service.fetchFn, yes);
  const before = shown(doc);
  assert.equal(before.rows.length, 10, "the ten items are shown before the clear");
  await doc.elements["clear-done"].dispatch("click");
  assert.equal(service.calls.length, 1, "the clear was sent");
  assert.deepEqual(shown(doc), { ...before, message: UNREACHABLE });
  assert.equal(doc.elements["clear-done"].disabled, false);
});

test("E01-REQ-19: [P1] a 404 answer to the clear keeps the rows and N left, and Clear done is on again", async () => {
  const notFound = () => jsonResponse({ error: { code: "not_found", message: "x" } }, 404);
  const service = fakeService(notFound);
  const doc = fakeDocument();
  await startPage(doc, service.fetchFn, yes);
  const before = shown(doc);
  assert.equal(before.rows.length, 10, "the ten items are shown before the clear");
  await doc.elements["clear-done"].dispatch("click");
  assert.equal(service.calls.length, 1, "the clear was sent");
  assert.deepEqual(shown(doc), { ...before, message: COULDNT_DELETE_DONE });
  assert.equal(doc.elements["clear-done"].disabled, false);
});

test("E01-REQ-19: [P1] with Left chosen, a clear not saved keeps the same rows shown and Left chosen", async () => {
  const service = fakeService(() => Promise.reject(new TypeError("Failed to fetch")));
  const doc = fakeDocument();
  await startPage(doc, service.fetchFn, yes);
  await doc.elements["show-left"].dispatch("click");
  const before = shown(doc);
  assert.equal(before.chosen, "Left");
  assert.equal(before.rows.filter((row) => !row.hidden).length, 5, "only the five items left are shown");
  await doc.elements["clear-done"].dispatch("click");
  assert.equal(service.calls.length, 1, "the clear was sent");
  assert.deepEqual(shown(doc), { ...before, message: UNREACHABLE });
});
