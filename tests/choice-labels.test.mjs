// E01-REQ-01 (P1, test plan P1-014): the page offers a choice between "All" and "Left".
// The other tests find the two buttons by id; this one reads their words in index.html, as E01-REQ-08's test does
// for "Clear done". The page's code never sets these words, so index.html is where a person reads them.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const INDEX_HTML = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");

// Every <button> in index.html with the given id, as [attributes, words].
function buttonsWithId(id) {
  return [...INDEX_HTML.matchAll(/<button\b([^>]*)>([^<]*)<\/button>/g)]
    .filter(([, attributes]) => new RegExp(`\\bid="${id}"`).test(attributes))
    .map(([, attributes, words]) => [attributes, words.trim()]);
}

test("E01-REQ-01: [P1] the choice's first button reads All", () => {
  const buttons = buttonsWithId("show-all");
  assert.equal(buttons.length, 1, "index.html has one show-all button");
  assert.equal(buttons[0][1], "All");
  assert.match(buttons[0][0], /\btype="button"/);
});

test("E01-REQ-01: [P1] the choice's second button reads Left", () => {
  const buttons = buttonsWithId("show-left");
  assert.equal(buttons.length, 1, "index.html has one show-left button");
  assert.equal(buttons[0][1], "Left");
  assert.match(buttons[0][0], /\btype="button"/);
});
