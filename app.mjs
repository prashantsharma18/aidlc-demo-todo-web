// The to-do page's code. Functions that do not touch the page are exported, so tests can run them in Node.
export const VERSION = "0.1.0";

// The service's list and add call (AD-2).
export const API_URL = "http://127.0.0.1:8000/items";

// The service's counts of items left and done (story 1.2).
export const COUNT_URL = `${API_URL}/count`;

// The service's whole list as plain text (story 2.1), and the name the saved file gets (E02-REQ-14).
export const TEXT_URL = `${API_URL}.txt`;
export const DOWNLOAD_NAME = "todo.txt";

// Every word the person sees comes from here (EXPERIENCE#states-and-wording).
export const MESSAGES = Object.freeze({
  loading: "Loading…",
  unreachable: "Can't reach the to-do service. Start it, then reload the page.",
  couldntRead: "The to-do service couldn't read your list. Your saved items have not been changed.",
  titleNeeded: "Type a title first.",
  couldntSave: "The to-do service couldn't save that. Nothing was changed.",
  couldntDelete: "The to-do service couldn't delete that. Nothing was changed.",
  couldntDeleteDone: "The to-do service couldn't delete the done items. Nothing was changed.",
  couldntGiveList: "The to-do service couldn't give the list. Try again.",
  delete: "Delete",
  left: "left",
  done: "done",
  empty: "Nothing to do yet.",
  emptyLeft: "Nothing left to do.",
});

// Blank means only whitespace. The title itself is never trimmed (INV-1).
function isBlank(title) {
  return title.trim() === "";
}

function isItem(item) {
  return (
    item !== null &&
    typeof item === "object" &&
    Number.isInteger(item.id) &&
    item.id >= 1 &&
    typeof item.title === "string" &&
    typeof item.done === "boolean"
  );
}

function isItemList(body) {
  return body !== null && typeof body === "object" && Array.isArray(body.items) && body.items.every(isItem);
}

// Asks the service for the list. Resolves to {items} or {message}; never rejects.
// The message goes by the call (AD-4): no response is "can't reach", anything else that is not a valid list
// is "couldn't read".
export async function loadList(fetchFn) {
  let response;
  try {
    response = await fetchFn(API_URL);
  } catch {
    return { message: MESSAGES.unreachable };
  }
  try {
    if (!response.ok) return { message: MESSAGES.couldntRead };
    const body = await response.json();
    if (!isItemList(body)) return { message: MESSAGES.couldntRead };
    return { items: body.items };
  } catch {
    return { message: MESSAGES.couldntRead };
  }
}

// Asks the service how many items are left and done. Resolves to {counts: {left, done}} or {message}; never
// rejects. Valid only if both numbers are whole numbers of 0 or more. The page shows the service's done number
// and never counts done rows itself (AD-1).
export async function loadCounts(fetchFn) {
  try {
    const response = await fetchFn(COUNT_URL);
    if (!response.ok) return { message: MESSAGES.couldntRead };
    const body = await response.json();
    const valid = (n) => Number.isInteger(n) && n >= 0;
    if (body === null || typeof body !== "object" || !valid(body.left) || !valid(body.done)) {
      return { message: MESSAGES.couldntRead };
    }
    return { counts: { left: body.left, done: body.done } };
  } catch {
    return { message: MESSAGES.couldntRead };
  }
}

// Asks the service to add an item with exactly this title. Resolves to {item} or {message}; never rejects.
// A blank title is not sent. The message goes by the call (AD-4): no response is "can't reach", the code
// blank_title is "title needed", and any other failure, including a 2xx that is not a valid item, is
// "couldn't save".
export async function addItem(fetchFn, title) {
  if (typeof title !== "string" || isBlank(title)) return { message: MESSAGES.titleNeeded };
  let response;
  try {
    response = await fetchFn(API_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    });
  } catch {
    return { message: MESSAGES.unreachable };
  }
  try {
    const body = await response.json();
    if (!response.ok) {
      const code = body !== null && typeof body === "object" ? body.error?.code : undefined;
      return { message: code === "blank_title" ? MESSAGES.titleNeeded : MESSAGES.couldntSave };
    }
    if (!isItem(body)) return { message: MESSAGES.couldntSave };
    return { item: body };
  } catch {
    return { message: MESSAGES.couldntSave };
  }
}

// Asks the service to set an item's done state. Resolves to {item} or {message}; never rejects.
// No response is "can't reach"; anything else that is not a valid item with this id is "couldn't save".
export async function setDone(fetchFn, id, done) {
  let response;
  try {
    response = await fetchFn(`${API_URL}/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ done }),
    });
  } catch {
    return { message: MESSAGES.unreachable };
  }
  try {
    if (!response.ok) return { message: MESSAGES.couldntSave };
    const body = await response.json();
    if (!isItem(body) || body.id !== id) return { message: MESSAGES.couldntSave };
    return { item: body };
  } catch {
    return { message: MESSAGES.couldntSave };
  }
}

// Asks the service to delete an item. Resolves to {deleted: true} or {message}; never rejects.
// 204 is deleted, and so is 404: the item is already gone, for example deleted in another tab (E01-REQ-04).
// No response is "can't reach"; any other answer is "couldn't delete" (E01-REQ-03).
export async function deleteItem(fetchFn, id) {
  let response;
  try {
    response = await fetchFn(`${API_URL}/${id}`, { method: "DELETE" });
  } catch {
    return { message: MESSAGES.unreachable };
  }
  if (response.status === 204 || response.status === 404) return { deleted: true };
  return { message: MESSAGES.couldntDelete };
}

// Asks the service to delete every done item, in one call that carries no ids: the service decides what is
// done from its own list (INV-1). Resolves to {items} (the items the service kept) or {message}; never rejects.
// No response is "can't reach"; any other answer that is not a 2xx with a valid item list, a 404 included, is
// "couldn't delete the done items" (E01-REQ-18, E01-REQ-20).
export async function clearDone(fetchFn) {
  let response;
  try {
    response = await fetchFn(`${API_URL}/clear-done`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
  } catch {
    return { message: MESSAGES.unreachable };
  }
  try {
    if (!response.ok) return { message: MESSAGES.couldntDeleteDone };
    const body = await response.json();
    if (!isItemList(body)) return { message: MESSAGES.couldntDeleteDone };
    return { items: body.items };
  } catch {
    return { message: MESSAGES.couldntDeleteDone };
  }
}

// Asks the service for the whole list as text. Resolves to {text} or {message}; never rejects.
// No response is "can't reach"; any other answer that is not a 2xx with a text body is "couldn't give the list"
// (E02-REQ-12, E02-REQ-13).
export async function fetchListText(fetchFn) {
  let response;
  try {
    response = await fetchFn(TEXT_URL);
  } catch {
    return { message: MESSAGES.unreachable };
  }
  try {
    if (!response.ok) return { message: MESSAGES.couldntGiveList };
    const text = await response.text();
    if (typeof text !== "string") return { message: MESSAGES.couldntGiveList };
    return { text };
  } catch {
    return { message: MESSAGES.couldntGiveList };
  }
}

// Saves text as a file the browser downloads, named `name`.
export function saveInBrowser(doc, text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain;charset=utf-8" }));
  const link = doc.createElement("a");
  link.href = url;
  link.download = name;
  doc.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

// The row behind each row's checkbox and Delete button ({id, li, box, button}), so one handler on the list
// serves every row.
const rowOf = new WeakMap();

// One li for an item: its box and title in a label, then a Delete button at the end. The title is set as
// text (INV-1).
function buildRow(doc, item) {
  const li = doc.createElement("li");
  if (item.done) li.className = "done";
  const label = doc.createElement("label");
  const box = doc.createElement("input");
  box.type = "checkbox";
  box.checked = item.done;
  const title = doc.createElement("span");
  title.className = "title";
  title.textContent = item.title;
  label.appendChild(box);
  label.appendChild(title);
  li.appendChild(label);
  const button = doc.createElement("button");
  button.type = "button";
  button.className = "delete";
  button.textContent = MESSAGES.delete;
  li.appendChild(button);
  const row = { id: item.id, li, box, button };
  rowOf.set(box, row);
  rowOf.set(button, row);
  return li;
}

// While a tick or a delete is pending on a row, both its controls are disabled, so two calls never overlap
// on one row.
function setRowEnabled(row, enabled) {
  row.box.disabled = !enabled;
  row.button.disabled = !enabled;
}

// Replaces the list's contents with one li per item, in the order given.
export function renderList(doc, listEl, items) {
  listEl.replaceChildren(...items.map((item) => buildRow(doc, item)));
}

function setMessage(doc, text) {
  const line = doc.getElementById("message");
  line.textContent = text;
  line.hidden = text === "";
}

// The item rows on the page: the list's li elements that are neither the loading line nor the empty line.
function itemRows(doc) {
  return Array.from(doc.getElementById("list").children).filter(
    (li) => li.className !== "loading" && li.className !== "empty",
  );
}

// The choice between "All" and "Left", per page. It is only a view: "Left" hides done rows but keeps them in the
// page, so the counts worked out from the rows still cover the whole list (E01-REQ-07).
const viewOf = new WeakMap();

function leftChosen(doc) {
  return viewOf.get(doc) === "left";
}

// Hides the done rows while "Left" is chosen, and shows every row otherwise.
function applyView(doc) {
  const left = leftChosen(doc);
  for (const li of itemRows(doc)) li.hidden = left && li.className === "done";
}

// Shows "Nothing to do yet." (or, while "Left" is chosen, "Nothing left to do.") where the rows would be while the
// loaded list shows no rows, and removes it otherwise. Only called once a list has loaded, so it never shows
// while loading or after a load error.
function showEmpty(doc) {
  const listEl = doc.getElementById("list");
  const existing = Array.from(listEl.children).filter((li) => li.className === "empty");
  const text = leftChosen(doc) ? MESSAGES.emptyLeft : MESSAGES.empty;
  const noRows = itemRows(doc).every((li) => li.hidden);
  if (!noRows) {
    for (const li of existing) li.remove();
  } else if (existing.length === 0) {
    const li = doc.createElement("li");
    li.className = "empty";
    li.textContent = text;
    listEl.appendChild(li);
  } else {
    for (const li of existing) li.textContent = text;
  }
}

// Shows "N left", worked out from the rows on the page (AD-7): the rows that are not done. The rows change
// only once the service has saved, so the count follows them.
function showCount(doc) {
  const line = doc.getElementById("left");
  applyView(doc);
  showEmpty(doc);
  const rows = itemRows(doc);
  line.textContent = `${rows.filter((li) => li.className !== "done").length} ${MESSAGES.left}`;
  line.hidden = false;
}

function hideCount(doc) {
  const line = doc.getElementById("left");
  line.textContent = "";
  line.hidden = true;
}

// Shows one state of the page: {loading: true}, {items} or {message}.
export function showState(doc, state) {
  const listEl = doc.getElementById("list");
  if (state.loading) {
    hideCount(doc);
    setMessage(doc, "");
    const li = doc.createElement("li");
    li.className = "loading";
    li.textContent = MESSAGES.loading;
    listEl.replaceChildren(li);
  } else if (state.message !== undefined) {
    listEl.replaceChildren();
    hideCount(doc);
    setMessage(doc, state.message);
  } else {
    setMessage(doc, "");
    renderList(doc, listEl, state.items);
    showCount(doc);
  }
}

function setAddEnabled(doc, enabled) {
  doc.getElementById("title").disabled = !enabled;
  doc.getElementById("add").disabled = !enabled;
}

// The row shown now for an item id, or null. A clear re-renders every row, so a tick, add or delete that
// answers after it finds the item's row by id rather than keeping the row it started from.
function currentRow(doc, id) {
  for (const li of itemRows(doc)) {
    const row = rowOf.get(li.children[0]?.children[0]);
    if (row && row.id === id) return row;
  }
  return null;
}

// Runs the page: loads the list, then enables the add box and button only if loading succeeded, and wires
// the form's submit (the Add button and Enter alike) to the add flow. Resolves once the list is shown.
// `confirmFn(question)` is the yes/no box asked before "Clear done" deletes; it answers no unless given, so
// a page without one never deletes.
// `saveFn(text, name)` saves the downloaded text as a file; it is the browser's download unless given.
export async function startPage(doc, fetchFn, confirmFn = () => false, saveFn = (text, name) => saveInBrowser(doc, text, name)) {
  const form = doc.getElementById("add-form");
  const box = doc.getElementById("title");
  const listEl = doc.getElementById("list");
  const clearButton = doc.getElementById("clear-done");
  let loaded = false;
  let adding = false;
  let clearing = false;
  // Ids with a tick or delete pending, so a clear that redraws their rows keeps those rows' controls disabled.
  const pendingIds = new Set();
  // Changes saved while a clear was pending. The service may have saved them after the clear, so its answer
  // can lack them: they are applied again once the clear's rows are shown.
  let reapply = [];
  const allButton = doc.getElementById("show-all");
  const leftButton = doc.getElementById("show-left");
  viewOf.set(doc, "all"); // the page opens on "All" (E01-REQ-02)

  // The choice is off until the list has loaded (E01-REQ-24).
  function refreshChoice() {
    for (const button of [allButton, leftButton]) if (button) button.disabled = !loaded;
    const left = leftChosen(doc);
    if (allButton) allButton.className = left ? "" : "chosen";
    if (leftButton) leftButton.className = left ? "chosen" : "";
    if (downloadButton) downloadButton.disabled = !loaded;
    allButton?.setAttribute?.("aria-pressed", String(!left));
    leftButton?.setAttribute?.("aria-pressed", String(left));
  }

  function choose(view) {
    if (!loaded) return;
    viewOf.set(doc, view);
    refreshChoice();
    showCount(doc);
  }
  // "Download": off until the list has loaded (E02-REQ-15). It reads the whole list from the service and saves it;
  // it changes no row, count or choice (INV-1, INV-4). A failure says why on the message line (INV-3).
  const downloadButton = doc.getElementById("download");
  let downloading = false;
  downloadButton?.addEventListener("click", async () => {
    if (!loaded || downloading || downloadButton.disabled) return;
    downloading = true;
    setMessage(doc, "");
    try {
      const result = await fetchListText(fetchFn);
      if (result.text === undefined) {
        setMessage(doc, result.message);
        return;
      }
      try {
        saveFn(result.text, DOWNLOAD_NAME);
      } catch {
        setMessage(doc, MESSAGES.couldntGiveList);
      }
    } finally {
      downloading = false;
    }
  });

  allButton?.addEventListener("click", () => choose("all"));
  leftButton?.addEventListener("click", () => choose("left"));

  // "N done" is the service's number, shown beside "N left". Hidden and empty when the counts cannot be read or
  // the list is not shown; no message either way. An answer older than the latest request is ignored.
  const doneEl = doc.getElementById("done");
  let countRequest = 0;
  function hideDone() {
    if (!doneEl) return;
    doneEl.textContent = "";
    doneEl.hidden = true;
  }
  async function refreshDone() {
    const mine = ++countRequest;
    const result = await loadCounts(fetchFn);
    if (mine !== countRequest || !doneEl) return;
    if (result.counts) {
      doneEl.textContent = `${result.counts.done} ${MESSAGES.done}`;
      doneEl.hidden = false;
    } else {
      hideDone();
    }
  }

  function afterClear(step) {
    if (clearing) reapply.push(step);
  }

  function doneRowCount() {
    return itemRows(doc).filter((li) => li.className === "done").length;
  }

  // "Clear done" is on exactly while the list has loaded, a done row is shown and no clear is pending
  // (E01-REQ-09, E01-REQ-19, E01-REQ-25).
  function refreshClearDone() {
    if (clearButton) clearButton.disabled = !(loaded && !clearing && doneRowCount() > 0);
  }

  async function add() {
    if (!loaded || adding) return;
    setMessage(doc, "");
    const title = box.value;
    if (isBlank(title)) {
      setMessage(doc, MESSAGES.titleNeeded);
      return;
    }
    adding = true;
    setAddEnabled(doc, false);
    let result;
    try {
      result = await addItem(fetchFn, title);
    } finally {
      setAddEnabled(doc, true);
      adding = false;
    }
    if (result.item) {
      const item = result.item;
      // A clear that answered while this add was pending may already show the added item.
      const showAdded = () => currentRow(doc, item.id)?.li ?? listEl.appendChild(buildRow(doc, item));
      afterClear(showAdded);
      const li = showAdded();
      showCount(doc);
      refreshClearDone();
      li.scrollIntoView({ block: "nearest" });
      box.value = "";
      box.focus();
    } else {
      setMessage(doc, result.message);
      box.focus();
    }
  }

  // A tick or untick: the box already shows the wanted state; the row follows only once the service saved.
  listEl.addEventListener("change", async (event) => {
    const box = event.target;
    const row = rowOf.get(box);
    if (!row || row.box !== box || !loaded || box.disabled) return;
    const wanted = box.checked;
    setMessage(doc, "");
    setRowEnabled(row, false);
    pendingIds.add(row.id);
    let result;
    try {
      result = await setDone(fetchFn, row.id, wanted);
    } finally {
      pendingIds.delete(row.id);
      setRowEnabled(currentRow(doc, row.id) ?? row, true);
    }
    // The row shown now: a clear that answered while this tick was pending re-rendered the rows.
    const shownRow = currentRow(doc, row.id) ?? row;
    if (result.item) {
      const done = result.item.done;
      const showTick = (r) => {
        if (!r) return;
        r.li.className = done ? "done" : "";
        r.box.checked = done;
      };
      afterClear(() => showTick(currentRow(doc, row.id)));
      showTick(shownRow);
      showCount(doc);
      refreshClearDone();
      await refreshDone();
    } else {
      shownRow.box.checked = shownRow.li.className === "done";
      setMessage(doc, result.message);
    }
    refreshClearDone();
  });

  // A delete: sent at once, with no question (UJ-1). The row goes only once the service answers that the
  // item is gone; a failed delete leaves the row as it was, its controls enabled again (E01-REQ-01/03/04).
  listEl.addEventListener("click", async (event) => {
    const button = event.target;
    const row = rowOf.get(button);
    if (!row || row.button !== button || !loaded || button.disabled) return;
    setMessage(doc, "");
    setRowEnabled(row, false);
    pendingIds.add(row.id);
    const result = await deleteItem(fetchFn, row.id);
    pendingIds.delete(row.id);
    if (result.deleted) {
      const removeShown = () => currentRow(doc, row.id)?.li.remove(); // shown again by a clear's rows
      afterClear(removeShown);
      row.li.remove();
      removeShown();
      showCount(doc);
      refreshClearDone();
      await refreshDone();
    } else {
      setRowEnabled(currentRow(doc, row.id) ?? row, true);
      setMessage(doc, result.message);
    }
    refreshClearDone();
  });

  // "Clear done": asks in the yes/no box, counting the done rows of the whole list (E01-REQ-10, E01-REQ-23).
  // No sends nothing and changes nothing (E01-REQ-11, E01-REQ-12). Yes sends one clear; the rows become
  // exactly the items the service kept (E01-REQ-17), and a failed clear keeps the rows as they were and says
  // why (E01-REQ-18 to E01-REQ-20).
  clearButton?.addEventListener("click", async () => {
    if (!loaded || clearing || clearButton.disabled) return;
    const n = doneRowCount();
    if (n === 0) return;
    let yes = false;
    try {
      yes = confirmFn(`Delete ${n} done items?`) === true;
    } catch {
      yes = false;
    }
    if (!yes) return;
    setMessage(doc, "");
    clearing = true;
    reapply = [];
    refreshClearDone();
    let result;
    try {
      result = await clearDone(fetchFn);
    } finally {
      clearing = false;
    }
    const steps = reapply;
    reapply = [];
    if (result.items) {
      // The message line is left alone: it was cleared on yes, and may now hold a failed change's message.
      renderList(doc, listEl, result.items);
      for (const step of steps) step();
      for (const id of pendingIds) {
        const pending = currentRow(doc, id);
        if (pending) setRowEnabled(pending, false);
      }
      showCount(doc);
      refreshClearDone();
      await refreshDone();
    } else {
      // A failed clear changed nothing: the shown rows already have every change saved meanwhile.
      setMessage(doc, result.message);
    }
    refreshClearDone();
  });

  setAddEnabled(doc, false);
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    return add();
  });

  showState(doc, { loading: true });
  refreshClearDone();
  refreshChoice();
  const state = await loadList(fetchFn);
  showState(doc, state);
  if (state.items) {
    loaded = true;
    setAddEnabled(doc, true);
  }
  refreshClearDone();
  refreshChoice();
  if (state.items) await refreshDone();
  else hideDone();
}

if (globalThis.document) {
  startPage(
    globalThis.document,
    (url, init) => globalThis.fetch(url, init),
    (question) => globalThis.confirm(question),
  );
}
