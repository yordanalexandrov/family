# Инфраструктура

## Overview

Стекът на `homesrv` е [docker-compose.yml](../docker-compose.yml) с образи от [Dockerfile](../Dockerfile): `docker compose -p family up -d --build` от корена, с `.env` до него. Мрежата е по [ADR-0005](../docs/adr/0005-api-and-caddy-on-host-network.md), общата картина е в [architecture.md](../docs/architecture.md#инфраструктура).

| Порт | Service | Бележка |
|---|---|---|
| `127.0.0.1:18090` | `caddy` (host мрежа) | входът: cloudflared → `http://localhost:18090`; статика, `/api/*` и `/healthz` → api |
| `127.0.0.1:18098` | `caddy` (host мрежа) | входът на външния чат: cloudflared → `http://localhost:18098`; само `/mcp` → api, всичко друго е 404 |
| `127.0.0.1:18091` | `api` (host мрежа) | прилага миграциите при старт; `API_PORT` в `.env` мести и него, и upstream-а на Caddy |
| `127.0.0.1:5432` | `postgres` (bridge) | volume `pgdata`; `backup` го стига като `postgres` |
| `127.0.0.1:5433` | `postgres-test` (профил `test`) | само за `pnpm test` |

## Пълният стек локално

```bash
cp .env.example .env              # dev стойности за POSTGRES_PASSWORD и DATABASE_URL
cp docker-compose.override.yml.example docker-compose.override.yml   # AUTH_MODE=dev; backup във volume, не в /srv/family/backups
docker compose -p family up -d --build
curl 127.0.0.1:18090/healthz      # {"status":"ok","db":"ok"}
curl -H 'X-Acting-User: 11111111-1111-4111-8111-111111111111' 127.0.0.1:18090/api/me   # Дани
docker compose -p family down     # данните остават във volume pgdata; `down -v` ги трие
```

Override-ът е в `.gitignore`. Без него api тръгва с `AUTH_MODE=cloudflare` и чете `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD` и `ALLOWED_EMAILS` от `.env`.

Със `CF_ACCESS_MCP_AUD=local` в `.env` се пуска и `/mcp`, без проверка на token: `claude mcp add --transport http family-local http://127.0.0.1:18098/mcp`.

## Външен чат (MCP)

Claude и ChatGPT стигат до `/mcp` на отделен адрес със свое Access приложение ([ADR-0018](../docs/adr/0018-recipes-mcp-in-api-behind-own-access-app.md)). Настройва се на ръка, в този ред, за да не е адресът отворен без вход:

1. **Access:** Zero Trust → Access controls → Applications → нова self-hosted за `mcp.yo-po.eu`, без path, с policy със същите имейли като приложението на family.
2. **Managed OAuth:** в приложението, Advanced settings → Managed OAuth: включено.
   - Allowed redirect URIs: `https://claude.ai/api/mcp/auth_callback`, `https://chatgpt.com/connector/oauth/*`, `https://chatgpt.com/connector_platform_oauth_redirect`.
   - Allow localhost clients и Allow loopback clients: включени само ако ще се свързва Claude Code.
   - Access token lifetime 15 минути, Grant session duration 2 седмици.
3. **Тунел:** public hostname `mcp.yo-po.eu` → `http://localhost:18098`.
4. **Secret:** Application Audience (AUD) Tag на това приложение → `CF_ACCESS_MCP_AUD` в Environment `production`, после deploy. Не е AUD-ът на family: с еднакви стойности api не тръгва.

Без secret-а пътят `/mcp` не съществува и адресът отговаря с 404. Порт 18098 трябва да е свободен преди deploy-а: ако го държи друг процес, `caddy` не тръгва и с него спира и family.

```bash
curl -si -X POST http://127.0.0.1:18098/mcp | head -1      # на homesrv: 401 със secret-а, 404 без него
curl -si http://127.0.0.1:18098/api/me | head -1           # винаги 404
docker compose -p family logs api | grep 'mcp tool'        # кой инструмент, как е завършил, id на рецептата или уреда
```

### Свързване на клиент

Адресът е `https://mcp.yo-po.eu/mcp`, входът е OAuth без Client ID и secret, с имейл от policy-то на приложението. Стъпките са проверени на 2026-12-13.

- **Claude:** в web Settings → Connectors → Add custom connector. Телефонът ползва конектора от същия акаунт.
- **ChatGPT:** в web `chatgpt.com/plugins` → „+“ → Add custom MCP server, Create as a plugin, после инсталиране. В чата се избира с „@“.

## Backup и възстановяване

`backup` прави `pg_dump -Fc` всяка нощ в 03:00 (`TZ`) във `/srv/family/backups/family-YYYY-MM-DD.dump` и трие dump-овете на 15 и повече дни (`find -mtime +14`), така че остават около 15. Файловете са достъпни само за root.

```bash
docker compose -p family run --rm -e BACKUP_RUN_NOW=1 backup    # dump веднага, без да чака 03:00
docker compose -p family stop api                               # никой не пише по време на restore
docker compose -p family run --rm --entrypoint pg_restore backup \
  --clean --if-exists --single-transaction -d family /backups/family-YYYY-MM-DD.dump
docker compose -p family start api
```

## GitHub

Настройките в GitHub се правят на ръка в Provisioning билета [#11](https://github.com/yordanalexandrov/family/issues/11); тук е какво трябва да има, за да се провери. Repo-то е публично ([AGENTS.md → Public repo](../AGENTS.md#public-repo)), затова self-hosted runner-ът е само за [deploy.yml](../.github/workflows/deploy.yml), който тръгва от push в `master` и `workflow_dispatch`, никога от PR.

| Settings → | Какво |
|---|---|
| Rules → Rulesets | Ruleset за `master` (Enforcement status: Active): *Require a pull request before merging* (0 одобрения: авторът не може да одобри свой PR), *Require status checks to pass* с check `ci` и *Require branches to be up to date before merging*, *Block force pushes*. |
| Actions → General | *Approval for running fork pull request workflows from contributors*: *Require approval for all external contributors* (по-рано „outside collaborators“). |
| Environments → `production` | Secrets `POSTGRES_PASSWORD`, `CF_ACCESS_TEAM_DOMAIN`, `CF_ACCESS_AUD`, `ALLOWED_EMAILS`, `OPENCLAW_GATEWAY_PASSWORD` (`gateway.auth.password` на OpenClaw; без него api не тръгва в production) (задължителни: без тях deploy спира) и за дашборда по избор `GOOGLE_SERVICE_ACCOUNT_JSON` (ключът на service account-а, JSON на един ред), `GOOGLE_CALENDARS` (JSON масив с календарите, формат в [.env.example](../.env.example)), `WALLET_API_TOKEN` (REST API токенът от Wallet Settings → REST API), `WALLET_BUDGET_ID` (id на семейния месечен бюджет), а за известията по избор `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` (трите заедно, от `pnpm --filter api vapid-keys`; без тях api не праща известия), и за външния чат по избор `CF_ACCESS_MCP_AUD` ([Външен чат](#външен-чат-mcp); без него `/mcp` не съществува); стойностите са само там. Липсващ или празен secret от дашборда не спира deploy-а: синхронизацията на източника е изключена и `/healthz` го показва като `unconfigured`. Стойностите по избор са на един ред и без `'`. *Deployment branches and tags*: само `master`. |
| Actions → Runners | `homesrv-family` на `homesrv`, процесът е в група `docker`. Labels: `self-hosted`, `Linux`, `X64` + `family`, `homesrv`; `deploy.yml` го иска с `runs-on: [self-hosted, linux, family]`. |

Одобрението на PR от fork е истинската защита: такъв PR може да смени всеки workflow, вкл. `runs-on`, и без одобрение job-ът му би пуснал чужд код на `homesrv` с правата на групата `docker` (на практика root). Стъпката в `ci.yml` ([check-workflows.sh](../.github/scripts/check-workflows.sh)) хваща само грешка в repo-то, защото PR може да промени и нея.

Checkout-ът на сървъра, с `.env` до него, е workspace-ът на runner-а `~/actions-runner-family/_work/family/family`; командите за backup и restore по-горе се пускат оттам. `.env` се пише наново при всеки deploy. `POSTGRES_PASSWORD` важи само при първото създаване на volume `pgdata`: смяна на secret-а иска и `ALTER USER family PASSWORD '…'` в базата, преди deploy.

## Subdirectories & Boundaries

- backup: [backup/README.md](backup/README.md) — `backup.sh`, entrypoint на service `backup`: нощен `pg_dump -Fc` в `/backups`, трие dump-овете на 15+ дни (`find -mtime +14`); `BACKUP_RUN_NOW=1` за dump веднага.
- caddy: `caddy/Caddyfile` (без contract файл) — копира се в образа `web` от [Dockerfile](../Dockerfile); статиката на PWA-то, `/api/*` и `/healthz` към api, а на `:18098` само `/mcp`.
