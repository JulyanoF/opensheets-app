-- A conexão bancária pertence à conta/login do usuário autenticado, não à
-- conta compartilhada como um todo: cada login vinculado mantém as próprias
-- credenciais e itens, enquanto os dados financeiros seguem no dono.
-- A conexão existente era a do próprio dono dos dados, então ela é migrada
-- para o login dele (auth_user_id = user_id) sem perder a sincronização.
ALTER TABLE "bank_sync_connections" ADD COLUMN "auth_user_id" uuid;--> statement-breakpoint
UPDATE "bank_sync_connections" SET "auth_user_id" = "user_id" WHERE "auth_user_id" IS NULL;--> statement-breakpoint
ALTER TABLE "bank_sync_connections" ALTER COLUMN "auth_user_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "bank_sync_connections" ADD CONSTRAINT "bank_sync_connections_auth_user_id_user_id_fk" FOREIGN KEY ("auth_user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bank_sync_connections" DROP CONSTRAINT "bank_sync_connections_pkey";--> statement-breakpoint
ALTER TABLE "bank_sync_connections" ADD CONSTRAINT "bank_sync_connections_pkey" PRIMARY KEY ("user_id", "auth_user_id");--> statement-breakpoint
CREATE INDEX "bank_sync_connections_auth_user_id_idx" ON "bank_sync_connections" ("auth_user_id");
