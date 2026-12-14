# suggestions — предложения за рецепти

## Overview
„Поискай предложения“: форма за заявка (слотове, време, тагове, подсказка, по избор ястие от менюто, чийто разговор чете агентът), изчакване и резултат с карти и преглед на едно предложение с редакция, одобрение или отхвърляне през `RecipeForm`. Прегледът (`ReviewSuggestion`, `Decided`, `DecisionToast`) е общ с `features/recipe-import`.

## Interface
- `SuggestScreen.tsx:SuggestScreen`, `SuggestScreen.tsx:parseSuggestSearch`, `SuggestSearch` — `/recipes/suggest`
- `SuggestionRequestView.tsx:SuggestionRequestView` — `/recipes/suggest/$requestId`
- `SuggestionReview.tsx:SuggestionReview`, `ReviewSuggestion`, `Decided` — `/recipes/suggest/$requestId/$suggestionId` и общият преглед
- `SuggestForm.tsx:SuggestForm`, `SuggestionCard.tsx:SuggestionCard`, `RecentRequests.tsx:RecentRequests`, `DecisionToast.tsx:DecisionToast` — форма, карта, последни заявки, toast след решение
- `ImportParts.tsx:ImportParts` — отделените части на внасяне (сос, марината, гарнитура) под формата на основната: всяка с избор „Нова рецепта“ (редакция с `RecipeForm` в лист), „Ползвай моята…“ (`LinkedRecipePicker`) или „Остави в рецептата“; без части не показва нищо; `showPart` показва частта, която спря „Одобри“
- `MealContext.tsx:MealContext` — „Агентът ще вземе предвид“: ястието и разговорът му, които отиват към `recipe.suggest`
- `merge-part.ts:mergePart`, `unmergePart` — чистите функции на „Остави в рецептата“ и връщането му върху `RecipeFormValues`
- `part-review.ts:PartState`, `PartReview`, `PartChoice`, `PartEdit`, `initialParts`, `partReviews`, `choosePart`, `editPart`, `partsAfterRevision`, `checkPart`, `partBlocker`, `linkLimitText`, `partDecisions`, `sameTitleRecipe`, `partTitle` — състоянието на частите в прегледа, какво им липсва и решенията за „Одобри“; `DuplicateWarning.tsx:DuplicateWarning` — рецепта със същото заглавие, и за основната
- `queries.ts:suggestionKeys`, `paramsOf`, `useRecentRequests`, `useRequestSuggestions`, `useSuggestionRequest`, `useApproveSuggestion`, `useRejectSuggestion`, `useRestoreSuggestion` — слой за данни
- `request-search.ts:parseRequestSearch`, `searchId`, `RequestSearch`; `messages.ts:requestLabel`, `mealDayLabel`, `slotLabel`, `searchedLabel`, `REQUEST_STATUS_LABELS`; `suggestion-form-values.ts:suggestionToFormValues`, `importToFormValues`, `partToFormValues` — search, надписи, стойности на формата

## Invariants
- `queries.ts:useSuggestionRequest` — проверява на `POLL_INTERVAL_MS` само докато е `pending`
- `queries.ts:requestKeyOf` — след решение се инвалидира `importKeys.all` при произход `import`, иначе заявката
- `SuggestForm.tsx:submit` — без слот не се праща; празните полета не се включват
- `SuggestScreen.tsx:parseSuggestSearch` — ястие (`mealId`) има само с деня си (`mealDate`); формата праща `mealId`, докато редът „За ястието от …“ не е махнат с „Махни“
- `SuggestionReview.tsx:SuggestionReview` — преглед само при статус `proposed`, иначе `Decided`
- `SuggestionReview.tsx:ReviewSuggestion` — „Одобри“ е изключен само докато тече търсенето на продуктите (`useResolvedIngredients`) и уредите (`useSuggestedAppliance`: уредът с това име, и изключен, иначе „Без уред“); при несвързан ред `RecipeForm` (`requireResolvedIngredients`) отваря листа му вместо да праща; при рецепта със същото заглавие основното действие е „Отвори“; `revisionId` се праща само при приета поправка; „Без уред“ се праща изрично като `appliance: null`, иначе api-то взима уреда на предложението; видът, добивът и съветите на внасянето идват във формата (`suggestion-form-values.ts:importToFormValues`), защото тя винаги праща и трите
- `SuggestionReview.tsx:ReviewSuggestion` — „✏️ Поправи с AI“ снима формата (`toRevisableRecipe` → `revisionBaseOf`) и отваря `ReviseSheet` с цел `suggestionId`; приетата поправка влиза във формата през `revisionReplacement`
- `SuggestionReview.tsx:ReviewSuggestion` — държи полетата на основната и на частите (`RecipeForm` е `controlled`), затова изборът и редакциите на частите остават при затваряне, при смяна на избора и при приета поправка на основната
- `merge-part.ts:mergePart` — стъпките на частта са преди тези на основната, подготовката след нейната; при еднакви порции продуктите са главни редове, при различни компонент, а без място за компонент се мащабират. Втора фурна става текст (`FormPreparationItem.ovenAsText`). Което не се събира (подготовка над 8, име на компонент над 40 знака), не се слива и картата казва защо
- `merge-part.ts:unmergePart` — намира дошлото от частта по `partId` на редовете, стъпките, подготовката и компонентите (`recipe-form-values.ts:FromPart`); код, който строи ред наново, трябва да го пренесе. Остане ли рецептата без фурна, нередактираната фурна на друга слята част, станала текст, пак е фурна
- `part-review.ts:partsAfterRevision` — приетата поправка идва без `partId`: частите, слети в поправената рецепта, остават слети без връщане, а слятата след пускането ѝ пак е отделна, с избора си отпреди сливането
- `part-review.ts:partReviews` — рецептата със същото име и изборът по подразбиране се смятат от последно прочетеното `partDuplicates` (прегледът може да е отворен от кеша); изборът или редакцията на човека ги спира и тогава рецептата само предупреждава
- `SuggestionReview.tsx:linkProduct` — предложен нов продукт, създаден или свързан където и да е в прегледа, се свързва във всички форми; поправка, която го връща, също го получава
- `SuggestionReview.tsx:ReviewSuggestion` — `parts` се праща само при внасяне с части, по едно решение за всяка; непълна част, нерешено второ заглавие на нова част или повече от `LINKED_RECIPES_MAX` свързани общо спират „Одобри“ и лентата казва защо
- `DecisionToast.tsx:DecisionToast` — след „Отвори“ (`leaving` ref) не чисти search-а
- `SuggestionCard.tsx:DINNER_AHEAD_MINUTES` — вечеря над 6 часа показва „иска подготовка от предния ден“

## Side Effects
- `queries.ts:useRecentRequests` — GET `/api/recipe-suggestions/requests?limit=10`
- `queries.ts:useRequestSuggestions`, `useSuggestionRequest` — POST `/api/recipe-suggestions/requests`, GET `/api/recipe-suggestions/requests/:id`
- `queries.ts:useApproveSuggestion`, `useRejectSuggestion`, `useRestoreSuggestion` — POST `/api/recipe-suggestions/:id/approve`, `.../reject`, `.../restore`
- `SuggestionReview.tsx:useResolvedIngredients` — търсене на продукти през `features/recipes`
- `SuggestionReview.tsx:ReviewSuggestion` — GET `/api/recipes` (`useRecipes({})`) за рецепта със същото заглавие; POST `/api/recipe-suggestions/:id/revisions` през `ReviseSheet`
- `SuggestionRequestView.tsx:RequestDecisionToast` — navigate с replace, който чисти `?rejected`/`?approved`

## Verification
- Run: `pnpm --filter web test src/features/suggestions`
