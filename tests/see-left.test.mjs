// Story 1.2: the choice between "All" and "Left".
import { test } from "node:test";
import assert from "node:assert/strict";
import { API_URL, MESSAGES, startPage } from "../app.mjs";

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

// A fake service: the list call answers `items`; `handle` answers every later call.
function fakeService(items, handle = () => undefined) {
  return async (url, init = {}) => {
    if (url === API_URL && (init.method ?? "GET") === "GET") return jsonResponse({ items });
    const answer = handle(url, init);
    if (answer !== undefined) return answer;
    if (init.method === "PATCH") {
      const id = Number(url.slice(API_URL.length + 1));
      return jsonResponse({ ...items.find((i) => i.id === id), done: JSON.parse(init.body).done });
    }
    if (init.method === "POST") return jsonResponse({ id: 11, title: JSON.parse(init.body).title, done: false }, 201);
    return jsonResponse({}, 404);
  };
}

const TEN = Array.from({ length: 10 }, (_, i) => ({ id: i + 1, title: `Item ${i + 1}`, done: i < 5 }));

const rows = (doc) => doc.elements.list.children.filter((li) => li.className !== "loading" && li.className !== "empty");
const visible = (doc) => rows(doc).filter((li) => !li.hidden).map((li) => li.children[0].children[1].textContent);
const emptyText = (doc) => doc.elements.list.children.filter((li) => li.className === "empty").map((li) => li.textContent);
const countText = (doc) => doc.elements.left.textContent;
const chooseLeft = (doc) => doc.elements["show-left"].dispatch("click");
const chooseAll = (doc) => doc.elements["show-all"].dispatch("click");

test("E01-REQ-02: the page opens on All and shows every item", async () => {
  const doc = fakeDocument();
  await startPage(doc, fakeService(TEN));
  assert.equal(doc.elements["show-all"].className, "chosen");
  assert.equal(visible(doc).length, 10);
});

test("E01-REQ-04: Left shows only the items not done, in order; All shows all again", async () => {
  const doc = fakeDocument();
  await startPage(doc, fakeService(TEN));
  await chooseLeft(doc);
  assert.deepEqual(visible(doc), ["Item 6", "Item 7", "Item 8", "Item 9", "Item 10"]);
  await chooseAll(doc);
  assert.equal(visible(doc).length, 10);
});

test("E01-REQ-07: N left counts the whole list whichever choice is made", async () => {
  const doc = fakeDocument();
  await startPage(doc, fakeService(TEN));
  assert.equal(countText(doc), "5 left");
  await chooseLeft(doc);
  assert.equal(countText(doc), "5 left");
  await chooseAll(doc);
  assert.equal(countText(doc), "5 left");
});

test("E01-REQ-05: with Left chosen, a saved tick hides the item; a failed tick keeps it and says why", async () => {
  const doc = fakeDocument();
  const failing = (url, init) => (url.endsWith("/7") && init.method === "PATCH" ? jsonResponse({}, 500) : undefined);
  await startPage(doc, fakeService(TEN, failing));
  await chooseLeft(doc);
  const tick = (index) => {
    const box = visible(doc).length && rows(doc).filter((li) => !li.hidden)[index].children[0].children[0];
    box.checked = true;
    return doc.elements.list.dispatch("change", box);
  };
  await tick(0); // Item 6, saved
  assert.deepEqual(visible(doc), ["Item 7", "Item 8", "Item 9", "Item 10"]);
  await tick(0); // Item 7, fails
  assert.deepEqual(visible(doc), ["Item 7", "Item 8", "Item 9", "Item 10"]);
  assert.equal(doc.elements.message.textContent, MESSAGES.couldntSave);
  assert.equal(countText(doc), "4 left");
});

test("E01-REQ-06: with Left chosen, a saved add appears; a failed add shows nothing new", async () => {
  const doc = fakeDocument();
  let fail = false;
  await startPage(doc, fakeService(TEN, (url, init) => (fail && init.method === "POST" ? jsonResponse({}, 500) : undefined)));
  await chooseLeft(doc);
  doc.elements.title.value = "New one";
  await doc.elements["add-form"].dispatch("submit");
  assert.equal(visible(doc).at(-1), "New one");
  fail = true;
  doc.elements.title.value = "Lost one";
  await doc.elements["add-form"].dispatch("submit");
  assert.equal(visible(doc).includes("Lost one"), false);
  assert.equal(visible(doc).length, 6);
});

test("E01-REQ-21: Left with nothing left says so; All with no item says Nothing to do yet.", async () => {
  const done = [{ id: 1, title: "A", done: true }];
  const doc = fakeDocument();
  await startPage(doc, fakeService(done));
  await chooseLeft(doc);
  assert.deepEqual(emptyText(doc), [MESSAGES.emptyLeft]);
  assert.equal(MESSAGES.emptyLeft, "Nothing left to do.");
  await chooseAll(doc);
  assert.deepEqual(emptyText(doc), []);
  const none = fakeDocument();
  await startPage(none, fakeService([]));
  assert.deepEqual(emptyText(none), ["Nothing to do yet."]);
  await chooseLeft(none);
  assert.deepEqual(emptyText(none), ["Nothing left to do."]);
});

test("E01-REQ-24: the choice is off while the list loads and when it failed to load", async () => {
  const doc = fakeDocument();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const pending = startPage(doc, async () => { await gate; return jsonResponse({ items: TEN }); });
  assert.equal(doc.elements["show-all"].disabled, true);
  assert.equal(doc.elements["show-left"].disabled, true);
  release();
  await pending;
  assert.equal(doc.elements["show-left"].disabled, false);

  const failed = fakeDocument();
  await startPage(failed, async () => { throw new Error("down"); });
  assert.equal(failed.elements["show-all"].disabled, true);
  assert.equal(failed.elements["show-left"].disabled, true);
});

test("E01-REQ-10: with Left chosen, Clear done still counts every done item of the whole list", async () => {
  const doc = fakeDocument();
  let asked = null;
  await startPage(doc, fakeService(TEN), (q) => { asked = q; return false; });
  await chooseLeft(doc);
  assert.equal(doc.elements["clear-done"].disabled, false);
  await doc.elements["clear-done"].dispatch("click");
  assert.equal(asked, "Delete 5 done items?");
});
