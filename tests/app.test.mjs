import { test } from "node:test";
import assert from "node:assert/strict";
import {
  API_URL,
  MESSAGES,
  addItem,
  deleteItem,
  loadList,
  renderList,
  setDone,
  showState,
  startPage,
} from "../app.mjs";

// A minimal fake document: enough of the DOM for the page's code, and loud if item data is parsed as HTML.
class FakeElement {
  constructor(tag, doc = null) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.className = "";
    this.hidden = false;
    this.disabled = false;
    this.value = "";
    this._text = "";
    this._doc = doc;
    this._listeners = {};
    this.scrolledWith = [];
    this.parent = null;
  }
  addEventListener(type, listener) {
    (this._listeners[type] ??= []).push(listener);
  }
  // Fires an event like the browser would; resolves once every listener's returned promise settles.
  async dispatch(type, target = this) {
    const event = {
      type,
      target,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
    };
    await Promise.all((this._listeners[type] ?? []).map((listener) => listener(event)));
    return event;
  }
  focus() {
    if (this._doc) this._doc.activeElement = this;
  }
  scrollIntoView(options) {
    this.scrolledWith.push(options);
  }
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
  set outerHTML(_value) {
    throw new Error("outerHTML must not be used");
  }
  insertAdjacentHTML() {
    throw new Error("insertAdjacentHTML must not be used");
  }
  find(predicate) {
    for (const child of this.children) {
      if (predicate(child)) return child;
      const found = child.find(predicate);
      if (found) return found;
    }
    return null;
  }
}

function fakeDocument() {
  const doc = {
    activeElement: null,
    createElement: (tag) => new FakeElement(tag, doc),
    getElementById: (id) => doc.elements[id] ?? null,
    write() {
      throw new Error("document.write must not be used");
    },
  };
  // As index.html has them: the add box and button start disabled.
  const elements = {
    "add-form": new FakeElement("form", doc),
    title: new FakeElement("input", doc),
    add: new FakeElement("button", doc),
    message: new FakeElement("p", doc),
    left: new FakeElement("p", doc),
    list: new FakeElement("ul", doc),
  };
  elements.title.disabled = true;
  elements.add.disabled = true;
  elements.message.hidden = true;
  elements.left.hidden = true;
  const loading = new FakeElement("li", doc);
  loading.className = "loading";
  loading.textContent = "Loading…";
  elements.list.appendChild(loading);
  doc.elements = elements;
  return doc;
}

function jsonResponse(body, { status = 200 } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => (typeof body === "string" ? JSON.parse(body) : body),
  };
}

const THREE = {
  items: [
    { id: 1, title: "Call the bank", done: false },
    { id: 2, title: "Buy milk", done: true },
    { id: 3, title: "Book dentist", done: false },
  ],
};

async function openPage(fetchFn) {
  const doc = fakeDocument();
  showState(doc, { loading: true });
  showState(doc, await loadList(fetchFn));
  return doc;
}

function listItems(doc) {
  return doc.elements.list.children.filter((c) => c.tagName === "LI");
}

test("loadList calls the service's list call", async () => {
  const urls = [];
  await loadList(async (url) => {
    urls.push(url);
    return jsonResponse({ items: [] });
  });
  assert.deepEqual(urls, ["http://127.0.0.1:8000/items"]);
  assert.equal(API_URL, "http://127.0.0.1:8000/items");
});

test("E01-REQ-01/02: three items in received order, the second done, no message", async () => {
  const doc = await openPage(async () => jsonResponse(THREE));
  const lis = listItems(doc);
  assert.equal(lis.length, 3);
  assert.deepEqual(
    lis.map((li) => li.find((c) => c.className === "title").textContent),
    ["Call the bank", "Buy milk", "Book dentist"],
  );
  assert.deepEqual(lis.map((li) => li.className === "done"), [false, true, false]);
  for (const [i, li] of lis.entries()) {
    const box = li.find((c) => c.tagName === "INPUT");
    assert.equal(box.type, "checkbox");
    assert.equal(box.checked, THREE.items[i].done);
    assert.equal(box.disabled, false);
    assert.equal(li.children[0].tagName, "LABEL");
  }
  assert.equal(doc.elements.message.textContent, "");
  assert.equal(doc.elements.message.hidden, true);
  assert.equal(doc.elements.list.find((c) => c.className === "loading"), null);
});

test("E01-REQ-02: done items keep their place", async () => {
  const items = [
    { id: 1, title: "a", done: true },
    { id: 2, title: "b", done: false },
    { id: 3, title: "c", done: true },
  ];
  const doc = await openPage(async () => jsonResponse({ items }));
  assert.deepEqual(titles(doc), ["a", "b", "c"]);
});

test("E01-REQ-09: while loading, the list holds the Loading… line and there is no message", () => {
  const doc = fakeDocument();
  showState(doc, { loading: true });
  const lis = listItems(doc);
  assert.equal(lis.length, 1);
  assert.equal(lis[0].className, "loading");
  assert.equal(lis[0].textContent, "Loading…");
  assert.equal(MESSAGES.loading, "Loading…");
  assert.equal(doc.elements.message.textContent, "");
});

test("E01-REQ-11: an empty list shows no item, no message and no loading line", async () => {
  const doc = await openPage(async () => jsonResponse({ items: [] }));
  assert.equal(doc.elements.list.children.length, 1);
  assert.equal(doc.elements.list.children[0].className, "empty");
  assert.equal(doc.elements.list.find((c) => c.className === "title"), null);
  assert.equal(doc.elements.list.find((c) => c.className === "loading"), null);
  assert.equal(doc.elements.message.textContent, "");
  assert.equal(doc.elements.message.hidden, true);
});

test("E01-REQ-09: a rejected fetch shows the can't reach message and no list", async () => {
  const doc = await openPage(async () => {
    throw new TypeError("Failed to fetch");
  });
  assert.equal(doc.elements.message.textContent, "Can't reach the to-do service. Start it, then reload the page.");
  assert.equal(doc.elements.message.hidden, false);
  assert.equal(doc.elements.list.children.length, 0);
});

const COULDNT_READ = "The to-do service couldn't read your list. Your saved items have not been changed.";

const SERVICE_ERRORS = {
  "500 storage_unreadable": () =>
    jsonResponse({ error: { code: "storage_unreadable", message: "x" } }, { status: 500 }),
  "500 internal": () => jsonResponse({ error: { code: "internal", message: "x" } }, { status: 500 }),
  "404 not_found": () => jsonResponse({ error: { code: "not_found", message: "x" } }, { status: 404 }),
  "500 with a body that is not JSON": () => jsonResponse("<html>", { status: 500 }),
  "200 with a body that is not JSON": () => jsonResponse("not json"),
  "200 with null": () => jsonResponse(null),
  "200 with an array": () => jsonResponse([]),
  "200 with no items": () => jsonResponse({}),
  "200 with items not a list": () => jsonResponse({ items: {} }),
  "200 with an item missing its title": () => jsonResponse({ items: [{ id: 1, done: false }] }),
  "200 with a title not a string": () => jsonResponse({ items: [{ id: 1, title: 3, done: false }] }),
  "200 with done not a bool": () => jsonResponse({ items: [{ id: 1, title: "a", done: "no" }] }),
  "200 with id zero": () => jsonResponse({ items: [{ id: 0, title: "a", done: false }] }),
  "200 with id not whole": () => jsonResponse({ items: [{ id: 1.5, title: "a", done: false }] }),
  "200 with a null item": () => jsonResponse({ items: [null] }),
};

for (const [name, respond] of Object.entries(SERVICE_ERRORS)) {
  test(`E01-REQ-09: ${name} shows the couldn't read message and no list`, async () => {
    const doc = await openPage(async () => respond());
    assert.equal(doc.elements.message.textContent, COULDNT_READ);
    assert.equal(doc.elements.message.hidden, false);
    assert.equal(doc.elements.list.children.length, 0);
  });
}

test("loadList resolves to {items} or {message}", async () => {
  assert.deepEqual(await loadList(async () => jsonResponse(THREE)), { items: THREE.items });
  assert.deepEqual(await loadList(async () => Promise.reject(new Error("x"))), { message: MESSAGES.unreachable });
  assert.deepEqual(await loadList(async () => jsonResponse({}, { status: 500 })), { message: COULDNT_READ });
});

test("INV-1: a title is set as text exactly as saved, never parsed as HTML", async () => {
  const title = "<b>Oat  milk</b>";
  const doc = fakeDocument();
  const listEl = doc.getElementById("list");
  renderList(doc, listEl, [{ id: 1, title, done: false }]);
  const span = listEl.find((c) => c.className === "title");
  assert.equal(span.tagName, "SPAN");
  assert.equal(span.textContent, title);
  assert.equal(span.children.length, 0);
  assert.equal(listEl.find((c) => c.tagName === "B"), null);
});

test("INV-1: a title through the whole page load keeps its tags and both spaces", async () => {
  const title = "<b>Oat  milk</b>";
  const doc = await openPage(async () => jsonResponse(JSON.stringify({ items: [{ id: 1, title, done: false }] })));
  assert.equal(titles(doc)[0], title);
});

test("a message replaced by a loaded list clears the message", () => {
  const doc = fakeDocument();
  showState(doc, { message: MESSAGES.unreachable });
  showState(doc, { items: THREE.items });
  assert.equal(doc.elements.message.textContent, "");
  assert.equal(doc.elements.message.hidden, true);
  assert.equal(listItems(doc).length, 3);
});

// ---- Adding an item ----

const UNREACHABLE = "Can't reach the to-do service. Start it, then reload the page.";
const TITLE_NEEDED = "Type a title first.";
const COULDNT_SAVE = "The to-do service couldn't save that. Nothing was changed.";

// A fake service: answers GET with `list`, and each POST with the next of `adds` (a function of the title).
function fakeService({ list = THREE, adds = [] } = {}) {
  const calls = [];
  const queue = [...adds];
  const fetchFn = async (url, init) => {
    if (String(url).endsWith("/items/count")) return { ok: false, status: 404 }; // story 1.2's call, not checked here
    calls.push({ url, init });
    if (!init || init.method === undefined) {
      if (list instanceof Error) throw list;
      return jsonResponse(list);
    }
    const next = queue.shift();
    return next(JSON.parse(init.body).title);
  };
  return { fetchFn, calls, posts: () => calls.filter((c) => c.init?.method === "POST") };
}

const created = (id) => (title) => jsonResponse({ id, title, done: false }, { status: 201 });

async function startedPage(service) {
  const doc = fakeDocument();
  await startPage(doc, service.fetchFn);
  return doc;
}

async function submit(doc, title) {
  doc.elements.title.value = title;
  return doc.elements["add-form"].dispatch("submit");
}

function titles(doc) {
  return listItems(doc).map((li) => li.find((c) => c.className === "title").textContent);
}

test("addItem sends a JSON POST with the title to the list call", async () => {
  const service = fakeService({ adds: [created(4)] });
  const result = await addItem(service.fetchFn, "Buy milk");
  assert.deepEqual(result, { item: { id: 4, title: "Buy milk", done: false } });
  assert.equal(service.calls.length, 1);
  const { url, init } = service.calls[0];
  assert.equal(url, API_URL);
  assert.equal(init.method, "POST");
  assert.equal(init.headers["Content-Type"], "application/json");
  assert.equal(init.body, '{"title":"Buy milk"}');
});

test("INV-1: addItem sends the title untrimmed", async () => {
  const service = fakeService({ adds: [created(1)] });
  const result = await addItem(service.fetchFn, "  Oat  milk ");
  assert.equal(JSON.parse(service.calls[0].init.body).title, "  Oat  milk ");
  assert.equal(result.item.title, "  Oat  milk ");
});

test("E01-REQ-05: addItem sends nothing for a blank title", async () => {
  for (const title of ["", "   ", "\t\n"]) {
    const service = fakeService();
    assert.deepEqual(await addItem(service.fetchFn, title), { message: TITLE_NEEDED });
    assert.equal(service.calls.length, 0);
  }
});

const ADD_FAILURES = {
  "a rejected fetch": [() => Promise.reject(new TypeError("Failed to fetch")), UNREACHABLE],
  "400 blank_title": [() => jsonResponse({ error: { code: "blank_title", message: "x" } }, { status: 400 }), TITLE_NEEDED],
  "400 bad_request": [() => jsonResponse({ error: { code: "bad_request", message: "x" } }, { status: 400 }), COULDNT_SAVE],
  "415 not_json": [() => jsonResponse({ error: { code: "not_json", message: "x" } }, { status: 415 }), COULDNT_SAVE],
  "500 storage_unreadable": [
    () => jsonResponse({ error: { code: "storage_unreadable", message: "x" } }, { status: 500 }),
    COULDNT_SAVE,
  ],
  "500 storage_unwritable": [
    () => jsonResponse({ error: { code: "storage_unwritable", message: "x" } }, { status: 500 }),
    COULDNT_SAVE,
  ],
  "500 internal": [() => jsonResponse({ error: { code: "internal", message: "x" } }, { status: 500 }), COULDNT_SAVE],
  "500 with a body that is not JSON": [() => jsonResponse("<html>", { status: 500 }), COULDNT_SAVE],
  "500 with null": [() => jsonResponse(null, { status: 500 }), COULDNT_SAVE],
  "201 with a body that is not JSON": [() => jsonResponse("not json", { status: 201 }), COULDNT_SAVE],
  "201 with null": [() => jsonResponse(null, { status: 201 }), COULDNT_SAVE],
  "201 with an item missing its id": [() => jsonResponse({ title: "a", done: false }, { status: 201 }), COULDNT_SAVE],
  "201 with id zero": [() => jsonResponse({ id: 0, title: "a", done: false }, { status: 201 }), COULDNT_SAVE],
  "201 with a title not a string": [() => jsonResponse({ id: 1, title: 3, done: false }, { status: 201 }), COULDNT_SAVE],
  "201 with done not a bool": [() => jsonResponse({ id: 1, title: "a", done: "no" }, { status: 201 }), COULDNT_SAVE],
  "200 with an error body": [() => jsonResponse({ error: { code: "blank_title" } }), COULDNT_SAVE],
};

for (const [name, [respond, message]] of Object.entries(ADD_FAILURES)) {
  test(`E01-REQ-05/10: addItem with ${name} resolves to the right message`, async () => {
    const service = fakeService({ adds: [respond] });
    assert.deepEqual(await addItem(service.fetchFn, "Buy milk"), { message });
  });

  test(`E01-REQ-05/10: an add with ${name} shows the message and leaves the list and the title`, async () => {
    const doc = await startedPage(fakeService({ adds: [respond] }));
    const before = listItems(doc);
    const event = await submit(doc, "Book dentist");
    assert.equal(event.defaultPrevented, true);
    assert.equal(doc.elements.message.textContent, message);
    assert.equal(doc.elements.message.hidden, false);
    assert.deepEqual(listItems(doc), before);
    assert.equal(doc.elements.title.value, "Book dentist");
    assert.equal(doc.elements.title.disabled, false);
    assert.equal(doc.elements.add.disabled, false);
  });
}

test("E01-REQ-10: the add box and button are disabled until the list has loaded", async () => {
  let answer;
  const pending = new Promise((resolve) => {
    answer = resolve;
  });
  const doc = fakeDocument();
  const started = startPage(doc, () => pending);
  assert.equal(doc.elements.title.disabled, true);
  assert.equal(doc.elements.add.disabled, true);
  assert.equal(listItems(doc)[0].className, "loading");
  answer(jsonResponse(THREE));
  await started;
  assert.equal(doc.elements.title.disabled, false);
  assert.equal(doc.elements.add.disabled, false);
  assert.equal(listItems(doc).length, 3);
});

test("E01-REQ-10: the add box and button stay disabled when loading failed", async () => {
  for (const fetchFn of [
    async () => {
      throw new TypeError("Failed to fetch");
    },
    async () => jsonResponse({ error: { code: "storage_unreadable", message: "x" } }, { status: 500 }),
  ]) {
    const doc = fakeDocument();
    await startPage(doc, fetchFn);
    assert.equal(doc.elements.title.disabled, true);
    assert.equal(doc.elements.add.disabled, true);
    assert.equal(doc.elements.list.children.length, 0);
    assert.notEqual(doc.elements.message.textContent, "");
  }
});

test("opening the page through startPage shows the same messages as before", async () => {
  let doc = fakeDocument();
  await startPage(doc, async () => {
    throw new TypeError("Failed to fetch");
  });
  assert.equal(doc.elements.message.textContent, UNREACHABLE);
  doc = fakeDocument();
  await startPage(doc, async () => jsonResponse({}, { status: 500 }));
  assert.equal(doc.elements.message.textContent, COULDNT_READ);
  doc = await startedPage(fakeService({ list: { items: [] } }));
  assert.equal(doc.elements.list.children.length, 1);
  assert.equal(doc.elements.message.hidden, true);
});

test("E01-REQ-04: an add shows the new item last, to do, scrolls to it and readies the box", async () => {
  const service = fakeService({ adds: [created(4)] });
  const doc = await startedPage(service);
  const event = await submit(doc, "Buy milk");
  assert.equal(event.defaultPrevented, true);
  const posts = service.posts();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].url, API_URL);
  assert.equal(posts[0].init.headers["Content-Type"], "application/json");
  assert.equal(posts[0].init.body, '{"title":"Buy milk"}');
  const lis = listItems(doc);
  assert.deepEqual(titles(doc), ["Call the bank", "Buy milk", "Book dentist", "Buy milk"]);
  const last = lis[3];
  assert.notEqual(last.className, "done");
  const box = last.find((c) => c.tagName === "INPUT");
  assert.equal(box.type, "checkbox");
  assert.equal(box.checked, false);
  assert.equal(box.disabled, false);
  assert.deepEqual(last.scrolledWith, [{ block: "nearest" }]);
  assert.equal(doc.elements.title.value, "");
  assert.equal(doc.activeElement, doc.elements.title);
  assert.equal(doc.elements.message.textContent, "");
  assert.equal(doc.elements.message.hidden, true);
  assert.equal(service.calls.filter((c) => !c.init?.method).length, 1); // the list was not reloaded
});

test("E01-REQ-04: two adds in a row, to an empty list, appear in order", async () => {
  const doc = await startedPage(fakeService({ list: { items: [] }, adds: [created(1), created(2)] }));
  await submit(doc, "Buy milk");
  await submit(doc, "Call the bank");
  assert.deepEqual(titles(doc), ["Buy milk", "Call the bank"]);
});

test("INV-1: an untrimmed title is sent and shown exactly, as text", async () => {
  const service = fakeService({ adds: [created(4), created(5)] });
  const doc = await startedPage(service);
  await submit(doc, "  Oat  milk ");
  await submit(doc, "<b>x</b>");
  assert.equal(JSON.parse(service.posts()[0].init.body).title, "  Oat  milk ");
  assert.deepEqual(titles(doc).slice(3), ["  Oat  milk ", "<b>x</b>"]);
  assert.equal(doc.elements.list.find((c) => c.tagName === "B"), null);
});

test("E01-REQ-05: a blank title sends nothing, shows title needed and leaves the list", async () => {
  for (const title of ["", "   "]) {
    const service = fakeService();
    const doc = await startedPage(service);
    const before = listItems(doc);
    await submit(doc, title);
    assert.equal(service.posts().length, 0);
    assert.equal(doc.elements.message.textContent, TITLE_NEEDED);
    assert.equal(doc.elements.message.hidden, false);
    assert.deepEqual(listItems(doc), before);
    assert.equal(doc.elements.title.disabled, false);
  }
});

test("E01-REQ-10: the box and button are disabled while an add is in flight, enabled after", async () => {
  let answer;
  const pending = new Promise((resolve) => {
    answer = resolve;
  });
  const service = fakeService({ adds: [() => pending] });
  const doc = await startedPage(service);
  doc.elements.title.value = "Buy milk";
  const done = doc.elements["add-form"].dispatch("submit");
  await Promise.resolve();
  assert.equal(doc.elements.title.disabled, true);
  assert.equal(doc.elements.add.disabled, true);
  answer(jsonResponse({ id: 4, title: "Buy milk", done: false }, { status: 201 }));
  await done;
  assert.equal(doc.elements.title.disabled, false);
  assert.equal(doc.elements.add.disabled, false);
  assert.equal(listItems(doc).length, 4);
});

test("E01-REQ-10: a message is cleared by the next successful add", async () => {
  const doc = await startedPage(fakeService({ adds: [() => Promise.reject(new Error("x")), created(4)] }));
  await submit(doc, "Buy milk");
  assert.equal(doc.elements.message.textContent, UNREACHABLE);
  await submit(doc, "Buy milk");
  assert.equal(doc.elements.message.textContent, "");
  assert.equal(doc.elements.message.hidden, true);
  assert.equal(titles(doc).at(-1), "Buy milk");
});

// ---- Ticking and unticking ----

// A fake service for ticks: GET lists, POST adds (id 4), PATCH answers with the next of `patches`.
function tickService({ patches = [], list = THREE } = {}) {
  const calls = [];
  const queue = [...patches];
  const fetchFn = async (url, init) => {
    if (String(url).endsWith("/items/count")) return { ok: false, status: 404 }; // story 1.2's call, not checked here
    calls.push({ url, init });
    if (!init?.method) return jsonResponse(list);
    if (init.method === "POST") {
      return jsonResponse({ id: 4, title: JSON.parse(init.body).title, done: false }, { status: 201 });
    }
    return queue.shift()(url, JSON.parse(init.body));
  };
  return { fetchFn, calls, patches: () => calls.filter((c) => c.init?.method === "PATCH") };
}

const saved = (id, title) => (_url, body) => jsonResponse({ id, title, done: body.done });

function boxOf(li) {
  return li.find((c) => c.tagName === "INPUT");
}

// As the browser does: the box changes state, then a change event reaches the list.
async function toggle(doc, index) {
  const box = boxOf(listItems(doc)[index]);
  box.checked = !box.checked;
  await doc.elements.list.dispatch("change", box);
  return box;
}

const SET_DONE_FAILURES = {
  "a rejected fetch": [() => Promise.reject(new TypeError("x")), UNREACHABLE],
  "404": [() => jsonResponse({ error: { code: "not_found", message: "x" } }, { status: 404 }), COULDNT_SAVE],
  "400": [() => jsonResponse({ error: { code: "bad_request", message: "x" } }, { status: 400 }), COULDNT_SAVE],
  "415": [() => jsonResponse({}, { status: 415 }), COULDNT_SAVE],
  "500": [() => jsonResponse({}, { status: 500 }), COULDNT_SAVE],
  "500 not JSON": [() => jsonResponse("<html>", { status: 500 }), COULDNT_SAVE],
  "200 not JSON": [() => jsonResponse("nope"), COULDNT_SAVE],
  "200 null": [() => jsonResponse(null), COULDNT_SAVE],
  "200 not an item": [() => jsonResponse({ id: 1, title: "a" }), COULDNT_SAVE],
  "200 other id": [() => jsonResponse({ id: 2, title: "a", done: true }), COULDNT_SAVE],
};

test("E01-REQ-06: setDone sends a JSON PATCH to the item's URL and resolves to the item", async () => {
  const service = tickService({ patches: [saved(1, "Call the bank")] });
  const result = await setDone(service.fetchFn, 1, true);
  assert.deepEqual(result, { item: { id: 1, title: "Call the bank", done: true } });
  const { url, init } = service.calls[0];
  assert.equal(url, `${API_URL}/1`);
  assert.equal(init.method, "PATCH");
  assert.equal(init.headers["Content-Type"], "application/json");
  assert.equal(init.body, '{"done":true}');
});

for (const [name, [respond, message]] of Object.entries(SET_DONE_FAILURES)) {
  test(`E01-REQ-10: setDone with ${name} resolves to the message`, async () => {
    const service = tickService({ patches: [respond] });
    assert.deepEqual(await setDone(service.fetchFn, 1, true), { message });
  });

  test(`E01-REQ-10: a tick with ${name} leaves the row, restores the box, shows the message`, async () => {
    const doc = await startedPage(tickService({ patches: [respond] }));
    const box = await toggle(doc, 0);
    assert.equal(box.checked, false);
    assert.equal(box.disabled, false);
    assert.notEqual(listItems(doc)[0].className, "done");
    assert.equal(doc.elements.message.textContent, message);
    assert.equal(doc.elements.message.hidden, false);
  });
}

test("E01-REQ-06: ticking sends the wanted state and the row becomes done in place", async () => {
  const service = tickService({ patches: [saved(1, "Call the bank")] });
  const doc = await startedPage(service);
  const box = await toggle(doc, 0);
  assert.equal(service.patches().length, 1);
  assert.equal(service.patches()[0].url, `${API_URL}/1`);
  assert.equal(service.patches()[0].init.body, '{"done":true}');
  assert.equal(listItems(doc)[0].className, "done");
  assert.equal(box.checked, true);
  assert.deepEqual(titles(doc), ["Call the bank", "Buy milk", "Book dentist"]);
});

test("E01-REQ-07: unticking a done item makes it to do, in place", async () => {
  const service = tickService({ patches: [saved(2, "Buy milk")] });
  const doc = await startedPage(service);
  const box = await toggle(doc, 1);
  assert.equal(service.patches()[0].url, `${API_URL}/2`);
  assert.equal(service.patches()[0].init.body, '{"done":false}');
  assert.notEqual(listItems(doc)[1].className, "done");
  assert.equal(box.checked, false);
  assert.deepEqual(titles(doc), ["Call the bank", "Buy milk", "Book dentist"]);
});

test("E01-REQ-06: the box is disabled while the change is saved, enabled after", async () => {
  let answer;
  const pending = new Promise((resolve) => {
    answer = resolve;
  });
  const doc = await startedPage(tickService({ patches: [() => pending] }));
  const box = boxOf(listItems(doc)[0]);
  box.checked = true;
  const done = doc.elements.list.dispatch("change", box);
  await Promise.resolve();
  assert.equal(box.disabled, true);
  assert.equal(listItems(doc)[0].className, "");
  answer(jsonResponse({ id: 1, title: "Call the bank", done: true }));
  await done;
  assert.equal(box.disabled, false);
  assert.equal(listItems(doc)[0].className, "done");
});

test("E01-REQ-06: a message is cleared when the next change starts and succeeds", async () => {
  const doc = await startedPage(
    tickService({ patches: [() => Promise.reject(new Error("x")), saved(1, "Call the bank")] }),
  );
  await toggle(doc, 0);
  assert.equal(doc.elements.message.textContent, UNREACHABLE);
  await toggle(doc, 0);
  assert.equal(doc.elements.message.textContent, "");
  assert.equal(doc.elements.message.hidden, true);
  assert.equal(listItems(doc)[0].className, "done");
});

test("E01-REQ-10: a failed untick restores the checked box", async () => {
  const doc = await startedPage(tickService({ patches: [() => jsonResponse({}, { status: 500 })] }));
  const box = await toggle(doc, 1);
  assert.equal(box.checked, true);
  assert.equal(listItems(doc)[1].className, "done");
});

test("E01-REQ-10: an item added without reload can be ticked and stays last", async () => {
  const doc = await startedPage(tickService({ patches: [saved(4, "Buy eggs")] }));
  await submit(doc, "Buy eggs");
  await toggle(doc, 3);
  assert.equal(listItems(doc)[3].className, "done");
  assert.equal(titles(doc).at(-1), "Buy eggs");
  assert.equal(listItems(doc).length, 4);
});

test("INV-1: a tick leaves the title as shown", async () => {
  const title = "  <b>Oat  milk </b>";
  const doc = await startedPage(
    tickService({ list: { items: [{ id: 1, title, done: false }] }, patches: [saved(1, "other")] }),
  );
  await toggle(doc, 0);
  assert.equal(titles(doc)[0], title);
});

test("E01-REQ-10: when the list failed to load there is nothing to tick", async () => {
  const doc = fakeDocument();
  await startPage(doc, async () => jsonResponse({}, { status: 500 }));
  assert.equal(listItems(doc).length, 0);
});

// ---- Deleting an item (story 1.1 of the tidy-up epic: its E01-REQ-01..04) ----

const COULDNT_DELETE = "The to-do service couldn't delete that. Nothing was changed.";

// An answer with no body, like the service's 204.
function emptyResponse(status) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      throw new SyntaxError("Unexpected end of JSON input");
    },
  };
}

const notFound = () => jsonResponse({ error: { code: "not_found", message: "x" } }, { status: 404 });

// A fake service: GET lists, POST adds (id 4), PATCH answers with the next of `patches`, DELETE with the next
// of `deletes` (a function of the URL).
function deleteService({ deletes = [], patches = [], list = THREE } = {}) {
  const calls = [];
  const deleteQueue = [...deletes];
  const patchQueue = [...patches];
  const fetchFn = async (url, init) => {
    if (String(url).endsWith("/items/count")) return { ok: false, status: 404 }; // story 1.2's call, not checked here
    calls.push({ url, init });
    if (!init?.method) return jsonResponse(list);
    if (init.method === "POST") {
      return jsonResponse({ id: 4, title: JSON.parse(init.body).title, done: false }, { status: 201 });
    }
    if (init.method === "PATCH") return patchQueue.shift()(url, JSON.parse(init.body));
    return deleteQueue.shift()(url);
  };
  return { fetchFn, calls, deletes: () => calls.filter((c) => c.init?.method === "DELETE") };
}

function deleteButtonOf(li) {
  return li.find((c) => c.tagName === "BUTTON");
}

// As the browser does: a click on the button reaches the list with the button as its target.
async function clickDelete(doc, index) {
  const button = deleteButtonOf(listItems(doc)[index]);
  await doc.elements.list.dispatch("click", button);
  return button;
}

function rowState(li) {
  return {
    title: li.find((c) => c.className === "title").textContent,
    done: li.className === "done",
    checked: boxOf(li).checked,
    boxDisabled: boxOf(li).disabled,
    buttonDisabled: deleteButtonOf(li).disabled,
  };
}

test("E01-REQ-01: each row has a Delete button at its end, after the label", async () => {
  const doc = await startedPage(deleteService());
  await submit(doc, "Buy eggs");
  const lis = listItems(doc);
  assert.equal(lis.length, 4);
  for (const li of lis) {
    assert.equal(li.children.length, 2);
    assert.equal(li.children[0].tagName, "LABEL");
    const button = li.children[1];
    assert.equal(button.tagName, "BUTTON");
    assert.equal(button.type, "button");
    assert.equal(button.className, "delete");
    assert.equal(button.textContent, "Delete");
    assert.equal(button.disabled, false);
  }
  assert.equal(MESSAGES.delete, "Delete");
});

test("E01-REQ-01: deleteItem sends one DELETE to the item's URL with no body or headers", async () => {
  const service = deleteService({ deletes: [() => emptyResponse(204)] });
  assert.deepEqual(await deleteItem(service.fetchFn, 2), { deleted: true });
  assert.equal(service.calls.length, 1);
  assert.equal(service.calls[0].url, `${API_URL}/2`);
  assert.deepEqual(service.calls[0].init, { method: "DELETE" });
});

test("E01-REQ-04: deleteItem with 404 resolves to deleted", async () => {
  assert.deepEqual(await deleteItem(deleteService({ deletes: [notFound] }).fetchFn, 2), { deleted: true });
  const notJson404 = () => jsonResponse("<html>", { status: 404 });
  assert.deepEqual(await deleteItem(deleteService({ deletes: [notJson404] }).fetchFn, 2), { deleted: true });
});

const DELETE_FAILURES = {
  "a rejected fetch": [() => Promise.reject(new TypeError("Failed to fetch")), UNREACHABLE],
  "500 storage_unreadable": [
    () => jsonResponse({ error: { code: "storage_unreadable", message: "x" } }, { status: 500 }),
    COULDNT_DELETE,
  ],
  "500 storage_unwritable": [
    () => jsonResponse({ error: { code: "storage_unwritable", message: "x" } }, { status: 500 }),
    COULDNT_DELETE,
  ],
  "500 with a body that is not JSON": [() => jsonResponse("<html>", { status: 500 }), COULDNT_DELETE],
  "400": [() => jsonResponse({ error: { code: "bad_request", message: "x" } }, { status: 400 }), COULDNT_DELETE],
  "415": [() => jsonResponse({ error: { code: "not_json", message: "x" } }, { status: 415 }), COULDNT_DELETE],
  "200": [() => jsonResponse({ id: 2, title: "Buy milk", done: true }), COULDNT_DELETE],
  "200 with a body that is not JSON": [() => jsonResponse("nope"), COULDNT_DELETE],
};

for (const [name, [respond, message]] of Object.entries(DELETE_FAILURES)) {
  test(`E01-REQ-03: deleteItem with ${name} resolves to the message`, async () => {
    assert.deepEqual(await deleteItem(deleteService({ deletes: [respond] }).fetchFn, 2), { message });
  });

  test(`E01-REQ-03: a delete with ${name} keeps the row as it was, shows the message, enables it again`, async () => {
    const doc = await startedPage(deleteService({ deletes: [respond] }));
    const before = listItems(doc).map(rowState);
    const li = listItems(doc)[1];
    await clickDelete(doc, 1);
    assert.equal(listItems(doc)[1], li);
    assert.deepEqual(listItems(doc).map(rowState), before);
    assert.equal(rowState(li).buttonDisabled, false);
    assert.equal(rowState(li).boxDisabled, false);
    assert.equal(doc.elements.message.textContent, message);
    assert.equal(doc.elements.message.hidden, false);
  });
}

test("E01-REQ-01/INV-1: a delete answered 204 removes only that row, with no message and no question", async () => {
  const realConfirm = globalThis.confirm;
  globalThis.confirm = () => {
    throw new Error("no confirmation question");
  };
  try {
    const service = deleteService({ deletes: [() => emptyResponse(204)] });
    const doc = await startedPage(service);
    const [first, , third] = listItems(doc);
    const before = [rowState(first), rowState(third)];
    await clickDelete(doc, 1);
    assert.equal(service.deletes().length, 1);
    assert.equal(service.deletes()[0].url, `${API_URL}/2`);
    assert.equal(service.deletes()[0].init.body, undefined);
    assert.deepEqual(listItems(doc), [first, third]);
    assert.deepEqual([rowState(first), rowState(third)], before);
    assert.deepEqual(titles(doc), ["Call the bank", "Book dentist"]);
    assert.equal(doc.elements.message.textContent, "");
    assert.equal(doc.elements.message.hidden, true);
  } finally {
    globalThis.confirm = realConfirm;
  }
});

test("E01-REQ-04: a delete answered 404 removes the row and clears any message", async () => {
  const doc = await startedPage(
    deleteService({ deletes: [() => Promise.reject(new TypeError("x")), notFound] }),
  );
  await clickDelete(doc, 1);
  assert.equal(doc.elements.message.textContent, UNREACHABLE);
  await clickDelete(doc, 1);
  assert.deepEqual(titles(doc), ["Call the bank", "Book dentist"]);
  assert.equal(doc.elements.message.textContent, "");
  assert.equal(doc.elements.message.hidden, true);
});

test("E01-REQ-01: while a delete is pending, that row's button and box are disabled, other rows not", async () => {
  let answer;
  const pending = new Promise((resolve) => {
    answer = resolve;
  });
  const service = deleteService({ deletes: [() => pending] });
  const doc = await startedPage(service);
  const clicked = clickDelete(doc, 1);
  await Promise.resolve();
  const [first, second, third] = listItems(doc);
  assert.equal(rowState(second).buttonDisabled, true);
  assert.equal(rowState(second).boxDisabled, true);
  for (const li of [first, third]) {
    assert.equal(rowState(li).buttonDisabled, false);
    assert.equal(rowState(li).boxDisabled, false);
  }
  assert.equal(listItems(doc).length, 3);
  // A second click on the disabled button sends nothing.
  await doc.elements.list.dispatch("click", deleteButtonOf(second));
  assert.equal(service.deletes().length, 1);
  answer(emptyResponse(204));
  await clicked;
  assert.deepEqual(listItems(doc), [first, third]);
});

test("a delete clears the message line when it starts", async () => {
  let answer;
  const pending = new Promise((resolve) => {
    answer = resolve;
  });
  const doc = await startedPage(deleteService({ deletes: [() => pending] }));
  await submit(doc, " ");
  assert.equal(doc.elements.message.textContent, TITLE_NEEDED);
  const clicked = clickDelete(doc, 0);
  await Promise.resolve();
  assert.equal(doc.elements.message.textContent, "");
  assert.equal(doc.elements.message.hidden, true);
  answer(emptyResponse(204));
  await clicked;
});

test("INV-1: after a delete, the other rows can still be ticked and deleted", async () => {
  const service = deleteService({
    deletes: [() => emptyResponse(204), () => emptyResponse(204)],
    patches: [saved(3, "Book dentist")],
  });
  const doc = await startedPage(service);
  await clickDelete(doc, 0);
  assert.deepEqual(titles(doc), ["Buy milk", "Book dentist"]);
  const box = await toggle(doc, 1);
  assert.equal(service.calls.at(-1).url, `${API_URL}/3`);
  assert.equal(box.checked, true);
  assert.equal(listItems(doc)[1].className, "done");
  await clickDelete(doc, 0);
  assert.equal(service.deletes().at(-1).url, `${API_URL}/2`);
  assert.deepEqual(titles(doc), ["Book dentist"]);
});

test("an item added without reload can be deleted", async () => {
  const service = deleteService({ deletes: [() => emptyResponse(204)] });
  const doc = await startedPage(service);
  await submit(doc, "Buy eggs");
  await clickDelete(doc, 3);
  assert.equal(service.deletes()[0].url, `${API_URL}/4`);
  assert.deepEqual(titles(doc), ["Call the bank", "Buy milk", "Book dentist"]);
});

test("while a tick is pending, that row's Delete button is disabled and sends nothing", async () => {
  let answer;
  const pending = new Promise((resolve) => {
    answer = resolve;
  });
  const service = deleteService({ patches: [() => pending] });
  const doc = await startedPage(service);
  const li = listItems(doc)[0];
  boxOf(li).checked = true;
  const ticked = doc.elements.list.dispatch("change", boxOf(li));
  await Promise.resolve();
  assert.equal(rowState(li).buttonDisabled, true);
  await doc.elements.list.dispatch("click", deleteButtonOf(li));
  assert.equal(service.deletes().length, 0);
  answer(jsonResponse({ id: 1, title: "Call the bank", done: true }));
  await ticked;
  assert.equal(rowState(li).buttonDisabled, false);
  assert.equal(rowState(li).boxDisabled, false);
  assert.equal(li.className, "done");
});

test("a click elsewhere in the list sends nothing", async () => {
  const service = deleteService();
  const doc = await startedPage(service);
  const li = listItems(doc)[0];
  await doc.elements.list.dispatch("click", li);
  await doc.elements.list.dispatch("click", boxOf(li));
  await doc.elements.list.dispatch("click", li.find((c) => c.className === "title"));
  assert.equal(service.deletes().length, 0);
  assert.equal(listItems(doc).length, 3);
});

test("INV-1: a title with tags keeps being text after a failed delete", async () => {
  const title = "<b>Oat  milk</b>";
  const doc = await startedPage(
    deleteService({ list: { items: [{ id: 1, title, done: false }] }, deletes: [() => emptyResponse(500)] }),
  );
  await clickDelete(doc, 0);
  assert.equal(titles(doc)[0], title);
  assert.equal(doc.elements.list.find((c) => c.tagName === "B"), null);
});

// ---- How many are left (story 1.2 of the tidy-up epic: E01-REQ-05) ----

const left = (doc) => (doc.elements.left.hidden ? null : doc.elements.left.textContent);

test("E01-REQ-05: V1 the list loads with three items, one done: 2 left", async () => {
  const doc = await startedPage(deleteService());
  assert.equal(left(doc), "2 left");
});

test("E01-REQ-05: V2 add, tick, untick, delete to do, delete done: each count right", async () => {
  const service = deleteService({
    patches: [saved(1, "Call the bank"), saved(1, "Call the bank")],
    deletes: [() => emptyResponse(204), () => emptyResponse(204)],
  });
  const doc = await startedPage(service);
  await submit(doc, "Buy eggs");
  assert.equal(left(doc), "3 left");
  await toggle(doc, 0);
  assert.equal(left(doc), "2 left");
  await toggle(doc, 0);
  assert.equal(left(doc), "3 left");
  await clickDelete(doc, 2); // Book dentist, to do
  assert.equal(left(doc), "2 left");
  await clickDelete(doc, 1); // Buy milk, done
  assert.equal(left(doc), "2 left");
});

test("E01-REQ-05: V3 a failed add, tick, untick or delete keeps the count", async () => {
  const fail = () => jsonResponse({}, { status: 500 });
  const service = deleteService({ patches: [fail, fail], deletes: [fail] });
  const doc = await startedPage(service);
  await submit(doc, " ");
  assert.equal(left(doc), "2 left");
  await toggle(doc, 0);
  await toggle(doc, 1);
  await clickDelete(doc, 0);
  assert.equal(left(doc), "2 left");
});

test("E01-REQ-05: V7 a delete answered 404 drops the count when the item was to do", async () => {
  const doc = await startedPage(deleteService({ deletes: [notFound, notFound] }));
  await clickDelete(doc, 0);
  assert.equal(left(doc), "1 left");
  await clickDelete(doc, 0); // Buy milk, done
  assert.equal(left(doc), "1 left");
});

test("E01-REQ-05: V4 every item done, or an empty list: 0 left", async () => {
  const done = { items: [{ id: 1, title: "a", done: true }] };
  assert.equal(left(await startedPage(deleteService({ list: done }))), "0 left");
  assert.equal(left(await startedPage(deleteService({ list: { items: [] } }))), "0 left");
  const one = { items: [THREE.items[0]] };
  const doc = await startedPage(deleteService({ deletes: [() => emptyResponse(204)], list: one }));
  await clickDelete(doc, 0);
  assert.equal(left(doc), "0 left");
});

test("E01-REQ-05: V5 no count while loading or after a load error", async () => {
  const doc = fakeDocument();
  showState(doc, { loading: true });
  assert.equal(left(doc), null);
  showState(doc, await loadList(async () => jsonResponse(THREE)));
  assert.equal(left(doc), "2 left");
  showState(doc, { loading: true });
  assert.equal(left(doc), null);
  assert.equal(doc.elements.left.textContent, "");
  showState(doc, await loadList(() => Promise.reject(new TypeError("x"))));
  assert.equal(left(doc), null);
  showState(doc, await loadList(async () => jsonResponse({}, { status: 500 })));
  assert.equal(left(doc), null);
});

test("INV-1: counting changes no row", async () => {
  const doc = await startedPage(deleteService());
  const before = listItems(doc).map(rowState);
  showState(doc, { items: THREE.items });
  assert.deepEqual(listItems(doc).map(rowState), before);
});

// ---- An empty list (backlog story: nothing to do yet) ----

const emptyText = (doc) => {
  const li = doc.elements.list.find((c) => c.className === "empty");
  return li ? li.textContent : null;
};

test("REQ-01: V1 a loaded empty list says Nothing to do yet. and 0 left", async () => {
  const doc = await startedPage(deleteService({ list: { items: [] } }));
  assert.equal(emptyText(doc), "Nothing to do yet.");
  assert.equal(MESSAGES.empty, "Nothing to do yet.");
  assert.equal(left(doc), "0 left");
  assert.equal(listItems(doc).filter((li) => li.className !== "empty").length, 0);
});

test("REQ-02/03: V2/V3 adding removes the text, deleting the last item brings it back", async () => {
  const service = deleteService({ list: { items: [] }, deletes: [() => emptyResponse(204)] });
  const doc = await startedPage(service);
  await submit(doc, "Buy eggs");
  assert.equal(emptyText(doc), null);
  assert.deepEqual(titles(doc), ["Buy eggs"]);
  assert.equal(left(doc), "1 left");
  await clickDelete(doc, 0);
  assert.equal(emptyText(doc), "Nothing to do yet.");
  assert.equal(listItems(doc).length, 1);
  assert.equal(left(doc), "0 left");
});

test("REQ-03: a failed delete of the last item keeps the row and shows no text", async () => {
  const doc = await startedPage(
    deleteService({ list: { items: [THREE.items[0]] }, deletes: [() => emptyResponse(500)] }),
  );
  await clickDelete(doc, 0);
  assert.equal(emptyText(doc), null);
  assert.deepEqual(titles(doc), ["Call the bank"]);
});

test("REQ-06: V4 items that are all ticked show their rows, not the text", async () => {
  const doc = await startedPage(deleteService({ list: { items: [{ id: 1, title: "a", done: true }] } }));
  assert.equal(emptyText(doc), null);
  assert.deepEqual(titles(doc), ["a"]);
  assert.equal(emptyText(await startedPage(deleteService())), null);
});

test("REQ-04/05: V5 no text while loading or after a load error", async () => {
  const doc = fakeDocument();
  showState(doc, { items: [] });
  assert.equal(emptyText(doc), "Nothing to do yet.");
  showState(doc, { loading: true });
  assert.equal(emptyText(doc), null);
  showState(doc, { items: [] });
  showState(doc, { message: MESSAGES.unreachable });
  assert.equal(emptyText(doc), null);
  const failed = fakeDocument();
  await startPage(failed, async () => jsonResponse({}, { status: 500 }));
  assert.equal(emptyText(failed), null);
});

test("showing an empty list twice leaves one line of text", () => {
  const doc = fakeDocument();
  showState(doc, { items: [] });
  showState(doc, { items: [] });
  assert.equal(doc.elements.list.children.length, 1);
});
