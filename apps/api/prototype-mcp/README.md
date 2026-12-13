# ПРОТОТИП: MCP зад Access с Managed OAuth

За изхвърляне, не се слива. Билет #380, [ADR-0018](../../../docs/adr/0018-recipes-mcp-in-api-behind-own-access-app.md).

**Въпрос:** свързват ли се истински Claude и ChatGPT и позволява ли планът на ChatGPT собствен сървър със запис?

Рецептите са измислени, няма база. `add_test_note` (единственият инструмент за запис) пише само в паметта: без него въпросът за записа няма отговор.

```bash
pnpm --filter api prototype:mcp:check   # локално, с фалшив Access
apps/api/prototype-mcp/probe.sh         # какво вижда чатът преди входа
```

## Cloudflare

Първо Access, после адресът в тунела, за да не е отворен нито за миг.

1. Zero Trust → Access controls → Applications → нова self-hosted: `mcp.yo-po.eu`, без path, policy със същите имейли като family.
2. В нея, Advanced settings → Managed OAuth: включено.
   - Allowed redirect URIs: `https://claude.ai/api/mcp/auth_callback`, `https://chatgpt.com/connector/oauth/*`, `https://chatgpt.com/connector_platform_oauth_redirect`
   - Allow localhost clients и Allow loopback clients: включени (за контролата с Claude Code)
   - Access token lifetime 15 минути, Grant session duration 2 седмици
3. Тунелът на homesrv → нов public hostname `mcp.yo-po.eu` → `http://localhost:18098`.

## Как се чете резултатът

Всяка заявка оставя ред в лога още преди проверката на token-а.

| В чата | В лога | Значи |
|---|---|---|
| грешка преди вход | нищо | регистрацията е отказана: Allowed redirect URIs |
| грешка след вход | нищо | Access не пуска заявката (anthropics/claude-ai-mcp#980, #992): бот защита или резервният вариант, MCP portal |
| грешка след вход | `jwt_rejected` | грешен AUD или team domain |
| работи | `rpc` `tools/call` | връзката е истинска |
| записът работи | `WRITE_OK` | клиентът допуска запис |

## Резултат

| Клиент (2026-12-13) | Вход | Четене | Запис | Подновяване след 15 мин |
|---|---|---|---|---|
| Claude Code 2.1.346 (контрола) | да | да | да | прието, непроверено |
| Claude web (`Claude-User`) | да | да | да | прието, непроверено |
| ChatGPT web (`openai-mcp/1.0.0`), план Plus | да | да | да | прието, непроверено |
| Claude телефон | непробвано | | | |

И трите първо пращат `server/discover` (по-нов протокол), получават 400 от SDK 1.32.2 и продължават с `initialize` по `2025-11-25`. Access дава token за 900 секунди.
