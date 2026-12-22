ALTER TABLE "bank_sync_connections" ADD COLUMN "own_transfers_visibility" varchar(10);--> statement-breakpoint
ALTER TABLE "bank_sync_connections" ADD CONSTRAINT "bank_sync_connections_own_transfers_visibility_check" CHECK ("bank_sync_connections"."own_transfers_visibility" is null or "bank_sync_connections"."own_transfers_visibility" in ('hide', 'show'));
