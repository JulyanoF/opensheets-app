-- Tabelas criadas pelas migrations 0048-0054 nasceram do usuário dono do
-- banco; o usuário dedicado da aplicação (openmonetis_app) precisa de acesso
-- explícito, senão a leitura do extrato quebra ao trocar a DATABASE_URL.
DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'openmonetis_app') THEN
		GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
			"shared_account_members",
			"bank_sync_connections",
			"bank_sync_matches",
			"bank_sync_rules",
			"shared_account_invites",
			"bank_card_expenses",
			"bank_income_schedules"
		TO openmonetis_app;
	END IF;
EXCEPTION WHEN insufficient_privilege THEN
	-- Rodando como o próprio usuário da aplicação: nada a conceder.
	NULL;
END $$;
