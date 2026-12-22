CREATE TABLE "bank_card_expenses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"external_id" varchar(255) NOT NULL,
	"card_name" varchar(160) NOT NULL,
	"description" varchar(500) NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"date" date NOT NULL,
	"status" varchar(20) DEFAULT 'posted' NOT NULL,
	"installment_number" integer,
	"total_installments" integer,
	"bill_key" varchar(255) NOT NULL,
	"bill_due_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bank_card_expenses_status_check" CHECK ("bank_card_expenses"."status" in ('posted', 'pending'))
);
--> statement-breakpoint
ALTER TABLE "bank_card_expenses" ADD CONSTRAINT "bank_card_expenses_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bank_card_expenses_user_external_unique" ON "bank_card_expenses" USING btree ("user_id","external_id");--> statement-breakpoint
CREATE INDEX "bank_card_expenses_user_bill_idx" ON "bank_card_expenses" USING btree ("user_id","bill_key","date" DESC NULLS LAST);