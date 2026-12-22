CREATE TABLE "shared_account_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"code_hash" varchar(64) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"used_by_user_id" uuid,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shared_account_invites_expiration_check" CHECK ("shared_account_invites"."expires_at" > "shared_account_invites"."created_at")
);
--> statement-breakpoint
ALTER TABLE "shared_account_invites" ADD CONSTRAINT "shared_account_invites_owner_user_id_user_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_account_invites" ADD CONSTRAINT "shared_account_invites_used_by_user_id_user_id_fk" FOREIGN KEY ("used_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "shared_account_invites_code_hash_unique" ON "shared_account_invites" USING btree ("code_hash");--> statement-breakpoint
CREATE INDEX "shared_account_invites_owner_idx" ON "shared_account_invites" USING btree ("owner_user_id");