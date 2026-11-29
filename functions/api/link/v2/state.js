// GET /api/link/v2/state — 계약 상태(revision·checksum·counts).
// 라임리는 이 호출 1회로 "바뀌었나"를 판단하고, 같으면 본문을 받지 않는다.
import { requireAccess } from '../../../_lib/access.js';
import { fail } from '../../../_lib/http.js';
import { requireLinkAuth, stateDoc, linkJson, notModified } from '../../../_lib/link.js';

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    await requireLinkAuth(request, env, requireAccess);
    const doc = await stateDoc(env);
    const inm = request.headers.get('If-None-Match');
    if (inm && doc.etag && inm === doc.etag) return notModified(doc.etag);
    return linkJson(doc, { etag: doc.etag });
  } catch (e) {
    return fail(e);
  }
}
