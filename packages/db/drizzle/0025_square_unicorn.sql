ALTER TYPE "public"."artifact_kind" ADD VALUE 'imgsummary';--> statement-breakpoint
CREATE TABLE "image_summaries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"voice_session_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"poster" jsonb NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"generated_from_transcript_revision" integer,
	"provider" text DEFAULT '' NOT NULL,
	"model" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "image_summaries" ADD CONSTRAINT "image_summaries_voice_session_id_voice_sessions_id_fk" FOREIGN KEY ("voice_session_id") REFERENCES "public"."voice_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "image_summaries" ADD CONSTRAINT "image_summaries_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "image_summaries_session_key" ON "image_summaries" USING btree ("voice_session_id");--> statement-breakpoint
CREATE INDEX "image_summaries_workspace_idx" ON "image_summaries" USING btree ("workspace_id");