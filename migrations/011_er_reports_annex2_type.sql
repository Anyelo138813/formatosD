ALTER TABLE er_reports
  DROP CONSTRAINT IF EXISTS er_reports_report_type_check;

ALTER TABLE er_reports
  ADD CONSTRAINT er_reports_report_type_check
  CHECK (report_type IN ('annex1', 'annex2', 'engineeringReport', 'trialSetsControl'));
