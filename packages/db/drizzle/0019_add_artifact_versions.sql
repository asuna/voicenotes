CREATE TYPE "public"."artifact_kind" AS ENUM('transcript', 'note', 'mindmap');--> statement-breakpoint
CREATE TABLE "artifact_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"voice_session_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"kind" "artifact_kind" NOT NULL,
	"revision" integer NOT NULL,
	"source" text NOT NULL,
	"payload" jsonb NOT NULL,
	"provider" text,
	"model" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "artifact_versions" ADD CONSTRAINT "artifact_versions_voice_session_id_voice_sessions_id_fk" FOREIGN KEY ("voice_session_id") REFERENCES "public"."voice_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artifact_versions" ADD CONSTRAINT "artifact_versions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "artifact_versions_revision_key" ON "artifact_versions" USING btree ("voice_session_id","kind","revision");--> statement-breakpoint
CREATE INDEX "artifact_versions_workspace_idx" ON "artifact_versions" USING btree ("workspace_id");