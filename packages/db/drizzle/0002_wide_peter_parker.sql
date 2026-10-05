CREATE TYPE "public"."speaker_mode" AS ENUM('auto', 'on', 'off');--> statement-breakpoint
CREATE TABLE "recordings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"voice_session_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"storage_key" text NOT NULL,
	"audio_derivative_key" text,
	"original_filename" text NOT NULL,
	"media_format" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"duration_ms" integer NOT NULL,
	"checksum_sha256" text NOT NULL,
	"probe" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"retention_expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "voice_sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" uuid NOT NULL,
	"created_by" uuid NOT NULL,
	"title" text NOT NULL,
	"model_suggested_title" text,
	"title_edited_at" timestamp with time zone,
	"transcript_language" text DEFAULT 'auto' NOT NULL,
	"speaker_mode" "speaker_mode" DEFAULT 'auto' NOT NULL,
	"expected_speakers" integer,
	"note_language" text,
	"auto_note" boolean DEFAULT true NOT NULL,
	"deleted_at" timestamp with time zone,
	"purge_after" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "recordings" ADD CONSTRAINT "recordings_voice_session_id_voice_sessions_id_fk" FOREIGN KEY ("voice_session_id") REFERENCES "public"."voice_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recordings" ADD CONSTRAINT "recordings_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_sessions" ADD CONSTRAINT "voice_sessions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voice_sessions" ADD CONSTRAINT "voice_sessions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "recordings_voice_session_key" ON "recordings" USING btree ("voice_session_id");--> statement-breakpoint
CREATE INDEX "recordings_workspace_idx" ON "recordings" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "voice_sessions_workspace_created_idx" ON "voice_sessions" USING btree ("workspace_id","created_at");--> statement-breakpoint
CREATE INDEX "voice_sessions_recycle_idx" ON "voice_sessions" USING btree ("workspace_id","deleted_at");