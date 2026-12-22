CREATE TABLE "bank_income_schedules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" varchar(160) NOT NULL,
	"kind" varchar(20) DEFAULT 'salary' NOT NULL,
	"rule_type" varchar(20) DEFAULT 'fixed_days' NOT NULL,
	"days" jsonb NOT NULL,
	"months" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"expected_amount" numeric(12, 2),
	"person_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_income_schedules_kind_check" CHECK ("bank_income_schedules"."kind" in ('salary', 'thirteenth')),
	CONSTRAINT "bank_income_schedules_rule_type_check" CHECK ("bank_income_schedules"."rule_type" in ('fixed_days', 'business_day'))
);
--> statement-breakpoint
ALTER TABLE "bank_sync_matches" ADD COLUMN "direction" varchar(10) DEFAULT 'debit' NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_income_schedules" ADD CONSTRAINT "bank_income_schedules_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_income_schedules" ADD CONSTRAINT "bank_income_schedules_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "bank_income_schedules_user_idx" ON "bank_income_schedules" USING btree ("user_id");