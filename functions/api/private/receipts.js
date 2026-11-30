// /api/private/receipts — 오프라인 영수증 업로드·OCR 초안·확인 적재 (Cloudflare Access 필수)
//
// GET    ?id=rcpt_…            → 초안/확인된 영수증 1건 + 라인
// GET    (없음)                → 최근 영수증 목록(초안 먼저)
// GET    ?image=rcpt_…         → 영수증 원본 이미지(R2 evidence/, Access 뒤 개인 경로)
// POST   {action:'save'}       → 초안 저장(새로 만들거나 같은 receiptId 갱신)
// POST   {action:'confirm'}    → 검증 → purchase/purchase_line 적재 → status=confirmed (멱등)
// DELETE ?id=rcpt_…            → status='discarded' (행은 지우지 않는다)
//
// 이미지는 R2 MEDIA_BUCKET 의 evidence/{yyyy}/{hash}.jpg 에만 쓰고 공개 경로로 내보내지 않는다.
import { requireAccess } from '../../_lib/access.js';
import { json, fail, HttpError } from '../../_lib/http.js';
import {
  MARKETS, receiptIdFor, purchaseIdFor, buildPurchaseRows, validateDraft, summarizeDraft, hash, parseReceiptText,
} from '../../_lib/receipt-core.mjs';
import { bumpRevision } from '../../_lib/watch-db.js';

const nowIso = () => new Date(Date.now() + 9 * 3600 * 1000).toISOString().replace('Z', '+09:00');
const missingTable = (e) => /no such table/i.test(String((e && (e.message || e)) || ''));
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

function parseDraft(body) {
  const src = body && body.draft ? body.draft : (body || {});
  const lines = Array.isArray(src.lines) ? src.lines.slice(0, 200).map((l) => ({
    name: String((l && l.name) || '').trim().slice(0, 100),
    qty: l && l.qty != null ? parseInt(l.qty, 10) || 1 : 1,
    unitKrw: l && l.unitKrw != null && l.unitKrw !== '' ? parseInt(String(l.unitKrw).replace(/[^\d-]/g, ''), 10) : null,
    paidKrw: l && l.paidKrw != null && l.paidKrw !== '' ? parseInt(String(l.paidKrw).replace(/[^\d-]/g, ''), 10) : null,
    isDiscount: !!(l && l.isDiscount),
  })) : [];
  return {
    marketCode: String(src.marketCode || '').trim(),
    storeName: String(src.storeName || '').trim().slice(0, 60) || null,
    purchasedAt: String(src.purchasedAt || '').trim().slice(0, 10),
    totalKrw: src.totalKrw != null && src.totalKrw !== '' ? parseInt(String(src.totalKrw).replace(/[^\d-]/g, ''), 10) : null,
    ocrEngine: String(src.ocrEngine || 'manual').slice(0, 20),
    ocrConfidence: src.ocrConfidence != null ? Number(src.ocrConfidence) : null,
    ocrText: src.ocrText ? String(src.ocrText).slice(0, 8000) : null,
    lines,
  };
}

async function putImage(env, receiptId, image) {
  if (!image || !image.data) return null;
  const bucket = env.MEDIA_BUCKET;
  const raw = String(image.data).replace(/^data:[^,]+,/, '');
  const bytes = Math.floor(raw.length * 3 / 4);
  if (bytes > MAX_IMAGE_BYTES) throw new HttpError(413, '이미지는 3MB 이하만 올릴 수 있습니다.');
  if (!bucket) return null;
  const mime = String(image.mime || 'image/jpeg');
  if (!/^image\/(jpeg|png|webp)$/.test(mime)) throw new HttpError(400, '지원하지 않는 이미지 형식입니다.');
  const bin = Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
  const key = `evidence/${new Date().toISOString().slice(0, 7).replace('-', '')}/${hash(receiptId + bytes).slice(0, 16)}.${mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg'}`;
  await bucket.put(key, bin, { httpMetadata: { contentType: mime } });
  return { key, bytes };
}

async function loadReceipt(db, id) {
  const r = await db.prepare(
    `SELECT receipt_id, status, market_code, store_name, purchased_at, total_krw, item_count,
            image_key, image_bytes, ocr_engine, ocr_confidence, purchase_id, created_at, updated_at
       FROM receipt WHERE receipt_id = ?`).bind(id).first();
  if (!r) return null;
  const ls = await db.prepare(
    `SELECT line_id, seq, product_raw, qty, unit_price_krw, paid_krw, is_discount, note
       FROM receipt_line WHERE receipt_id = ? ORDER BY seq`).bind(id).all();
  return {
    receiptId: r.receipt_id, status: r.status, marketCode: r.market_code,
    market: MARKETS[r.market_code] || r.market_code, storeName: r.store_name,
    purchasedAt: r.purchased_at, totalKrw: r.total_krw, itemCount: r.item_count,
    hasImage: !!r.image_key, imageBytes: r.image_bytes, ocrEngine: r.ocr_engine,
    ocrConfidence: r.ocr_confidence, purchaseId: r.purchase_id,
    createdAt: r.created_at, updatedAt: r.updated_at,
    lines: (ls.results || []).map((l) => ({
      name: l.product_raw, qty: l.qty, unitKrw: l.unit_price_krw, paidKrw: l.paid_krw,
      isDiscount: !!l.is_discount, note: l.note,
    })),
  };
}

async function saveDraft(env, body) {
  const db = env.DB;
  const draft = parseDraft(body);
  const id = String((body && (body.receiptId || body.id)) || '') || receiptIdFor(`${draft.marketCode}|${draft.purchasedAt}|${draft.totalKrw}|${draft.lines.length}`);
  if (!/^rcpt_[0-9a-f]{16}$/.test(id)) throw new HttpError(400, '영수증 ID 형식이 올바르지 않습니다.');
  const check = validateDraft(draft);
  if (!check.ok) throw new HttpError(400, check.errors.join(' '));

  const existing = await db.prepare('SELECT status FROM receipt WHERE receipt_id = ?').bind(id).first();
  if (existing && existing.status === 'confirmed') throw new HttpError(409, '이미 적재된 영수증은 수정할 수 없습니다.');
  const now = nowIso();
  const img = await putImage(env, id, body && body.image);

  await db.prepare(
    `INSERT INTO receipt (receipt_id, status, market_code, store_name, purchased_at, total_krw, item_count,
        image_key, image_bytes, ocr_engine, ocr_confidence, ocr_text, purchase_id, created_at, updated_at)
     VALUES (?, 'draft', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
     ON CONFLICT(receipt_id) DO UPDATE SET
       market_code=excluded.market_code, store_name=excluded.store_name, purchased_at=excluded.purchased_at,
       total_krw=excluded.total_krw, item_count=excluded.item_count, ocr_engine=excluded.ocr_engine,
       ocr_confidence=excluded.ocr_confidence, ocr_text=excluded.ocr_text,
       image_key=COALESCE(excluded.image_key, receipt.image_key),
       image_bytes=COALESCE(excluded.image_bytes, receipt.image_bytes),
       updated_at=excluded.updated_at`)
    .bind(id, draft.marketCode, draft.storeName, draft.purchasedAt, draft.totalKrw, draft.lines.length,
      img ? img.key : null, img ? img.bytes : null, draft.ocrEngine, draft.ocrConfidence,
      draft.ocrText, now, now).run();

  await db.prepare('DELETE FROM receipt_line WHERE receipt_id = ?').bind(id).run();
  for (let i = 0; i < draft.lines.length; i++) {
    const l = draft.lines[i];
    await db.prepare(
      `INSERT INTO receipt_line (line_id, receipt_id, seq, product_raw, qty, unit_price_krw, paid_krw, is_discount, note)
       VALUES (?,?,?,?,?,?,?,?,?)`)
      .bind(`${id}:${i + 1}`, id, i + 1, l.name, l.qty, l.unitKrw, l.paidKrw, l.isDiscount ? 1 : 0, null).run();
  }
  return { receiptId: id, status: 'draft', warnings: check.warnings, summary: summarizeDraft(draft) };
}

async function confirmReceipt(env, body) {
  const db = env.DB;
  const id = String((body && (body.receiptId || body.id)) || '');
  if (!/^rcpt_[0-9a-f]{16}$/.test(id)) throw new HttpError(400, '영수증 ID 형식이 올바르지 않습니다.');
  const cur = await loadReceipt(db, id);
  if (!cur) throw new HttpError(404, '영수증을 찾지 못했습니다.');
  if (cur.status === 'discarded') throw new HttpError(409, '버린 영수증입니다.');
  if (cur.status === 'confirmed') {
    return { receiptId: id, status: 'confirmed', purchaseId: cur.purchaseId, already: true };
  }
  const draft = {
    marketCode: cur.marketCode, storeName: cur.storeName, purchasedAt: cur.purchasedAt,
    totalKrw: cur.totalKrw, lines: cur.lines.map((l) => ({
      name: l.name, qty: l.qty, unitKrw: l.unitKrw, paidKrw: l.paidKrw, isDiscount: l.isDiscount,
    })),
  };
  const check = validateDraft(draft);
  if (!check.ok) throw new HttpError(400, check.errors.join(' '));

  const now = nowIso();
  const rows = buildPurchaseRows(draft, id, now);
  const p = rows.purchase;
  await db.prepare(
    `INSERT INTO purchase (purchase_id, market_code, order_no, ordered_at, paid_total_krw, line_count,
        status, source, source_ref, raw_hash, superseded_by, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,NULL,?)
     ON CONFLICT(purchase_id) DO NOTHING`)
    .bind(p.purchase_id, p.market_code, p.order_no, p.ordered_at, p.paid_total_krw, p.line_count,
      p.status, p.source, p.source_ref, null, now).run();
  for (const l of rows.lines) {
    await db.prepare(
      `INSERT INTO purchase_line (line_id, purchase_id, product_id, offer_id, product_raw, option_name,
          qty, unit_price_krw, paid_krw, discount_krw, unit_json, item_status, match_confidence, raw_json)
       VALUES (?,?,NULL,NULL,?,NULL,?,?,?,?,NULL,'receipt',NULL,?)
       ON CONFLICT(line_id) DO NOTHING`)
      .bind(l.line_id, p.purchase_id, l.product_raw, l.qty, l.unit_price_krw, l.paid_krw,
        l.is_discount ? Math.abs(l.paid_krw) : null, null).run();
  }
  await db.prepare('UPDATE receipt SET status = ?, purchase_id = ?, updated_at = ? WHERE receipt_id = ?')
    .bind('confirmed', p.purchase_id, now, id).run();
  try {
    await bumpRevision(db, [{ kind: 'purchases', id: p.purchase_id }]);
  } catch (e) { /* link_state 가 없는 초기 환경에서는 revision 없이도 적재는 유효하다 */ }
  return { receiptId: id, status: 'confirmed', purchaseId: p.purchase_id, already: false,
           lineCount: p.line_count, totalKrw: p.paid_total_krw };
}

export async function onRequestGet(context) {
  const { request, env } = context;
  try {
    await requireAccess(request, env);
    const db = env.DB;
    if (!db) return fail(new Error('D1 binding missing'));
    const u = new URL(request.url);
    const imgId = u.searchParams.get('image');
    if (imgId) {
      const r = await db.prepare('SELECT image_key FROM receipt WHERE receipt_id = ?').bind(imgId).first();
      if (!r || !r.image_key || !env.MEDIA_BUCKET) return new Response('Not found', { status: 404 });
      const obj = await env.MEDIA_BUCKET.get(r.image_key);
      if (!obj) return new Response('Not found', { status: 404 });
      const headers = new Headers();
      obj.writeHttpMetadata(headers);
      headers.set('Cache-Control', 'private, no-store');
      headers.set('X-Content-Type-Options', 'nosniff');
      return new Response(obj.body, { headers });
    }
    const id = u.searchParams.get('id');
    if (id) {
      const one = await loadReceipt(db, id);
      if (!one) throw new HttpError(404, '영수증을 찾지 못했습니다.');
      return json({ ok: true, receipt: one });
    }
    const rows = await db.prepare(
      `SELECT receipt_id, status, market_code, store_name, purchased_at, total_krw, item_count, purchase_id, updated_at
         FROM receipt WHERE status <> 'discarded'
        ORDER BY CASE status WHEN 'draft' THEN 0 ELSE 1 END, purchased_at DESC LIMIT 30`).all();
    return json({
      ok: true,
      markets: MARKETS,
      receipts: (rows.results || []).map((r) => ({
        receiptId: r.receipt_id, status: r.status, marketCode: r.market_code,
        market: MARKETS[r.market_code] || r.market_code, storeName: r.store_name,
        purchasedAt: r.purchased_at, totalKrw: r.total_krw, itemCount: r.item_count,
        purchaseId: r.purchase_id, updatedAt: r.updated_at,
      })),
    });
  } catch (e) {
    // D1 스키마(receipt/receipt_line)가 아직 없을 때 — 화면이 깨지지 않게 준비 중으로 답한다.
    if (missingTable(e)) return json({ ok: true, setupNeeded: true, markets: MARKETS, receipts: [] });
    return fail(e);
  }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  try {
    await requireAccess(request, env);
    if (!env.DB) return fail(new Error('D1 binding missing'));
    let body = {};
    try { body = await request.json(); } catch (e) { throw new HttpError(400, 'JSON 본문이 필요합니다.'); }
    const action = String(body.action || 'save');
    if (action === 'parse') {
      const text = String((body && body.text) || '').slice(0, 20000);
      if (!text.trim()) throw new HttpError(400, '읽은 글자가 없습니다.');
      const draft = parseReceiptText(text);
      return json({ ok: true, draft, warnings: draft.warnings || [] });
    }
    if (action === 'save') return json({ ok: true, ...(await saveDraft(env, body)) });
    if (action === 'confirm') return json({ ok: true, ...(await confirmReceipt(env, body)) });
    throw new HttpError(400, '알 수 없는 action 입니다.');
  } catch (e) {
    if (missingTable(e)) return json({ ok: false, setupNeeded: true, error: '영수증 저장소 준비 중입니다(스키마 반영 대기).' }, { status: 503 });
    return fail(e);
  }
}

export async function onRequestDelete(context) {
  const { request, env } = context;
  try {
    await requireAccess(request, env);
    if (!env.DB) return fail(new Error('D1 binding missing'));
    const u = new URL(request.url);
    const id = u.searchParams.get('id') || '';
    if (!/^rcpt_[0-9a-f]{16}$/.test(id)) throw new HttpError(400, '영수증 ID 형식이 올바르지 않습니다.');
    const cur = await env.DB.prepare('SELECT status FROM receipt WHERE receipt_id = ?').bind(id).first();
    if (!cur) throw new HttpError(404, '영수증을 찾지 못했습니다.');
    if (cur.status === 'confirmed') throw new HttpError(409, '적재된 영수증은 버릴 수 없습니다.');
    await env.DB.prepare("UPDATE receipt SET status='discarded', updated_at=? WHERE receipt_id=?")
      .bind(nowIso(), id).run();
    return json({ ok: true, receiptId: id, status: 'discarded' });
  } catch (e) {
    if (missingTable(e)) return json({ ok: false, setupNeeded: true, error: '영수증 저장소 준비 중입니다(스키마 반영 대기).' }, { status: 503 });
    return fail(e);
  }
}
