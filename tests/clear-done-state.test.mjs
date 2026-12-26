// Story 1.1: when "Clear done" is on, and what the page shows when a clear crosses another change or fails.
// The written-first tests are in clear-done.test.mjs; these cover the rest of the story's matrix.
import { test } from "node:test";
import assert from "node:assert/strict";
import { API_URL, MESSAGES, clearDone, startPage } from "../app.mjs";

const CLEAR_URL = `${API_URL}/clear-done`;
const COULDNT_DELETE_DONE = "The to-do service couldn't delete the done items. Nothing was changed.";

// A minimal fake document, as tests/clear-done.test.mjs has it.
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
}

function fakeDocument({ withClearDone = true } = {}) {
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
  };
  if (withClearDone) {
    doc.elements["clear-done"] = make("button");
    doc.elements["clear-done"].disabled = true;
  }
  doc.elements.title.disabled = true;
  doc.elements.add.disabled = true;
  doc.elements.message.hidden = true;
  doc.elements.left.hidden = true;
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
const NONE_DONE = THREE.map((item) => ({ ...item, done: false }));

// A fake service. `handle(url, init)` answers every call after the list call; each such call is kept in `calls`.
// By default a tick is saved, a delete is 204, an add gets id 11 and the clear keeps the items not done.
function fakeService({ items, list = () => jsonResponse({ items }), handle = () => undefined }) {
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    if (url === API_URL && (init.method ?? "GET") === "GET") return list();
    if (String(url).endsWith("/items/count")) return { ok: false, status: 404 }; // story 1.2's call, not checked here
    calls.push({ url, init });
    const answer = await handle(url, init);
    if (answer !== undefined) return answer;
    if (url === CLEAR_URL) return jsonResponse({ items: items.filter((i) => !i.done) });
    if (init.method === "PATCH") {
      const id = Number(url.slice(API_URL.length + 1));
      return jsonResponse({ ...items.find((i) => i.id === id), done: JSON.parse(init.body).done });
    }
    if (init.method === "DELETE") return { ok: true, status: 204, json: async () => null };
    if (init.method === "POST") return jsonResponse({ id: 11, title: JSON.parse(init.body).title, done: false }, { status: 201 });
    return jsonResponse({ error: { code: "not_found", message: "x" } }, { status: 404 });
  };
  return { fetchFn, calls };
}

const yes = () => true;

function rows(doc) {
  return doc.elements.list.children.filter((li) => li.className !== "loading" && li.className !== "empty");
}

function shown(doc) {
  return {
    rows: rows(doc).map((li) => ({ title: li.children[0].children[1].textContent, done: li.className === "done" })),
    left: doc.elements.left.hidden ? null : doc.elements.left.textContent,
    message: doc.elements.message.hidden ? "" : doc.elements.message.textContent,
  };
}

function clearDoneButton(doc) {
  return doc.elements["clear-done"];
}

async function clickClearDone(doc) {
  if (!clearDoneButton(doc).disabled) await clearDoneButton(doc).dispatch("click");
}

function toggle(doc, index) {
  const box = rows(doc)[index].children[0].children[0];
  box.checked = !box.checked;
  return doc.elements.list.dispatch("change", box);
}

function deleteRow(doc, index) {
  return doc.elements.list.dispatch("click", rows(doc)[index].children[1]);
}

function add(doc, title) {
  doc.elements.title.value = title;
  return doc.elements["add-form"].dispatch("submit");
}

test("E01-REQ-09: Clear done turns on once an item is ticked", async () => {
  const doc = fakeDocument();
  await startPage(doc, fakeService({ items: NONE_DONE }).fetchFn, yes);
  assert.equal(clearDoneButton(doc).disabled, true);
  await toggle(doc, 0);
  assert.equal(clearDoneButton(doc).disabled, false);
});

test("E01-REQ-09: Clear done turns off after a clear leaves no done item", async () => {
  const doc = fakeDocument();
  await startPage(doc, fakeService({ items: THREE }).fetchFn, yes);
  assert.equal(clearDoneButton(doc).disabled, false);
  await clickClearDone(doc);
  assert.deepEqual(shown(doc).rows.map((r) => r.title), ["Call the bank", "Book dentist"]);
  assert.equal(shown(doc).left, "2 left");
  assert.equal(clearDoneButton(doc).disabled, true);
});

test("E01-REQ-09: Clear done turns off once the last done item is deleted, and an add leaves it on", async () => {
  const doc = fakeDocument();
  await startPage(doc, fakeService({ items: THREE }).fetchFn, yes);
  await add(doc, "Pay rent");
  assert.equal(clearDoneButton(doc).disabled, false);
  await deleteRow(doc, 1); // "Buy milk", the only done item
  assert.equal(clearDoneButton(doc).disabled, true);
});

test("E01-REQ-09: a failed tick leaves Clear done as it was", async () => {
  const doc = fakeDocument();
  const service = fakeService({
    items: NONE_DONE,
    handle: (url, init) => (init.method === "PATCH" ? jsonResponse({ error: { code: "storage_unwritable" } }, { status: 500 }) : undefined),
  });
  await startPage(doc, service.fetchFn, yes);
  await toggle(doc, 0);
  assert.equal(shown(doc).message, MESSAGES.couldntSave);
  assert.equal(clearDoneButton(doc).disabled, true);
});

test("E01-REQ-25: Clear done is off while the list is loading", async () => {
  const pending = Promise.withResolvers();
  const doc = fakeDocument();
  clearDoneButton(doc).disabled = false; // even if the page started with it on
  const started = startPage(doc, fakeService({ items: THREE, list: () => pending.promise }).fetchFn, yes);
  assert.equal(clearDoneButton(doc).disabled, true);
  pending.resolve(jsonResponse({ items: THREE }));
  await started;
  assert.equal(clearDoneButton(doc).disabled, false);
});

test("E01-REQ-19: while a clear is pending Clear done is off and a second click sends nothing; a failed clear turns it on again", async () => {
  const pending = Promise.withResolvers();
  const service = fakeService({ items: THREE, handle: (url) => (url === CLEAR_URL ? pending.promise : undefined) });
  const doc = fakeDocument();
  await startPage(doc, service.fetchFn, yes);
  const before = shown(doc);
  const first = clearDoneButton(doc).dispatch("click");
  assert.equal(clearDoneButton(doc).disabled, true);
  await clearDoneButton(doc).dispatch("click"); // fired even on a disabled button: the page ignores it
  assert.equal(service.calls.length, 1);
  pending.resolve(jsonResponse({ error: { code: "internal", message: "x" } }, { status: 500 }));
  await first;
  assert.deepEqual(shown(doc), { ...before, message: COULDNT_DELETE_DONE });
  assert.equal(clearDoneButton(doc).disabled, false);
});

test("E01-REQ-20: a 500 internal, a 2xx that is not JSON and a list with a bad item each say the done items were not deleted", async () => {
  const answers = {
    "500 internal": () => jsonResponse({ error: { code: "internal", message: "x" } }, { status: 500 }),
    "200 not JSON": () => jsonResponse("not json"),
    "200 with a bad item": () => jsonResponse({ items: [{ id: 1, title: "Call the bank" }] }),
  };
  for (const [name, answer] of Object.entries(answers)) {
    const doc = fakeDocument();
    await startPage(doc, fakeService({ items: THREE, handle: (url) => (url === CLEAR_URL ? answer() : undefined) }).fetchFn, yes);
    const before = shown(doc);
    await clickClearDone(doc);
    assert.deepEqual(shown(doc), { ...before, message: COULDNT_DELETE_DONE }, name);
  }
});

test("E01-REQ-17: clearing every item shows only Nothing to do yet.", async () => {
  const doc = fakeDocument();
  const allDone = THREE.map((item) => ({ ...item, done: true }));
  await startPage(doc, fakeService({ items: allDone }).fetchFn, yes);
  await clickClearDone(doc);
  assert.deepEqual(shown(doc), { rows: [], left: "0 left", message: "" });
  assert.deepEqual(doc.elements.list.children.map((li) => li.textContent), [MESSAGES.empty]);
  assert.equal(clearDoneButton(doc).disabled, true);
});

test("E01-REQ-17: an add still pending when the clear answers shows the added item once", async () => {
  const addPending = Promise.withResolvers();
  const added = { id: 11, title: "Pay rent", done: false };
  const service = fakeService({
    items: THREE,
    handle: (url, init) => {
      if (url === CLEAR_URL) return jsonResponse({ items: [THREE[0], THREE[2], added] }); // the add was saved first
      if (init.method === "POST") return addPending.promise;
      return undefined;
    },
  });
  const doc = fakeDocument();
  await startPage(doc, service.fetchFn, yes);
  const adding = add(doc, "Pay rent");
  await clickClearDone(doc);
  addPending.resolve(jsonResponse(added, { status: 201 }));
  await adding;
  assert.deepEqual(shown(doc).rows.map((r) => r.title), ["Call the bank", "Book dentist", "Pay rent"]);
  assert.equal(shown(doc).left, "3 left");
});

test("E01-REQ-17: a tick still pending when the clear answers shows the saved done state", async () => {
  const tickPending = Promise.withResolvers();
  const service = fakeService({
    items: THREE,
    handle: (url, init) => (init.method === "PATCH" ? tickPending.promise : undefined),
  });
  const doc = fakeDocument();
  await startPage(doc, service.fetchFn, yes);
  const ticking = toggle(doc, 0); // ticks "Call the bank"; the service saves it after the clear
  await clickClearDone(doc);
  tickPending.resolve(jsonResponse({ ...THREE[0], done: true }));
  await ticking;
  assert.deepEqual(shown(doc).rows, [
    { title: "Call the bank", done: true },
    { title: "Book dentist", done: false },
  ]);
  assert.equal(rows(doc)[0].children[0].children[0].checked, true);
  assert.equal(shown(doc).left, "1 left");
  assert.equal(clearDoneButton(doc).disabled, false);
});

// A change saved after the clear's save, whose answer reaches the page before the clear's answer: the clear's
// list lacks the change, and the page must still show it.
async function changeAnsweredDuringClear(change, { method, answer }) {
  const clearPending = Promise.withResolvers();
  const service = fakeService({
    items: THREE,
    handle: (url, init) => {
      if (url === CLEAR_URL) return clearPending.promise;
      if (init.method === method) return answer;
      return undefined;
    },
  });
  const doc = fakeDocument();
  await startPage(doc, service.fetchFn, yes);
  const clearing = clearDoneButton(doc).dispatch("click");
  await change(doc);
  clearPending.resolve(jsonResponse({ items: [THREE[0], THREE[2]] }));
  await clearing;
  return doc;
}

test("E01-REQ-17: an add saved after the clear but answered first stays shown", async () => {
  const doc = await changeAnsweredDuringClear((d) => add(d, "Pay rent"), {
    method: "POST",
    answer: jsonResponse({ id: 11, title: "Pay rent", done: false }, { status: 201 }),
  });
  assert.deepEqual(shown(doc).rows.map((r) => r.title), ["Call the bank", "Book dentist", "Pay rent"]);
  assert.equal(shown(doc).left, "3 left");
});

test("E01-REQ-17: a delete saved after the clear but answered first stays deleted", async () => {
  const doc = await changeAnsweredDuringClear((d) => deleteRow(d, 0), {
    method: "DELETE",
    answer: { ok: true, status: 204, json: async () => null },
  });
  assert.deepEqual(shown(doc).rows.map((r) => r.title), ["Book dentist"]);
  assert.equal(shown(doc).left, "1 left");
});

test("E01-REQ-17: a tick saved after the clear but answered first stays ticked", async () => {
  const doc = await changeAnsweredDuringClear((d) => toggle(d, 0), {
    method: "PATCH",
    answer: jsonResponse({ ...THREE[0], done: true }),
  });
  assert.deepEqual(shown(doc).rows, [
    { title: "Call the bank", done: true },
    { title: "Book dentist", done: false },
  ]);
  assert.equal(rows(doc)[0].children[0].children[0].checked, true);
  assert.equal(shown(doc).left, "1 left");
  assert.equal(clearDoneButton(doc).disabled, false);
});

test("E01-REQ-19: a change that failed while the clear was pending keeps its message after the clear", async () => {
  const doc = await changeAnsweredDuringClear((d) => toggle(d, 0), {
    method: "PATCH",
    answer: jsonResponse({ error: { code: "storage_unwritable", message: "x" } }, { status: 500 }),
  });
  assert.equal(shown(doc).message, MESSAGES.couldntSave);
  assert.deepEqual(shown(doc).rows.map((r) => r.title), ["Call the bank", "Book dentist"]);
});

test("E01-REQ-17: a row with a tick pending stays disabled after the clear redraws it, until the tick answers", async () => {
  const tickPending = Promise.withResolvers();
  const service = fakeService({
    items: THREE,
    handle: (url, init) => (init.method === "PATCH" ? tickPending.promise : undefined),
  });
  const doc = fakeDocument();
  await startPage(doc, service.fetchFn, yes);
  const ticking = toggle(doc, 0);
  await clickClearDone(doc);
  const [label, button] = rows(doc)[0].children;
  assert.equal(label.children[0].disabled, true);
  assert.equal(button.disabled, true);
  tickPending.resolve(jsonResponse({ error: { code: "storage_unwritable", message: "x" } }, { status: 500 }));
  await ticking;
  const [labelAfter, buttonAfter] = rows(doc)[0].children;
  assert.equal(labelAfter.children[0].disabled, false);
  assert.equal(buttonAfter.disabled, false);
  assert.equal(labelAfter.children[0].checked, false); // the failed tick resets the shown box
});

test("E01-REQ-17: a delete answered 204 after the clear redrew the rows removes the shown row", async () => {
  const deletePending = Promise.withResolvers();
  const service = fakeService({
    items: THREE,
    handle: (url, init) => (init.method === "DELETE" ? deletePending.promise : undefined),
  });
  const doc = fakeDocument();
  await startPage(doc, service.fetchFn, yes);
  const deleting = deleteRow(doc, 0); // "Call the bank", not done
  await clickClearDone(doc); // the service kept it: the delete is saved after the clear
  assert.equal(shown(doc).left, "2 left");
  deletePending.resolve({ ok: true, status: 204, json: async () => null });
  await deleting;
  assert.deepEqual(shown(doc).rows.map((r) => r.title), ["Book dentist"]);
  assert.equal(shown(doc).left, "1 left");
});

test("E01-REQ-12: without a yes/no box the page never clears", async () => {
  const service = fakeService({ items: THREE });
  const doc = fakeDocument();
  await startPage(doc, service.fetchFn);
  assert.equal(clearDoneButton(doc).disabled, false);
  await clickClearDone(doc);
  assert.deepEqual(service.calls, []);
  assert.equal(shown(doc).rows.length, 3);
});

test("E01-REQ-08: a page without the Clear done button still loads, adds and ticks", async () => {
  const doc = fakeDocument({ withClearDone: false });
  await startPage(doc, fakeService({ items: THREE }).fetchFn);
  await add(doc, "Pay rent");
  await toggle(doc, 0);
  assert.equal(shown(doc).left, "2 left");
  assert.equal(shown(doc).message, "");
});

test("E01-REQ-13: clearDone sends one POST to the clear's address and resolves to the kept items", async () => {
  const service = fakeService({ items: THREE });
  assert.deepEqual(await clearDone(service.fetchFn), { items: [THREE[0], THREE[2]] });
  assert.deepEqual(service.calls.map(({ url, init }) => [url, init.method]), [[CLEAR_URL, "POST"]]);
  assert.deepEqual(await clearDone(() => Promise.reject(new TypeError("Failed to fetch"))), { message: MESSAGES.unreachable });
});
