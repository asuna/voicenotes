DROP INDEX "provider_configs_key_capability_key";--> statement-breakpoint
ALTER TABLE "processing_stages" ADD COLUMN "failure_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "provider_configs" ADD COLUMN "role" text DEFAULT 'primary' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "provider_configs_key_capability_role_key" ON "provider_configs" USING btree ("config_key","capability","role");