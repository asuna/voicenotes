CREATE TABLE "request_logs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"level" text NOT NULL,
	"method" text NOT NULL,
	"path" text NOT NULL,
	"status_code" integer NOT NULL,
	"duration_ms" integer NOT NULL,
	"request_id" text NOT NULL,
	"actor_user_id" uuid,
	"actor_email" text,
	"workspace_id" uuid,
	"error_code" text,
	"message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "request_logs_created_idx" ON "request_logs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "request_logs_level_idx" ON "request_logs" USING btree ("level","created_at");--> statement-breakpoint
CREATE INDEX "request_logs_status_idx" ON "request_logs" USING btree ("status_code","created_at");--> statement-breakpoint
CREATE INDEX "request_logs_workspace_idx" ON "request_logs" USING btree ("workspace_id","created_at");