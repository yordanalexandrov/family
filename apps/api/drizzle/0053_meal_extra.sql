CREATE TABLE "meal_extra" (
	"meal_id" uuid NOT NULL,
	"recipe_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"batches" smallint,
	"ready" boolean DEFAULT false NOT NULL,
	CONSTRAINT "meal_extra_meal_id_recipe_id_pk" PRIMARY KEY("meal_id","recipe_id"),
	CONSTRAINT "meal_extra_batches_check" CHECK ("meal_extra"."batches" between 1 and 9)
);
--> statement-breakpoint
ALTER TABLE "meal_removal" ADD COLUMN "extras" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "meal_extra" ADD CONSTRAINT "meal_extra_meal_id_meal_id_fk" FOREIGN KEY ("meal_id") REFERENCES "public"."meal"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "meal_extra" ADD CONSTRAINT "meal_extra_recipe_id_recipe_id_fk" FOREIGN KEY ("recipe_id") REFERENCES "public"."recipe"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "meal_extra_position_key" ON "meal_extra" USING btree ("meal_id","position");