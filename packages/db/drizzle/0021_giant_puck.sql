ALTER TYPE "public"."provider_capability" ADD VALUE 'embedding';--> statement-breakpoint
-- Ask AI vector retrieval is optional: a stock PostgreSQL image has no pgvector,
-- so the chunks table is created only when the extension is available. Keyword
-- mode keeps working there and vector mode reports `vector_unavailable`.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'vector')
     AND to_regclass('public.ask_chunks') IS NULL THEN
    CREATE EXTENSION IF NOT EXISTS vector;
    CREATE TABLE "ask_chunks" (
      "id" uuid PRIMARY KEY NOT NULL,
      "workspace_id" uuid NOT NULL,
      "voice_session_id" uuid NOT NULL,
      "source_kind" text NOT NULL,
      "ord" integer NOT NULL,
      "text" text NOT NULL,
      "start_ms" integer,
      "end_ms" integer,
      "fingerprint" text NOT NULL,
      "embedding" vector NOT NULL,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL
    );
    ALTER TABLE "ask_chunks" ADD CONSTRAINT "ask_chunks_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;
    ALTER TABLE "ask_chunks" ADD CONSTRAINT "ask_chunks_voice_session_id_voice_sessions_id_fk" FOREIGN KEY ("voice_session_id") REFERENCES "public"."voice_sessions"("id") ON DELETE cascade ON UPDATE no action;
    CREATE INDEX "ask_chunks_workspace_idx" ON "ask_chunks" USING btree ("workspace_id");
    CREATE UNIQUE INDEX "ask_chunks_session_source_ord_key" ON "ask_chunks" USING btree ("voice_session_id","source_kind","ord");
  END IF;
END $$;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "ask_retrieval_mode" text DEFAULT 'keyword' NOT NULL;--> statement-breakpoint
ALTER TABLE "workspace_settings" ADD COLUMN "ask_embedding_key" text DEFAULT '' NOT NULL;
