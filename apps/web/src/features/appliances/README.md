# appliances — уреди на домакинството

## Overview
Само слой за данни на уредите (вж. „Уред“ в глосара): списък и мутации за включване, редакция, добавяне и махане. Ползва се от `features/settings` (секция „Уреди“), от формата за рецепта и панела на уреда (`useAppliancePanel`, и в Готвене) в `features/recipes`, и от `features/suggestions/SuggestForm.tsx`.

## Interface
- `queries.ts:applianceKeys` — ключ на кеша `['appliances']`
- `queries.ts:useAppliances` — списъкът уреди
- `queries.ts:useSwitchAppliance`, `queries.ts:useUpdateAppliance`, `queries.ts:useAddAppliance`, `queries.ts:useRemoveAppliance` — включване, редакция, добавяне (и „Върни“), махане

## Invariants
- `queries.ts:optimisticList` — превключването и махането са оптимистични: спират се заявките, пази се предишният списък и се връща при грешка; `onSettled` винаги инвалидира `applianceKeys.all`
- `queries.ts:useAddAppliance`, `useUpdateAppliance` — не са оптимистични (името може да е заето, 409 `appliance_exists`); инвалидират след завършване
- `queries.ts:useUpdateAppliance`, `useAddAppliance`, `useRemoveAppliance` — инвалидират и `recipeKeys.all`: уредът се сменя и в рецептите

## Side Effects
- `queries.ts:useAppliances` — GET `/api/appliances`
- `queries.ts:useSwitchAppliance` — PUT `/api/appliances/:id` с `{ enabled }`
- `queries.ts:useUpdateAppliance` — PUT `/api/appliances/:id` само с промененото от `{ name, description, manual }`
- `queries.ts:useAddAppliance` — POST `/api/appliances` с `{ name, description?, manual?, enabled?, recipeIds? }`
- `queries.ts:useRemoveAppliance` — DELETE `/api/appliances/:id`; отговорът носи `recipeIds`, рецептите, останали без уред

## Verification
- Run: `pnpm --filter web test` (директорията няма собствени `*.spec.*`)
- Типове: `pnpm --filter web typecheck`
