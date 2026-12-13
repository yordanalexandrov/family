# Recipe import

„Внеси рецепта“ turns a pasted text, a link or a photo into a recipe draft through OpenClaw. The phone's share sheet opens the same screen with the shared text or photo. In a run OpenClaw is off, so the forms and the unavailable state are verified as they are, and the review of a result from a row inserted with SQL.

## Sub-features

- `import-text` tab „Текст“: textbox „Текст на рецептата“ (+ optional „Линк към източника (по желание)“), button „Внеси“.
- `import-link` tab „Линк“: textbox „Линк към рецептата“, button „Внеси“.
- `import-photo` tab „Снимка“: „Снимай“ / „Избери от галерията“.
- `import-share` PWA share target: `/recipes/import?title=…&text=…&url=…` submits by itself on the „Текст“ tab.
- `import-recent` region „Последни внасяния“.
- `import-review` a finished import at `/recipes/import/<requestId>`: the recipe form, then region „Отделени рецепти“ with one `article` per separated part (sauce, marinade, side) and radios „Нова рецепта“, „Ползвай моята…“, „Остави в рецептата“; „Одобри“ saves the main recipe, the new parts and the links.
- `import-unavailable` every submit shows alert „AI не е на разположение в момента“ in a run (`503` on `POST /api/recipe-imports`).

## How to get to it (user POV)

- Recipes list → link „Внеси“ → `/recipes/import`.
- Share a text, link or photo to the installed app.

## Driving it with drive.mjs

Preconditions:

- `setup-phone.mjs` ran.

- **Open.** `go('/recipes')`; `tap` link „Внеси“ → heading „Внеси рецепта“, tab „Текст“ `selected`, region „Последни внасяния“.
- **Text.** Fill textbox „Текст на рецептата“; `tap` „Внеси“ → alert „AI не е на разположение в момента“.
- **Link.** `tap` tab „Линк“; fill textbox „Линк към рецептата“ `https://example.com/r`; `tap` „Внеси“ → the same alert.
- **Photo.** `tap` tab „Снимка“ → the two pickers; choosing a file is not covered.
- **Share.** `go('/recipes/import?title=X&text=Y')` → tab „Текст“ selected and the alert, without a tap.
- **Review.** `psql` a `recipe_import_request` (`status` `done`, `source` `text`, `requested_by` Дани) and a `recipe_suggestion` (`import_request_id`, `position` 0, `payload` an `ImportPayload` with `parts`, each with its own uuid `id`); `go('/recipes/import/<requestId>')`.
  - „Остави в рецептата“ on a part → its steps come first in list „Стъпки“, its products join „Продукти“ (same servings) or a component list named after it (other servings); another radio takes out only them, even edited. After an accepted „Поправи с AI“ the radios of a merged part are gone.
  - „Редактирай „<част>““ → dialog „Отделена рецепта“ with the part's form.
  - „Одобри“ → `/recipes/<id>`; check `recipe`, `recipe_component`, `recipe_link` and `recipe_suggestion.status`. A merged part makes no `recipe` and no `recipe_link`.
- What the agent itself gives for a source needs a real OpenClaw: not verifiable in a run.

## Gotchas

- On „Снимка“ the button „Внеси“ stays disabled until a photo is chosen.
- A part with a product that is not in the registry stops „Одобри“ until the product is linked; a new product linked once is linked in every form of the review.
- A radio is visually hidden: click its text inside the part's `article`.
- Every submit adds a `503` on `POST /api/recipe-imports` to `network.log`; that is the expected unavailable state.
