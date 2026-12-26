import { test } from "node:test";
import assert from "node:assert/strict";
import { VERSION } from "../app.mjs";

test("the page's code loads", () => {
  assert.equal(VERSION, "0.1.0");
});
