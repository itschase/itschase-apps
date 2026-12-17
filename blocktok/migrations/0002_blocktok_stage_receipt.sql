CREATE TABLE blocktok_manifest_stage_receipt (
  run_id TEXT PRIMARY KEY NOT NULL,
  stats TEXT NOT NULL CHECK (json_valid(stats))
);
