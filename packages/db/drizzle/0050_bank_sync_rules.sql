CREATE TABLE "bank_sync_rules" (
	"user_id" uuid NOT NULL,
	"description_key" varchar(200) NOT NULL,
	"target_name" varchar(160) NOT NULL,
	"hits" integer DEFAULT 1 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_sync_rules_user_id_description_key_pk" PRIMARY KEY("user_id","description_key")
);
--> statement-breakpoint
ALTER TABLE "bank_sync_rules" ADD CONSTRAINT "bank_sync_rules_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;