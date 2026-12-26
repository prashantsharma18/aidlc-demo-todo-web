# Tests

The page's tests use Node's built-in test runner (`node --test`), with no packages and no build step. You need Node 26
(see `.nvmrc`).

## Run them

| What | Command |
|---|---|
| All tests (what the AI-DLC loop and CI run) | `make test` |
| One file | `node --test tests/app.test.mjs` |
| Tests whose name matches | `node --test --test-name-pattern="E01-REQ-05" tests/` |
| All tests, plus a JUnit report in `test-results/junit.xml` | `make test-report` |
| The whole product in a browser (the product check, needs todo-api and a headless Chromium) | `SMOKE_BROWSER=/path/to/chrome-headless-shell node smoke/smoke.mjs` |

Each test has a 10-second limit (`TEST_FLAGS` in the `Makefile`). `test-results/` is not committed.

## Where things go

- `tests/*.test.mjs`: unit and component tests of `app.mjs`, one file per concern. They import the page's functions
  directly and run them against a small fake DOM, so no browser is needed.
- `tests/smoke.test.mjs`: the first example test, which proves the page's code loads.
- `smoke/smoke.mjs`: the product check. It starts todo-api and the page and drives a real browser. It is not part
  of `make test`.

Name each test after the requirement it proves, for example `E01-REQ-05: …`, so a failure says what broke.

## Test data

Make the items each test needs inside that test, with made-up titles, and hand them to the fake `fetch`. Never use
real people's data. No test shares state with another, so tests run in any order.

## When a test fails

1. Run only that file: `node --test tests/<file>.test.mjs`. The output shows the expected and the actual value.
2. Narrow it to one test with `--test-name-pattern="<part of its name>"`.
3. Step through it: `node --inspect-brk --test tests/<file>.test.mjs`, then open `chrome://inspect`.

## The test guard

A Claude Code hook (`.claude/hooks/test_guard.py`) stops an agent from writing a fixed wait, a check that cannot
fail, a focused test (`.only`), or a test file over 1000 lines, and warns about a test switched off without a reason.
Check a file yourself:
`uv run .claude/hooks/test_guard.py scan --repo . tests/<file>`. Rules can be switched off in
`.claude/hooks/test-guard.json` (`disabled_rules`), with the reason in the commit.

`tests/app.test.mjs` is over 1000 lines, so the guard blocks edits to it until it is split into smaller files.
