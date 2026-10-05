CREATE TYPE "public"."provider_capability" AS ENUM('transcription', 'summary');--> statement-breakpoint
CREATE TYPE "public"."provider_config_scope" AS ENUM('instance', 'workspace');--> statement-breakpoint
CREATE TABLE "provider_configs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"config_key" text NOT NULL,
	"scope" "provider_config_scope" NOT NULL,
	"capability" "provider_capability" NOT NULL,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"base_url" text,
	"options" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"credential_ciphertext" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "provider_configs_key_capability_key" ON "provider_configs" USING btree ("config_key","capability");