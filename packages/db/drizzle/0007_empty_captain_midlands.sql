CREATE TYPE "public"."note_preview_status" AS ENUM('generating', 'ready', 'accepted', 'rejected', 'expired');--> statement-breakpoint
CREATE TYPE "public"."processing_stage_purpose" AS ENUM('current', 'preview');--> statement-breakpoint
CREATE TABLE "note_previews" (
	"id" uuid PRIMARY KEY NOT NULL,
	"voice_session_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"stage_id" uuid,
	"status" "note_preview_status" DEFAULT 'generating' NOT NULL,
	"candidate_title" text,
	"candidate_blocks" jsonb,
	"candidate_markdown" text,
	"source_transcript_revision" integer,
	"provider" text,
	"model" text,
	"suggested_session_title" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
DROP INDEX "processing_stages_session_kind_key";--> statement-breakpoint
ALTER TABLE "processing_stages" ADD COLUMN "purpose" "processing_stage_purpose" DEFAULT 'current' NOT NULL;--> statement-breakpoint
ALTER TABLE "note_previews" ADD CONSTRAINT "note_previews_voice_session_id_voice_sessions_id_fk" FOREIGN KEY ("voice_session_id") REFERENCES "public"."voice_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "note_previews" ADD CONSTRAINT "note_previews_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "note_previews" ADD CONSTRAINT "note_previews_stage_id_processing_stages_id_fk" FOREIGN KEY ("stage_id") REFERENCES "public"."processing_stages"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "note_previews_session_status_idx" ON "note_previews" USING btree ("voice_session_id","status");--> statement-breakpoint
CREATE INDEX "note_previews_processed_idx" ON "note_previews" USING btree ("status","processed_at");--> statement-breakpoint
CREATE UNIQUE INDEX "processing_stages_session_kind_key" ON "processing_stages" USING btree ("voice_session_id","stage","purpose");