// Story 1.1, written before the code: "Clear done" on the page.
// The page is started as the browser starts it, with its fetch and its yes/no box handed in:
// startPage(doc, fetchFn, confirmFn). The clear is one POST to `${API_URL}/clear-done`, as application/json, with no ids.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { API_URL, startPage } from "../app.mjs";

const CLEAR_URL = `${API_URL}/clear-done`;
const UNREACHABLE = "Can't reach the to-do service. Start it, then reload the page.";
const COULDNT_DELETE_DONE = "The to-do service couldn't delete the done items. Nothing was changed.";
const INDEX_HTML = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");

// A minimal fake document, as tests/app.test.mjs has it, plus the "Clear done" button of index.html.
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
  // Fires an event like the browser would; resolves once every listener's returned promise settles.
  async dispatch(type, target = this) {
    const event = { type, target, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    await Promise.all((this._listeners[type] ?? []).map((listener) => listener(event)));
    return event;
  }
  focus() {
    this._doc.activeElement = this;
  }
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
  set innerHTML(_value) {
    throw new Error("innerHTML must not be used");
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
    "clear-done": make("button"),
    message: make("p"),
    left: make("p"),
    list: make("ul"),
  };
  // As index.html has them: the add box, Add and Clear done start disabled.
  doc.elements.title.disabled = true;
  doc.elements.add.disabled = true;
  doc.elements["clear-done"].disabled = true;
  doc.elements["clear-done"].textContent = "Clear done";
  doc.elements.message.hidden = true;
  doc.elements.left.hidden = true;
  const loading = make("li");
  loading.className = "loading";
  loading.textContent = "Loading…";
  doc.elements.list.appendChild(loading);
  return doc;
}

function jsonResponse(body, { status = 200 } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => (typeof body === "string" ? JSON.parse(body) : body),
  };
}

const THREE = [
  { id: 1, title: "Call the bank", done: false },
  { id: 2, title: "Buy milk", done: true },
  { id: 3, title: "Book dentist", done: false },
];

// Ten items, five of them done.
const TEN = [
  { id: 1, title: "Call the bank", done: false },
  { id: 2, title: "Buy milk", done: true },
  { id: 3, title: "Book dentist", done: false },
  { id: 4, title: "Water plants", done: true },
  { id: 5, title: "Pay rent", done: false },
  { id: 6, title: "Return library book", done: true },
  { id: 7, title: "Fix bike", done: false },
  { id: 8, title: "Send card", done: true },
  { id: 9, title: "Clean oven", done: false },
  { id: 10, title: "Renew passport", done: true },
];
const TEN_KEPT = TEN.filter((item) => !item.done);

// A fake service: answers the list call with `items`, a tick with the saved item, and the clear with `clear()`.
// Every call after the list call is kept in `calls`.
function fakeService({ items, clear = () => jsonResponse({ items: items.filter((i) => !i.done) }) }) {
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    if (url === API_URL && (init.method ?? "GET") === "GET") return jsonResponse({ items });
    if (String(url).endsWith("/items/count")) return { ok: false, status: 404 }; // story 1.2's call, not checked here
    calls.push({ url, init });
    if (url === CLEAR_URL) return clear();
    if (init.method === "PATCH") {
      const id = Number(url.slice(API_URL.length + 1));
      const item = items.find((i) => i.id === id);
      return jsonResponse({ ...item, done: JSON.parse(init.body).done });
    }
    return jsonResponse({ error: { code: "not_found", message: "x" } }, { status: 404 });
  };
  return { fetchFn, calls };
}

// The page's yes/no box: answers `answer`, and keeps each question asked.
function fakeConfirm(answer) {
  const asked = [];
  const confirmFn = (question) => {
    asked.push(question);
    return answer;
  };
  return { confirmFn, asked };
}

async function openPage(service, confirm = fakeConfirm(false)) {
  const doc = fakeDocument();
  await startPage(doc, service.fetchFn, confirm.confirmFn);
  return doc;
}

// A person's click: a disabled button does nothing.
async function clickClearDone(doc) {
  const button = doc.elements["clear-done"];
  if (!button.disabled) await button.dispatch("click");
}

async function toggle(doc, index) {
  const box = itemRows(doc)[index].children[0].children[0];
  box.checked = !box.checked;
  await doc.elements.list.dispatch("change", box);
}

function itemRows(doc) {
  return doc.elements.list.children.filter((li) => li.className !== "loading" && li.className !== "empty");
}

// What a person sees of the list: each row's title and done state, the "N left" line and the message line.
function shown(doc) {
  return {
    rows: itemRows(doc).map((li) => ({ title: titleOf(li), done: li.className === "done" })),
    left: doc.elements.left.hidden ? null : doc.elements.left.textContent,
    message: doc.elements.message.hidden ? "" : doc.elements.message.textContent,
  };
}

function titleOf(li) {
  return li.children[0].children[1].textContent;
}

function clearDoneButtons() {
  return [...INDEX_HTML.matchAll(/<button\b([^>]*)>\s*Clear done\s*<\/button>/g)];
}

test("E01-REQ-08: the page has one button, Clear done", () => {
  assert.equal(clearDoneButtons().length, 1);
  assert.match(clearDoneButtons()[0][1], /\bid="clear-done"/);
  assert.match(clearDoneButtons()[0][1], /\btype="button"/);
});

test("E01-REQ-09: Clear done is on with a done item, and off once the last done item is unticked", async () => {
  const doc = await openPage(fakeService({ items: THREE }));
  assert.equal(doc.elements["clear-done"].disabled, false);
  await toggle(doc, 1); // unticks "Buy milk", the only done item; the service saves it
  assert.equal(doc.elements["clear-done"].disabled, true);
});

test("E01-REQ-10: a click on Clear done asks Delete N done items?, N counting every done item", async () => {
  const confirm = fakeConfirm(false);
  const doc = await openPage(fakeService({ items: TEN }), confirm);
  await clickClearDone(doc);
  assert.deepEqual(confirm.asked, ["Delete 5 done items?"]);
});

test("E01-REQ-11: answering no leaves the list, the count and Clear done as they were", async () => {
  const confirm = fakeConfirm(false);
  const doc = await openPage(fakeService({ items: TEN }), confirm);
  const before = shown(doc);
  await clickClearDone(doc);
  assert.equal(confirm.asked.length, 1, "the question was asked, and answered no");
  assert.deepEqual(shown(doc), before);
  assert.equal(doc.elements["clear-done"].disabled, false);
});

test("E01-REQ-12: answering no sends nothing to the service", async () => {
  const confirm = fakeConfirm(false);
  const service = fakeService({ items: TEN });
  const doc = await openPage(service, confirm);
  await clickClearDone(doc);
  assert.equal(confirm.asked.length, 1, "the question was asked, and answered no");
  assert.deepEqual(service.calls, []);
});

test("E01-REQ-13.1: answering yes sends one clear call, as JSON, with no ids", async () => {
  const service = fakeService({ items: TEN });
  const doc = await openPage(service, fakeConfirm(true));
  await clickClearDone(doc);
  assert.equal(service.calls.length, 1);
  const [{ url, init }] = service.calls;
  assert.equal(url, CLEAR_URL);
  assert.equal(init.method, "POST");
  assert.equal(init.headers?.["Content-Type"], "application/json");
  assert.ok(init.body === undefined || JSON.stringify(JSON.parse(init.body)) === "{}", `body sent: ${init.body}`);
});

test("E01-REQ-17.2: after the clear the page shows exactly the items the service kept, in its order", async () => {
  const keptByService = [...TEN_KEPT, { id: 12, title: "Added in another tab", done: false }];
  const service = fakeService({ items: TEN, clear: () => jsonResponse({ items: keptByService }) });
  const doc = await openPage(service, fakeConfirm(true));
  await clickClearDone(doc);
  assert.deepEqual(shown(doc), {
    rows: keptByService.map(({ title }) => ({ title, done: false })),
    left: "6 left",
    message: "",
  });
  assert.equal(doc.elements["clear-done"].disabled, true);
});

test("E01-REQ-18: a clear that cannot reach the service says so", async () => {
  const service = fakeService({ items: TEN, clear: () => Promise.reject(new TypeError("Failed to fetch")) });
  const doc = await openPage(service, fakeConfirm(true));
  await clickClearDone(doc);
  assert.equal(shown(doc).message, UNREACHABLE);
});

test("E01-REQ-19: a clear that was not saved keeps the shown list, and Clear done is on again", async () => {
  const unwritable = () => jsonResponse({ error: { code: "storage_unwritable", message: "x" } }, { status: 500 });
  const service = fakeService({ items: TEN, clear: unwritable });
  const doc = await openPage(service, fakeConfirm(true));
  const before = shown(doc);
  await clickClearDone(doc);
  assert.equal(service.calls.length, 1, "the clear was sent");
  assert.deepEqual(shown(doc).rows, before.rows);
  assert.equal(shown(doc).left, before.left);
  assert.equal(doc.elements["clear-done"].disabled, false);
});

test("E01-REQ-20: an error answer to the clear says the done items were not deleted", async () => {
  const answers = {
    "500 storage_unwritable": () => jsonResponse({ error: { code: "storage_unwritable", message: "x" } }, { status: 500 }),
    "404 from a service without the clear": () => jsonResponse({ error: { code: "not_found", message: "x" } }, { status: 404 }),
    "200 that is not an item list": () => jsonResponse({}),
  };
  for (const [name, clear] of Object.entries(answers)) {
    const doc = await openPage(fakeService({ items: TEN, clear }), fakeConfirm(true));
    await clickClearDone(doc);
    assert.equal(shown(doc).message, COULDNT_DELETE_DONE, name);
  }
});

test("E01-REQ-23: in the browser, the page asks with the browser's own yes/no box", async (t) => {
  const asked = [];
  const doc = fakeDocument();
  const service = fakeService({ items: TEN });
  const saved = { document: globalThis.document, fetch: globalThis.fetch, confirm: globalThis.confirm, window: globalThis.window };
  t.after(() => Object.assign(globalThis, saved));
  Object.assign(globalThis, {
    document: doc,
    fetch: service.fetchFn,
    confirm: (question) => {
      asked.push(question);
      return false;
    },
    window: globalThis,
  });
  await import("../app.mjs?as-in-the-browser"); // the page's code, run as the browser runs it
  for (let i = 0; i < 50 && doc.elements["clear-done"].disabled; i += 1) await new Promise(setImmediate);
  await clickClearDone(doc);
  assert.deepEqual(asked, ["Delete 5 done items?"]);
});

test("E01-REQ-25: Clear done starts disabled, and stays so when the list failed to load", async () => {
  assert.equal(clearDoneButtons().length, 1, "index.html has the Clear done button");
  assert.match(clearDoneButtons()[0][1], /\bdisabled\b/);
  const doc = fakeDocument();
  await startPage(doc, () => Promise.reject(new TypeError("Failed to fetch")), fakeConfirm(true).confirmFn);
  assert.equal(doc.elements["clear-done"].disabled, true);
});
