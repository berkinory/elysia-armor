CREATE TABLE links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id text NOT NULL,
  slug text NOT NULL UNIQUE,
  clicks integer NOT NULL DEFAULT 0
);
