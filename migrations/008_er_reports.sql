-- ER shares the Misjudgment database. Form payloads and photos stay in R2.
CREATE TABLE IF NOT EXISTS er_reports (
  id uuid PRIMARY KEY,
  report_type text NOT NULL CHECK (report_type IN ('annex1', 'engineeringReport')),
  name text NOT NULL,
  report_number text NOT NULL,
  status text NOT NULL CHECK (status IN ('draft', 'completed')),
  version integer NOT NULL DEFAULT 1,
  sample_count integer NOT NULL DEFAULT 0,
  internal_model text NOT NULL DEFAULT '',
  customer_model text NOT NULL DEFAULT '',
  rolling text NOT NULL DEFAULT '',
  bucket text NOT NULL,
  object_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS er_reports_type_updated_idx ON er_reports (report_type, updated_at DESC, id);
