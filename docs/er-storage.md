# ER and Annex 1 storage

New reports use the existing Misjudgment backend: `DATABASE_URL` (PostgreSQL) and Cloudflare R2. The `er_reports` table contains only report identifiers, summary fields, version and the R2 object location. Captures are JSON objects in R2. Photographs use the existing `/api/files/upload` route and `evidence_files` index. Excel is generated on demand from the original template, not uploaded on every save.

Each new save writes an immutable version under `er-reports/<type>/<id>/versions/` and a second copy under `er-backups/<type>/<id>/versions/` before committing the database pointer. Existing versions are retained. If the primary capture is missing, reads try the backup of that exact version; they never silently return older data. These are two object copies in the same bucket, not an independent backup against loss of the bucket or account. Photographs keep their existing immutable evidence references and are retained across updates.

`GET /api/er-reports?id=<id>&history=1` lists confirmed versions. Unconfirmed uploads from interrupted commits are excluded using `.committed` markers; the database pointer also confirms the current version. `GET ...&version=<n>` reads one version. `POST` with `{action:"restore",id,version,expectedVersion}` saves historical contents as a new draft version, with the same optimistic concurrency check as normal saves. No database migration is required.

Confirmed versions also have deterministic indexes in `history/<version>.json`, mirrored under the backup prefix. History and deletion fall back to these indexes when the storage endpoint cannot list folders. A current database pointer is still readable if writing its index was interrupted; the next save repairs that index. Uploads without a confirmed pointer/index are never presented as history.

Legacy captures are archived, with a second copy, when they are next saved if their contents remain readable. Files that disappeared before this protection cannot be reconstructed from summary metadata. Explicit authenticated deletion removes the report, its complete history, backups and referenced evidence. Retention is otherwise unlimited. The browser's local drafts remain an additional recovery source, but are not a substitute for a separate off-site backup.

## Activation

1. Restore the existing Misjudgment production environment variables in Vercel: `DATABASE_URL`, `R2_BUCKET_NAME`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_ENDPOINT` (or `R2_ACCOUNT_ID`), `API_ACCESS_TOKEN` and, if used, `ENTRY_ACCESS_PASSWORD`. Do not commit their values.
2. With that same environment available, run `node scripts/migrate-er-storage.mjs`. This adds a separate table and index without changing Misjudgment or shift checklist tables.
3. Run `node --test scripts/test-er-storage.mjs`, `node scripts/test-excel-photos.cjs`, and `npm run build`.
4. Deploy, then verify a capture with a photo can be saved, reopened and exported. Confirm the photo is embedded in the Excel file.

## Existing reports

- Engineering Reports stored in a browser stay there. On that same origin/browser, choose **Importar reportes de este navegador**. Import does not delete the local original.
- Annex 1 offers **Importar reportes anteriores** to copy the records readable through the old data service into R2 and PostgreSQL. Supabase must be reachable and signed in to read its records. If it is unavailable, new storage can still work, but those historical records cannot be migrated yet. The original Supabase records and Excel files remain untouched.
- Repeated imports skip report IDs that already exist. Failed partial imports report how many completed and can be retried.
- New saves do not write to Supabase or localStorage. Concurrent edits are rejected with a reload message rather than overwriting the newer capture. Failed saves preserve the current form and are not reported as successful.

## Current verification limitation

On 2026-09-26 production `/api/checklists` returns `Missing required environment variable: DATABASE_URL`. Vercel has no configured application environment variables for this project. Production activation and migration must wait until the original database/R2 connection settings are restored.
