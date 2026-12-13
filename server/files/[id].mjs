import { DeleteObjectCommand } from '@aws-sdk/client-s3';
import { getR2Client } from '../../lib/r2.mjs';
import { json, methodNotAllowed, requireMutationAuth, withApi } from '../_utils.mjs';

function getId(req) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  return decodeURIComponent(url.pathname.split('/').pop());
}

export default function handler(req, res) {
  return withApi(async (request, response, pool) => {
    if (request.method !== 'DELETE') return methodNotAllowed(response, ['DELETE']);
    const auth = requireMutationAuth(request, response);
    if (auth) return auth;
    const id = getId(request);
    const url = new URL(request.url, `http://${request.headers.host}`);
    const physical = url.searchParams.get('physical') === 'true';
    const current = await pool.query('select * from evidence_files where id::text = $1 and deleted_at is null limit 1', [id]);
    if (!current.rows[0]) return json(response, 404, { ok: false, message: 'File not found' });
    if (physical) {
      await getR2Client().send(new DeleteObjectCommand({ Bucket: current.rows[0].bucket, Key: current.rows[0].object_key }));
    }
    const { rows } = await pool.query(
      'update evidence_files set deleted_at = now() where id = $1 returning id, object_key, deleted_at',
      [current.rows[0].id]
    );
    return json(response, 200, { ok: true, physical, file: rows[0] });
  }, req, res);
}
