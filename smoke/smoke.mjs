// The product check: starts todo-api and this page, drives the page in a headless browser as a person would,
// and checks what the person would see. Node built-ins only, no packages.
//
//   SMOKE_BROWSER=/path/to/chrome-headless-shell node smoke/smoke.mjs
//
// todo-api comes from $AIDLC_REPO_TODO_API, else ../todo-api beside this folder.
// Exit codes: 0 the journey passed; 1 a check failed; 75 it cannot run here (no browser, no todo-api checkout,
// port 8000 or 8001 already in use). Everything it starts is stopped, and its temporary folders removed,
// also when a step fails.

import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const API_PORT = 8000; // fixed by app.mjs's API_URL
const WEB_PORT = 8001; // fixed by todo-api's ALLOWED_ORIGINS
const PAGE_URL = `http://localhost:${WEB_PORT}/`;
const WAIT_MS = 15000;

const EXIT_FAILED = 1;
const EXIT_CANNOT_RUN = 75;

class CannotRun extends Error {}
class CheckFailed extends Error {}

const cleanups = [];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---- Can it run here? ----

function findBrowser() {
  const browser = process.env.SMOKE_BROWSER;
  if (!browser) throw new CannotRun("SMOKE_BROWSER is not set (the path of a headless Chromium).");
  if (!fs.statSync(browser, { throwIfNoEntry: false })?.isFile()) {
    throw new CannotRun(`SMOKE_BROWSER is not a file: ${browser}`);
  }
  return browser;
}

function findApi() {
  const dir = path.resolve(process.env.AIDLC_REPO_TODO_API || path.join(WEB_DIR, "..", "todo-api"));
  if (!fs.existsSync(path.join(dir, "todo_api", "__main__.py"))) {
    throw new CannotRun(`No todo-api checkout at ${dir} (set AIDLC_REPO_TODO_API).`);
  }
  return dir;
}

function checkPortFree(port) {
  return new Promise((resolve, reject) => {
    const probe = http.createServer();
    probe.once("error", (error) => {
      reject(new CannotRun(`Port ${port} on 127.0.0.1 is not available (${error.code}).`));
    });
    probe.listen(port, "127.0.0.1", () => probe.close(resolve));
  });
}

function makeTempDir(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `todo-smoke-${name}-`));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  return dir;
}

// ---- Starting the product ----

function startProcess(name, command, args, options) {
  const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], ...options });
  let output = "";
  const keep = (chunk) => {
    output = (output + chunk).slice(-4000);
  };
  child.stdout.on("data", keep);
  child.stderr.on("data", keep);
  const exited = new Promise((resolve) => {
    child.once("exit", resolve);
    child.once("error", resolve);
  });
  const started = new Promise((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", (error) => reject(new CannotRun(`Cannot start ${name} (${command}): ${error.message}`)));
  });
  cleanups.push(async () => {
    if (child.exitCode === null && child.signalCode === null && child.pid !== undefined) {
      child.kill("SIGTERM");
      const stopped = await Promise.race([exited.then(() => true), sleep(3000).then(() => false)]);
      if (!stopped) {
        child.kill("SIGKILL");
        await exited;
      }
    }
  });
  return { child, started, exited, output: () => output };
}

function httpGet(url) {
  return new Promise((resolve, reject) => {
    const request = http.get(url, (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        body += chunk;
      });
      response.on("end", () => resolve({ status: response.statusCode, body }));
    });
    request.on("error", reject);
    request.setTimeout(2000, () => request.destroy(new Error("timed out")));
  });
}

async function waitFor(what, attempt, { timeout = WAIT_MS, fail = CheckFailed } = {}) {
  const deadline = Date.now() + timeout;
  let last;
  while (Date.now() < deadline) {
    try {
      const value = await attempt();
      if (value) return value;
    } catch (error) {
      last = error;
    }
    await sleep(100);
  }
  throw new fail(`Timed out waiting for ${what}${last ? ` (${last.message})` : ""}.`);
}

async function startApi(apiDir) {
  const dataDir = makeTempDir("data");
  const api = startProcess("todo-api", "python3", ["-m", "todo_api"], {
    cwd: apiDir,
    env: { ...process.env, TODO_DATA_FILE: path.join(dataDir, "items.json"), PYTHONDONTWRITEBYTECODE: "1" },
  });
  await api.started;
  await waitFor("todo-api to answer", async () => {
    if (api.child.exitCode !== null) throw new Error(`todo-api exited: ${api.output()}`);
    return (await httpGet(`http://127.0.0.1:${API_PORT}/items`)).status === 200;
  });
}

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
};

async function startPageServer() {
  const server = http.createServer((request, response) => {
    let file;
    try {
      const urlPath = decodeURIComponent(new URL(request.url, PAGE_URL).pathname);
      file = path.join(WEB_DIR, urlPath.endsWith("/") ? `${urlPath}index.html` : urlPath);
    } catch {
      file = null;
    }
    if (!file || !file.startsWith(WEB_DIR + path.sep) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) {
      response.writeHead(404, { "Content-Type": "text/plain" });
      response.end("Not found");
      return;
    }
    response.writeHead(200, {
      "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream",
      "Cache-Control": "no-store",
    });
    fs.createReadStream(file).pipe(response);
  });
  await new Promise((resolve, reject) => {
    server.once("error", (error) => reject(new CannotRun(`Cannot serve the page on ${WEB_PORT}: ${error.code}`)));
    server.listen(WEB_PORT, "127.0.0.1", resolve);
  });
  cleanups.push(() => new Promise((resolve) => {
    server.closeAllConnections();
    server.close(() => resolve());
  }));
  await waitFor("the page server to answer", async () => (await httpGet(PAGE_URL)).status === 200);
}

// ---- Driving the browser over the DevTools protocol ----

async function startBrowser(browserPath) {
  const profile = makeTempDir("browser");
  const browser = startProcess("the browser", browserPath, [
    "--headless",
    "--remote-debugging-port=0",
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--no-default-browser-check",
    "about:blank",
  ], {});
  await browser.started;
  const portFile = path.join(profile, "DevToolsActivePort");
  const port = await waitFor("the browser's DevTools port", async () => {
    if (browser.child.exitCode !== null) throw new Error(`the browser exited: ${browser.output()}`);
    const lines = fs.readFileSync(portFile, "utf8").split("\n");
    return Number(lines[0]) || null;
  }, { fail: CannotRun });
  const target = await waitFor("the browser's page", async () => {
    const targets = JSON.parse((await httpGet(`http://127.0.0.1:${port}/json/list`)).body);
    return targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl);
  }, { fail: CannotRun });
  return connect(target.webSocketDebuggerUrl);
}

async function connect(wsUrl) {
  const socket = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener("error", () => reject(new CannotRun("Cannot connect to the browser.")), { once: true });
  });
  cleanups.push(() => socket.close());
  let nextId = 1;
  let closed = null;
  const pending = new Map();
  const listeners = new Map(); // DevTools events, by method, such as the browser's yes/no box opening
  // A lost browser fails every call still waiting, so the check ends instead of hanging.
  const failAll = (reason) => {
    closed ??= reason;
    for (const waiting of pending.values()) waiting.reject(new CheckFailed(reason));
    pending.clear();
  };
  socket.addEventListener("close", () => failAll("The connection to the browser closed."));
  socket.addEventListener("error", () => failAll("The connection to the browser failed."));
  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.method) {
      for (const listener of listeners.get(message.method) ?? []) listener(message.params);
      return;
    }
    const waiting = pending.get(message.id);
    if (!waiting) return;
    pending.delete(message.id);
    if (message.error) waiting.reject(new Error(message.error.message));
    else waiting.resolve(message.result);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    if (closed) {
      reject(new CheckFailed(closed));
      return;
    }
    const id = nextId++;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new CheckFailed(`The browser did not answer ${method} within ${WAIT_MS} ms.`));
    }, WAIT_MS);
    const settle = (fn) => (value) => {
      clearTimeout(timer);
      fn(value);
    };
    pending.set(id, { resolve: settle(resolve), reject: settle(reject) });
    socket.send(JSON.stringify({ id, method, params }));
  });
  // Runs an expression in the page and returns its value; a thrown error or rejection fails the step.
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const on = (method, listener) => {
    listeners.set(method, [...(listeners.get(method) ?? []), listener]);
  };
  return { send, evaluate, on };
}

// Clicks "Clear done", waits for the browser's own yes/no box and answers yes. Resolves to the box's question.
// The click's evaluate stays open while the box is up, so it is awaited only after the answer.
async function clearDoneSayingYes(page) {
  let question = null;
  page.on("Page.javascriptDialogOpening", (params) => {
    question ??= params.type === "confirm" ? params.message : `a ${params.type} box: ${params.message}`;
  });
  await page.send("Page.enable");
  const clicked = page.evaluate('document.getElementById("clear-done").click()');
  await waitFor("the browser's yes/no box to open", () => question !== null);
  await page.send("Page.handleJavaScriptDialog", { accept: true });
  await clicked;
  return question;
}

// ---- The journey ----

// Helpers defined in the page, so each step reads as one line. Titles are compared as text.
const PAGE_HELPERS = `
  window.smoke = {
    empty: () => document.querySelector("#list li.empty")?.textContent ?? "",
    rows: () => [...document.querySelectorAll("#list li:not(.loading):not(.empty)")].map((li) => ({
      title: li.querySelector(".title")?.textContent,
      done: li.classList.contains("done"),
      checked: li.querySelector("input[type=checkbox]")?.checked,
      hasDelete: li.querySelector("button.delete")?.textContent === "Delete",
    })),
    visible: () => [...document.querySelectorAll("#list li:not(.loading):not(.empty)")]
      .filter((li) => !li.hidden).map((li) => li.querySelector(".title")?.textContent),
    row: (title) => [...document.querySelectorAll("#list li")].find(
      (li) => li.querySelector(".title")?.textContent === title),
    ready: () => document.getElementById("add") && !document.getElementById("add").disabled,
    left: () => document.getElementById("left").hidden ? "" : document.getElementById("left").textContent,
    done: () => document.getElementById("done").hidden ? "" : document.getElementById("done").textContent,
    message: () => document.getElementById("message").hidden ? "" : document.getElementById("message").textContent,
    add: (title) => {
      document.getElementById("title").value = title;
      document.getElementById("add-form").requestSubmit();
    },
  };
  true;
`;

async function openPage(page) {
  // Marks the document being left, so a step never reads the old page after the reload.
  await page.evaluate("window.smokeOld = true");
  await page.send("Page.navigate", { url: PAGE_URL });
  await waitFor("the page to load the list", async () => {
    const ready = await page.evaluate(
      "!window.smokeOld && document.readyState === 'complete' && !!document.getElementById('add')");
    if (!ready) return false;
    await page.evaluate(PAGE_HELPERS);
    return page.evaluate("smoke.ready()");
  });
}

async function step(page, what, action, until) {
  await page.evaluate(action);
  await waitFor(what, () => page.evaluate(until));
}

function check(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new CheckFailed(`${name}: expected ${e}, got ${a}.`);
  console.log(`ok - ${name}`);
}

async function journey(page) {
  await openPage(page);
  check("the list starts empty", await page.evaluate("smoke.rows()"), []);
  check("the empty list says so", await page.evaluate("smoke.empty()"), "Nothing to do yet.");

  await step(page, '"Buy milk" to be added', 'smoke.add("Buy milk")', '!!smoke.row("Buy milk")');
  await step(page, '"Call the bank" to be added', 'smoke.add("Call the bank")', '!!smoke.row("Call the bank")');
  check("the empty text goes after an add", await page.evaluate("smoke.empty()"), "");
  check("the count after two adds", await page.evaluate("smoke.left()"), "2 left");
  await step(page, '"Call the bank" to be ticked',
    'smoke.row("Call the bank").querySelector("input[type=checkbox]").click()',
    'smoke.row("Call the bank").classList.contains("done")');
  await step(page, '"Buy milk" to be deleted',
    'smoke.row("Buy milk").querySelector("button.delete").click()',
    '!smoke.row("Buy milk")');
  check("no message after the delete", await page.evaluate("smoke.message()"), "");

  await openPage(page); // the reload
  const rows = await page.evaluate("smoke.rows()");
  // After the reload: the checks a person would make.
  const checks = [
    ["the count after the reload", await page.evaluate("smoke.left()"), "0 left"],
    ["the rows after the reload", rows.map((r) => r.title), ["Call the bank"]],
    ['"Call the bank" is done', rows[0]?.done, true],
    ['"Call the bank" has its box ticked', rows[0]?.checked, true],
    ['"Call the bank" has a Delete button', rows[0]?.hasDelete, true],
    ["no message after the reload", await page.evaluate("smoke.message()"), ""],
  ];
  for (const [name, actual, expected] of checks) check(name, actual, expected);

  // Clear done (story 1.1, E01-REQ-13, -17, -23): two done items, one left.
  await step(page, '"Book dentist" to be added', 'smoke.add("Book dentist")', '!!smoke.row("Book dentist")');
  await step(page, '"Pay rent" to be added', 'smoke.add("Pay rent")', '!!smoke.row("Pay rent")');
  await step(page, '"Pay rent" to be ticked',
    'smoke.row("Pay rent").querySelector("input[type=checkbox]").click()',
    'smoke.row("Pay rent").classList.contains("done")');
  check("Clear done is there, and on", await page.evaluate(
    'document.getElementById("clear-done")?.textContent.trim() === "Clear done" && !document.getElementById("clear-done").disabled'),
    true);
  check("the browser's own box asks", await clearDoneSayingYes(page), "Delete 2 done items?");
  await waitFor("the done items to go", async () =>
    JSON.stringify((await page.evaluate("smoke.rows()")).map((r) => r.title)) === JSON.stringify(["Book dentist"]));
  check("no message after the clear", await page.evaluate("smoke.message()"), "");

  await openPage(page); // the reload
  const cleared = await page.evaluate("smoke.rows()");
  const afterClear = [
    ["the rows after the clear and a reload", cleared.map((r) => [r.title, r.done]), [["Book dentist", false]]],
    ["the count after the clear and a reload", await page.evaluate("smoke.left()"), "1 left"],
    ["no message after the clear and a reload", await page.evaluate("smoke.message()"), ""],
  ];
  for (const [name, actual, expected] of afterClear) check(name, actual, expected);

  // See only what is left (story 1.2, E01-REQ-04, -07): one done item, one left.
  await step(page, '"Water plants" to be added', 'smoke.add("Water plants")', '!!smoke.row("Water plants")');
  await step(page, '"Book dentist" to be ticked',
    'smoke.row("Book dentist").querySelector("input[type=checkbox]").click()',
    'smoke.row("Book dentist").classList.contains("done")');
  await step(page, "Left to be chosen", 'document.getElementById("show-left").click()',
    'smoke.row("Book dentist").hidden === true');
  check("Left shows only what is left", await page.evaluate("smoke.visible()"), ["Water plants"]);
  check("the count is unchanged under Left", await page.evaluate("smoke.left()"), "1 left");
  await step(page, "All to be chosen", 'document.getElementById("show-all").click()',
    'smoke.row("Book dentist").hidden === false');
  check("All shows every item again", await page.evaluate("smoke.visible()"), ["Book dentist", "Water plants"]);

  // See how many are done (story 1.2, E01-REQ-06, -08): the service's number, beside "N left".
  await waitFor('"1 done" to show', async () => (await page.evaluate("smoke.done()")) === "1 done");
  check("the done count after the load", await page.evaluate("smoke.done()"), "1 done");
  await step(page, '"Water plants" to be ticked',
    'smoke.row("Water plants").querySelector("input[type=checkbox]").click()',
    'smoke.row("Water plants").classList.contains("done") && smoke.done() === "2 done"');
  check("nothing left after the tick", await page.evaluate("smoke.left()"), "0 left");
  check("the done count after the tick", await page.evaluate("smoke.done()"), "2 done");
  await step(page, '"Water plants" to be unticked',
    'smoke.row("Water plants").querySelector("input[type=checkbox]").click()',
    '!smoke.row("Water plants").classList.contains("done") && smoke.done() === "1 done"');
  check("one left after the untick", await page.evaluate("smoke.left()"), "1 left");
  check("the done count after the untick", await page.evaluate("smoke.done()"), "1 done");

  // Download (story 2.2, E02-REQ-11, -14): with Left chosen, todo.txt still holds the whole list.
  const downloadDir = makeTempDir("download");
  await page.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloadDir });
  await step(page, "Left to be chosen", 'document.getElementById("show-left").click()',
    'smoke.row("Book dentist").hidden === true');
  check("Download is there, and on", await page.evaluate(
    'document.getElementById("download")?.textContent.trim() === "Download" && !document.getElementById("download").disabled'),
    true);
  await page.evaluate('document.getElementById("download").click()');
  const saved = path.join(downloadDir, "todo.txt");
  await waitFor("todo.txt to be saved", () => fs.existsSync(saved) && fs.readFileSync(saved, "utf8"));
  check("todo.txt holds the whole list", fs.readFileSync(saved, "utf8"), "[x] Book dentist\n[ ] Water plants\n");
  check("no message after the download", await page.evaluate("smoke.message()"), "");
}

// ---- Main ----

async function cleanUp() {
  while (cleanups.length > 0) {
    try {
      await cleanups.pop()();
    } catch {
      // keep cleaning up the rest
    }
  }
}

async function main() {
  let code = 0;
  try {
    const browserPath = findBrowser();
    const apiDir = findApi();
    await checkPortFree(API_PORT);
    await checkPortFree(WEB_PORT);
    await startApi(apiDir);
    await startPageServer();
    const page = await startBrowser(browserPath);
    await journey(page);
    console.log("PASS: the product check passed.");
  } catch (error) {
    if (error instanceof CannotRun) {
      console.error(`CANNOT RUN: ${error.message}`);
      code = EXIT_CANNOT_RUN;
    } else {
      console.error(`FAIL: ${error instanceof CheckFailed ? error.message : error.stack ?? error}`);
      code = EXIT_FAILED;
    }
  } finally {
    await cleanUp();
  }
  process.exit(code);
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, async () => {
    await cleanUp();
    process.exit(EXIT_FAILED);
  });
}

main();
