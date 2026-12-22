ALTER TABLE "bank_card_expenses" ADD COLUMN "source_bank" varchar(160);--> statement-breakpoint
ALTER TABLE "bank_card_expenses" ADD COLUMN "person_id" uuid;--> statement-breakpoint
ALTER TABLE "bank_card_expenses" ADD CONSTRAINT "bank_card_expenses_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;
