ALTER TABLE "categories" ADD COLUMN "budget_bucket" "budget_bucket";--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_budget_bucket_expense_check" CHECK ("categories"."budget_bucket" is null or "categories"."type" = 'expense');
