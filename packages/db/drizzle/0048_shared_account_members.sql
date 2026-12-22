CREATE TABLE "shared_account_members" (
	"member_user_id" uuid PRIMARY KEY NOT NULL,
	"owner_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shared_account_members_not_self_check" CHECK ("shared_account_members"."member_user_id" <> "shared_account_members"."owner_user_id")
);
--> statement-breakpoint
ALTER TABLE "shared_account_members" ADD CONSTRAINT "shared_account_members_member_user_id_user_id_fk" FOREIGN KEY ("member_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_account_members" ADD CONSTRAINT "shared_account_members_owner_user_id_user_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "shared_account_members_owner_user_id_idx" ON "shared_account_members" USING btree ("owner_user_id");