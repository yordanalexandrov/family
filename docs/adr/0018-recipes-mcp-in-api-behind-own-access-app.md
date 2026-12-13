---
status: accepted
date: 2026-12-12
---

# MCP сървърът е в api, зад свое Access приложение с Managed OAuth

Външният чат се свързва от облака на Anthropic или OpenAI, без браузър и без бисквитката на Cloudflare Access, и иска OAuth. MCP сървърът е път `/mcp` в `apps/api`, който вика същите services като REST route-овете, на отделен адрес `mcp.yo-po.eu` със **свое** Access приложение: същите позволени имейли, включен Managed OAuth. Cloudflare прави регистрацията на клиента, входа и подновяването, а api проверява `Cf-Access-Jwt-Assertion` както досега.

Приложението е отделно, за разлика от Рецептурника (който е в приложението на family), защото token-ът стои при трета страна. `/mcp` приема само неговия AUD, а `/api/*` само AUD-а на family, така че token от чат не отваря останалата част от API-то. Без зададен AUD за MCP пътят `/mcp` не съществува.

Пробата на 2026-12-13 (#380, клон `prototype/mcp-access`) мина: Claude Code, Claude web и ChatGPT web (план Plus) влизат през Managed OAuth, четат и пишат. Подновяването на входа след изтекъл token е прието, но не е проверено. OpenAI документира собствените MCP сървъри само за Business и Enterprise/Edu, затова разчитаме на Claude, а ChatGPT работи без гаранция.

## Considered Options

- Managed OAuth върху приложението на family: без нова конфигурация, но token-ът на чата важи за цялото API и отговорът при липсващ вход се сменя и за PWA-то.
- Собствен OAuth сървър в api: пълен контрол, но login, съгласие и token-и са чувствителен код за двама души.
- Постоянен ключ в header: Claude го поддържа, ChatGPT не го предлага, не казва кой е човекът и не изтича.
- Отделен процес или repo, клиент на REST API-то като Рецептурника: втори deploy и още един път за вход към `/api/*`, без полза.
- Cloudflare MCP portal: резервен вариант, ако Managed OAuth върху self-hosted приложение не тръгне.
