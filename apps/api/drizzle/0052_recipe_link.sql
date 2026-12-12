CREATE TABLE "recipe_link" (
	"recipe_id" uuid NOT NULL,
	"linked_recipe_id" uuid NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "recipe_link_recipe_id_linked_recipe_id_pk" PRIMARY KEY("recipe_id","linked_recipe_id"),
	CONSTRAINT "recipe_link_not_itself_check" CHECK ("recipe_link"."recipe_id" <> "recipe_link"."linked_recipe_id")
);
--> statement-breakpoint
ALTER TABLE "recipe_link" ADD CONSTRAINT "recipe_link_recipe_id_recipe_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "public"."recipe"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_link" ADD CONSTRAINT "recipe_link_linked_recipe_id_recipe_id_fk" FOREIGN KEY ("linked_recipe_id") REFERENCES "public"."recipe"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "recipe_link_position_key" ON "recipe_link" USING btree ("recipe_id","position");