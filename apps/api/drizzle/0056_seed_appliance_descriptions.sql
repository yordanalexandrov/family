-- Data migration: the name of an appliance (GLOSSARY: Уред) was „вид (модел) — какво може / ограничение“ in one text;
-- now it is the kind, and the model and the rest are the description (#419). Appliances whose short names would be the
-- same, in any case, keep their whole names. The suggestions still waiting for a decision get the short name too.
-- Runs again after every test over the appliances of 0023, hence `_seed_`: over split names it changes nothing.
WITH "parts" AS (
  SELECT
    "id",
    "name",
    trim(regexp_replace("name", ' (\(|— ).*$', '')) AS "short",
    substring("name" FROM ' (?:\(|— ).*$') AS "rest"
  FROM "appliance"
), "split" AS (
  SELECT
    "id",
    "name",
    "short",
    count(*) OVER (PARTITION BY lower("short")) > 1 AS "shared",
    -- The model in the brackets, which may have brackets of its own.
    substring("rest" FROM '^ \(((?:[^()]|\([^()]*\))*)\)') AS "model",
    -- What is after the model and its dash; everything when there is no model or its bracket is never closed.
    regexp_replace(regexp_replace("rest", '^ \((?:[^()]|\([^()]*\))*\)', ''), '^\s*[—(]?\s*', '') AS "text"
  FROM "parts"
), "renamed" AS (
  UPDATE "appliance"
  SET "name" = "split"."short", "description" = concat_ws('; ', nullif(trim("split"."model"), ''), nullif(trim("split"."text"), ''))
  FROM "split"
  WHERE "appliance"."id" = "split"."id" AND "split"."short" <> "split"."name" AND NOT "split"."shared"
)
UPDATE "recipe_suggestion"
SET "payload" = jsonb_set("payload", '{appliance}', to_jsonb("split"."short"))
FROM "split"
WHERE "recipe_suggestion"."status" = 'proposed'
  AND lower("recipe_suggestion"."payload" ->> 'appliance') = lower("split"."name")
  AND "split"."short" <> "split"."name" AND NOT "split"."shared";
