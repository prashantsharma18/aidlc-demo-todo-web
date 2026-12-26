// Story 1.2: "N done" beside "N left", from the service's counts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { API_URL, COUNT_URL, MESSAGES, loadCounts, startPage } from "../app.mjs";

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

function fakeDocument({ withDone = true } = {}) {
  const doc = {};
  doc.createElement = (tag) => new FakeElement(tag);
  doc.getElementById = (id) => doc.elements[id] ?? null;
  const ids = {
    "add-form": "form", title: "input", add: "button", message: "p", left: "p", list: "ul",
    "show-all": "button", "show-left": "button", "clear-done": "button",
  };
  if (withDone) ids.done = "span";
  doc.elements = Object.fromEntries(Object.entries(ids).map(([id, tag]) => [id, new FakeElement(tag)]));
  doc.elements.message.hidden = true;
  doc.elements.left.hidden = true;
  if (withDone) doc.elements.done.hidden = true;
  return doc;
}

const json = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

// A fake service that keeps a list and answers the counts from it, as the real service does.
function service(initial, { counts } = {}) {
  let items = initial.map((i) => ({ ...i }));
  const calls = [];
  const fetchFn = async (url, init = {}) => {
    const method = init.method ?? "GET";
    calls.push(`${method} ${url}`);
    if (url === COUNT_URL) {
      if (counts) return counts(items);
      const done = items.filter((i) => i.done).length;
      return json({ left: items.length - done, done });
    }
    if (url === API_URL) return json({ items });
    if (url === `${API_URL}/clear-done`) {
      items = items.filter((i) => !i.done);
      return json({ items });
    }
    const id = Number(url.slice(API_URL.length + 1));
    if (method === "PATCH") {
      const item = items.find((i) => i.id === id);
      item.done = JSON.parse(init.body).done;
      return json({ ...item });
    }
    if (method === "DELETE") {
      items = items.filter((i) => i.id !== id);
      return { ok: true, status: 204 };
    }
    return json({}, 404);
  };
  return { fetchFn, calls };
}

const THREE = [
  { id: 1, title: "A", done: false },
  { id: 2, title: "B", done: true },
  { id: 3, title: "C", done: false },
];
const rows = (doc) => doc.elements.list.children.filter((li) => li.className !== "loading" && li.className !== "empty");
const boxOf = (li) => li.children[0].children[0];
const doneText = (doc) => (doc.elements.done.hidden ? "" : doc.elements.done.textContent);
const tick = (doc, index, checked) => {
  const box = boxOf(rows(doc)[index]);
  box.checked = checked;
  return doc.elements.list.dispatch("change", box);
};

test("E01-REQ-06: after the list loads, N done is the service's number beside N left", async () => {
  const doc = fakeDocument();
  await startPage(doc, service(THREE).fetchFn);
  assert.equal(doc.elements.left.textContent, `2 ${MESSAGES.left}`);
  assert.equal(doneText(doc), "1 done");
});

test("E01-REQ-06: a tick moves one from left to done; an untick moves it back", async () => {
  const doc = fakeDocument();
  await startPage(doc, service(THREE).fetchFn);
  await tick(doc, 0, true);
  assert.equal(doc.elements.left.textContent, "1 left");
  assert.equal(doneText(doc), "2 done");
  await tick(doc, 0, false);
  assert.equal(doc.elements.left.textContent, "2 left");
  assert.equal(doneText(doc), "1 done");
});

test("E01-REQ-06: delete and clear show the service's new number", async () => {
  const doc = fakeDocument();
  await startPage(doc, service(THREE).fetchFn, () => true);
  await tick(doc, 0, true); // 2 done
  await doc.elements.list.dispatch("click", rows(doc)[1].children[1]); // delete B (done)
  assert.equal(doneText(doc), "1 done");
  assert.equal(doc.elements.left.textContent, "1 left");
  await doc.elements["clear-done"].dispatch("click");
  assert.equal(doneText(doc), "0 done");
  assert.equal(doc.elements.left.textContent, "1 left");
});

test("E01-REQ-06: the page shows the service's number, not the rows' (INV: AD-1)", async () => {
  const doc = fakeDocument();
  await startPage(doc, service(THREE, { counts: () => json({ left: 2, done: 7 }) }).fetchFn);
  assert.equal(doneText(doc), "7 done");
  assert.equal(doc.elements.left.textContent, "2 left");
});

test("E01-REQ-07: counts that fail or are invalid show no N done, with no message, and the list works", async () => {
  const bad = [
    () => json({}, 500),
    () => json({ left: 1 }),
    () => json({ left: 1, done: -1 }),
    () => json({ left: 1, done: 1.5 }),
    () => json({ left: 1, done: "1" }),
    () => json(null),
    () => { throw new Error("down"); },
  ];
  for (const counts of bad) {
    const doc = fakeDocument();
    await startPage(doc, service(THREE, { counts }).fetchFn);
    assert.equal(doneText(doc), "");
    assert.equal(doc.elements.done.hidden, true);
    assert.equal(doc.elements.done.textContent, "");
    assert.equal(doc.elements.message.hidden, true);
    await tick(doc, 0, true);
    assert.equal(doc.elements.left.textContent, "1 left");
    assert.equal(doc.elements.message.hidden, true);
    assert.equal(doneText(doc), "");
  }
});

test("E01-REQ-07: a count that fails after a good one hides N done", async () => {
  const doc = fakeDocument();
  let fail = false;
  const svc = service(THREE, { counts: () => (fail ? json({}, 500) : json({ left: 2, done: 1 })) });
  await startPage(doc, svc.fetchFn);
  assert.equal(doneText(doc), "1 done");
  fail = true;
  await tick(doc, 0, true);
  assert.equal(doneText(doc), "");
});

test("E01-REQ-07: a list that failed to load shows no N done and asks for no counts", async () => {
  const doc = fakeDocument();
  const calls = [];
  await startPage(doc, async (url) => { calls.push(url); throw new Error("down"); });
  assert.equal(doc.elements.done.hidden, true);
  assert.deepEqual(calls, [API_URL]);
});

test("a failed tick asks for no new counts and keeps N done", async () => {
  const doc = fakeDocument();
  const svc = service(THREE);
  const failing = async (url, init = {}) => (init.method === "PATCH" ? json({}, 500) : svc.fetchFn(url, init));
  await startPage(doc, failing);
  await tick(doc, 0, true);
  assert.equal(doneText(doc), "1 done");
  assert.equal(doc.elements.message.textContent, MESSAGES.couldntSave);
});

test("a slow older counts answer never overwrites a newer one", async () => {
  const doc = fakeDocument();
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let n = 0;
  const svc = service(THREE, {
    counts: async () => {
      n += 1;
      if (n === 2) { await gate; return json({ left: 9, done: 9 }); } // the older one, slow
      return json({ left: 1, done: n === 1 ? 1 : 2 });
    },
  });
  await startPage(doc, svc.fetchFn);
  const slow = tick(doc, 0, true); // asks counts #2 (slow)
  await new Promise((r) => setTimeout(r, 0));
  await tick(doc, 2, true); // asks counts #3 (fast), newer
  assert.equal(doneText(doc), "2 done");
  release();
  await slow;
  assert.equal(doneText(doc), "2 done");
});

test("a page without a done element still works", async () => {
  const doc = fakeDocument({ withDone: false });
  await startPage(doc, service(THREE).fetchFn);
  await tick(doc, 0, true);
  assert.equal(doc.elements.left.textContent, "1 left");
});

test("loadCounts never rejects", async () => {
  assert.deepEqual(await loadCounts(async () => { throw new Error("x"); }), { message: MESSAGES.couldntRead });
  assert.deepEqual(await loadCounts(async () => ({ ok: true, json: async () => { throw new Error("x"); } })), {
    message: MESSAGES.couldntRead,
  });
  assert.deepEqual(await loadCounts(async () => json({ left: 0, done: 0 })), { counts: { left: 0, done: 0 } });
});
