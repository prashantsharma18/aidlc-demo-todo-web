# todo-web

The to-do page: one HTML page with plain JavaScript, no build step and no frameworks. It calls todo-api.

## Open the page

1. Start todo-api first (`python3 -m todo_api` in the todo-api folder). It listens on `http://127.0.0.1:8000`.
2. In this folder, start the page's own server:

   ```sh
   python3 -m http.server 8001 --bind 127.0.0.1
   ```

3. Open `http://localhost:8001`.

The page opens even when todo-api is not running; it then says it can't reach the service. Start the service
and reload the page.

## Add an item

Type a title in the box at the top and press Add or Enter. The new item appears at the end of the list and the
page scrolls to it. The box and button work once the list has loaded, and are disabled while an add is being
saved. If the title is blank, or the add fails, the page says so on its message line, and the list and the
typed title stay as they were.

## Tick and untick

Click an item's box or its title to mark it done, and again to mark it to do. The row changes only after the
service has saved, and keeps its place in the list. While a change is being saved, that item's box and Delete
button are disabled. If the change fails, the page says so on its message line and the row stays as it was.

## Delete an item

Each item has a Delete button at the end of its row. Click it and the item is deleted at once, with no
question; it is still gone after a reload. The row goes only once the service has answered. While the delete is
being saved, that row's Delete button and box are disabled. If the service can't be reached or reports an
error, the page says which on its message line, and the row stays as it was. If the item was already deleted
(for example in another tab), its row just goes, with no message.

## Clear done

Under the add form, "Clear done" deletes every done item at once. Click it and the browser's own box asks
"Delete N done items?", N counting every done item in the list. Answer no and nothing changes and nothing is
sent. Answer yes and the page sends one call (`POST /items/clear-done`, with no ids: the service deletes what is
done in its own list at that moment), then shows exactly the items the service kept. The button is disabled
while the list is loading, if it failed to load, while no item is done, and while a clear is being saved. If the
service can't be reached or reports an error, the page says which on its message line, and the list stays as it
was.

## All or Left

In the same line as "Clear done", the page offers "All" and "Left". It opens on "All", which shows every item.
"Left" shows only the items that are not done: an item goes from view once its tick is saved, and an added item
appears. With "Left" chosen and nothing left, the page says "Nothing left to do." where the rows would be. The
choice only changes what is shown: "N left" and "Clear done" still count the whole list. A failed tick or add
leaves the shown list as it was. Both buttons are disabled while the list is loading and if it failed to load.
The choice is not remembered: the page opens on "All" each time.

## How many are left

Under the add form the page says how many items are still to do, as "N left" (for example "2 left", "1 left",
"0 left"); an item is still to do when it is not ticked. The page counts its own rows, so the count is right
after the list loads, after an add, after a saved tick or untick, and after a delete. If a change fails, the
count stays as it was. While the list is loading, and if it failed to load, no count is shown.

## An empty list

When the list has loaded and holds no items, the page says "Nothing to do yet." where the rows would be. The text
goes when an item is added and comes back when the last item is deleted. A list whose items are all ticked is not
empty. While the list is loading, and if it failed to load, the text is not shown.

## Tests

```sh
make test
```

The tests run in Node with a fake `fetch` and a fake page, so todo-api does not need to be running.

## Product check

```sh
SMOKE_BROWSER=/path/to/chrome-headless-shell node smoke/smoke.mjs
```

It starts todo-api (from `$AIDLC_REPO_TODO_API`, else `../todo-api` beside this folder) with a temporary data
file on port 8000, serves this page on port 8001, and drives it in the headless browser at `$SMOKE_BROWSER`
over the DevTools protocol: it adds "Buy milk" and "Call the bank" (the page says "2 left"), ticks "Call the
bank", deletes "Buy milk", reloads, and checks that only "Call the bank" is left, ticked, and the page says
"0 left". It then clears done items, and chooses "Left" to check that only what is left shows while the count is unchanged.
It needs Node 26 and `python3`, and no packages.
It exits 0 when the journey passes, 1 when a check fails, and 75 when it cannot run here (no browser, no todo-api
checkout, or port 8000 or 8001 already in use). It stops everything it started and removes its temporary
folders. `make test` does not run it.

The pipeline (`.github/workflows/ci.yml`) runs it as the `product-check` job on every pull request and every push to
main, with todo-api (`aidlc-demo-todo-api`, same owner) at the branch of the same name, or at its main branch when
there is none. Any exit but 0, 75 included, fails the job.
