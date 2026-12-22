CREATE TABLE "bank_sync_connections" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"provider" varchar(30) DEFAULT 'pluggy' NOT NULL,
	"client_id" varchar(200) NOT NULL,
	"client_secret_encrypted" text NOT NULL,
	"item_ids" jsonb NOT NULL,
	"last_sync_at" timestamp with time zone,
	"last_error" varchar(300),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "bank_sync_matches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"external_id" varchar(255) NOT NULL,
	"description" varchar(500) NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"date" date NOT NULL,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"candidates" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"matched_name" varchar(160),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_sync_matches_status_check" CHECK ("bank_sync_matches"."status" in ('pending', 'auto', 'confirmed', 'ignored'))
);
--> statement-breakpoint
ALTER TABLE "bank_sync_connections" ADD CONSTRAINT "bank_sync_connections_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_sync_matches" ADD CONSTRAINT "bank_sync_matches_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_sync_matches_user_external_unique" ON "bank_sync_matches" USING btree ("user_id","external_id");--> statement-breakpoint
CREATE INDEX "bank_sync_matches_user_status_idx" ON "bank_sync_matches" USING btree ("user_id","status","date" DESC NULLS LAST);