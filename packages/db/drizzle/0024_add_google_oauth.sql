ALTER TYPE "public"."auth_method" ADD VALUE 'google';--> statement-breakpoint
ALTER TABLE "auth_identities" ALTER COLUMN "secret_hash" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "google_oauth_enabled" boolean;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "google_client_id" text;--> statement-breakpoint
ALTER TABLE "instance_settings" ADD COLUMN "google_client_secret_ciphertext" text;