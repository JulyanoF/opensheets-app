ALTER TABLE "bank_sync_matches" ADD COLUMN "person_id" uuid;--> statement-breakpoint
ALTER TABLE "bank_sync_matches" ADD CONSTRAINT "bank_sync_matches_person_id_people_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."people"("id") ON DELETE set null ON UPDATE no action;
