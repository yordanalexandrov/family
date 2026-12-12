# recipes-at-hand — рецепти под ръка

## Overview
Рецепти под ръка (GLOSSARY): рецептите на днешните и утрешните ястия от менюто и на допълненията към тях, и снимките на стъпките им, запазени на устройството, за да се отварят без мрежа в изгледа на рецептата и в Готвене. Рецептите са в localStorage, снимките в Cache API, откъдето ги дава service worker-ът (`../../sw.ts`).

## Interface
- `use-recipes-at-hand.ts:useRecipesAtHand` — държи запазеното според менюто; монтира се веднъж, в `App`
- `use-recipes-at-hand.ts:keepRecipePhotos` — изравнява снимките със запазените рецепти
- `use-recipe-at-hand.ts:useRecipeAtHand` — рецептата за екран (`OfflineCachedData<Recipe>`): от api-то, а без връзка запазената (`offline`)
- `kept-recipes.ts:keepRecipe`, `dropRecipesExcept`, `keptPhotoIds`, `recipeAtHand` — хранилището на рецептите
- `photos.ts:keepPhotos`, `stepPhotoResponse`, `RECIPE_PHOTOS_CACHE` — хранилището на снимките и отговорът на service worker-а

## Invariants
- `use-recipes-at-hand.ts:useRecipesAtHand` (с `recipeIdsOf` от shared, общо със списъка за пазаруване) — ястията за днес и утре и `extras` им, и готовите; всяка рецепта веднъж, колкото и ястия да я искат; връзките на рецептите не се обхождат (ADR-0019)
- `use-recipes-at-hand.ts:useRecipesAtHand` — обновява при всяко ново четене на плана (`dataUpdatedAt`) и при нов ден; не прави нищо на TV, без режим и без мрежа; новото обновяване прекъсва предишното
- `use-recipes-at-hand.ts:keepRecipesAtHand` — ненужните рецепти се махат само когато всички нужни са дошли
- `kept-recipes.ts:keepRecipe` — по-старо взета рецепта не замества по-новата
- `kept-recipes.ts:recipeAtHand.write` — записва само рецепта, която вече е под ръка
- `photos.ts` — не внася нищо от приложението, защото влиза в service worker-а
- `photos.ts:keepPhotos` — запазена снимка не се тегли пак; при неуспех спира, останалите идват при следващото обновяване
- `photos.ts:stepPhotoResponse` — запазеният адрес без мрежа; друга ширина от мрежата, а при грешка или 5xx — запазената в пълен размер

## Side Effects
- `kept-recipes.ts` — localStorage `family.recipesAtHand.<id>` през `offlineCache`
- `photos.ts` — Cache API `family-recipes-at-hand`
- `use-recipes-at-hand.ts` — GET `/api/menu/plans?weekStart=`, GET `/api/recipes/:id`, GET `/api/step-photos/:id[?w=240]`

## Verification
- Run: `pnpm --filter web test src/features/recipes-at-hand`
- В браузър: `.claude/skills/verify-family/features/recipes.md` → `recipe-at-hand`
