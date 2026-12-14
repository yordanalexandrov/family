# mcp

## Overview

MCP сървърът на външния чат (GLOSSARY: Външен чат, ADR-0017, ADR-0018). Route-ът е `src/routes/mcp.ts`, входът е в `src/plugins/cloudflare-access.ts`. Тук са общият път на всяко извикване и инструментите, по един модул на тема, които викат същите `src/services` като REST route-овете.

## Interface

- `server.ts:createMcpServer` – сървърът върху списък от групи, за една връзка.
- `tool.ts:defineTool, Tool, ToolGroup, ToolContext, READ_ONLY, WRITES` – как се описва инструмент. `context.db` е базата, `context.about({ recipeId | applianceId })` слага записа в лога.
- `tool-groups.ts:TOOL_GROUPS` – всички групи, в реда на инструкциите.
- `instructions.ts:buildInstructions` – общите инструкции и по един раздел на група.
- `tools/recipes.ts` – `search_recipes`, `get_recipe`, `archive_recipe`, `unarchive_recipe`, `create_recipe` от `tools/create-recipe.ts` и `update_recipe` от `tools/update-recipe.ts`.
- `chat-recipe.ts:chatRecipe, writtenRecipe` – рецептата, както я чете чатът и както я връща като вход (продукти и компоненти по име, `null` за липсващото), и отговорът след запис.
- `known-id.ts:withKnownId, knownRecipe, recipeIdField` – отказът за непознато id, който казва откъде се взима.
- `recipe-input.ts:recipeFields, newIngredientsField` – полетата на рецептата, както ги пише чатът, без стойности по подразбиране; имената стават id в `services/named-recipes.ts`.
- `legend.ts:legend, BASE_UNIT_LEGEND, AISLE_LEGEND` – ключовете на фиксиран списък с етикетите им, за описание на поле.
- `tools/appliances.ts` – `list_appliances` (упътването е само `hasManual`), `get_appliance`, `add_appliance`, `update_appliance`, `delete_appliance`. `tools/ingredients.ts` – `list_ingredients`.

## Invariants

- `server.ts:callTool` – невалиден вход и `ServiceRefusal` са отговор `isError` с текст на български, не грешка на протокола. `details` на отказа са JSON на следващия ред.
- `server.ts:callTool` – неочаквана грешка не издава нищо на чата и се логва без съобщението си, защото то носи стойностите на заявката към базата.
- `server.ts:callTool` – един ред `mcp tool` на извикване: `tool`, `outcome` (`ok`, `refused`, `failed`) и id на записа. Никога имейл, token или съдържание.
- `tool.ts:Tool` – `input` е `z.strictObject`, за да се откаже сгрешено поле, вместо да се пренебрегне; и вложените обекти. Изключение е `linkedRecipes`: взима се само `id`, за да мине връзката, както я дава `get_recipe`.
- `chat-recipe.ts:chatRecipe` – имената на компонентите са различни в рамките на рецептата (формата допуска повторени): вторият „Крем“ излиза като „Крем (2)“, за да сочат редовете по име.
- `tools/update-recipe.ts` – неподадено поле остава, `null` го маха, списък се заменя целият; `ingredients` и `components` само заедно; снимка на стъпка се маха само с `removePhotoIds`. Правилата са в `services/named-recipes.ts:updateNamedRecipe`.
- `tools/update-recipe.ts`, `tools/appliances.ts` – `destructiveHint: true` имат `update_recipe` (старата версия остава само в отговора, `previous`) и `delete_appliance`.
- `instructions.ts:buildInstructions` – общо под 2048 знака, защото клиентите може да режат останалото. Правило, нужно точно при запис, е и в описанието на инструмента.

## Side Effects

- Пише в базата само през `src/services`. Логва през `request.log`.

## Verification

- Run: `pnpm --filter api test src/mcp src/routes/mcp.spec.ts` (нужна е тестовата база: `docker compose -p family-test --profile test up -d postgres-test`)
