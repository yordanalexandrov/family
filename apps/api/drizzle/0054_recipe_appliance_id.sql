-- The recipe points at its appliance (GLOSSARY: Уред) instead of keeping its name (#418). Linked by name in any case,
-- the archived recipes too; one whose appliance is no longer there stays without one.
ALTER TABLE "recipe" ADD COLUMN "appliance_id" uuid;--> statement-breakpoint
ALTER TABLE "recipe" ADD CONSTRAINT "recipe_appliance_id_appliance_id_fk" FOREIGN KEY ("appliance_id") REFERENCES "public"."appliance"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
UPDATE "recipe" SET "appliance_id" = "appliance"."id" FROM "appliance" WHERE lower("recipe"."appliance") = lower("appliance"."name");--> statement-breakpoint
ALTER TABLE "recipe" DROP COLUMN "appliance";
