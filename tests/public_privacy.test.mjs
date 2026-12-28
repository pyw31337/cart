import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanPublicData, scanData, isPersonalKey } from '../scripts/strip_public_purchase_history.mjs';

test('tracker 개인 집계는 제거되고 공개 시장 정보는 남는다', () => {
const item = { id: 1, title: 'x', count: 3, cycleDays: 10, nextDate: '2026-01-01', avgPrice: 100, minPrice: 90, maxPrice: 110, lastPrice: 95, lastDate: '2025-12-01', targetPrice: 80, purchaseDates: ['2025-12-01'], livePrice: 120, history: [{ date: '2025-12-01', price: 95, note: '구매' }, { date: '2026-12-01', price: 120, note: '라이브' }] };
const out = cleanPublicData(item, 'data.json');
assert.deepEqual(Object.keys(out).sort(), ['history', 'id', 'livePrice', 'title']);
assert.equal(out.history.length, 1);
});

test('반복구매·개인평균 파생 필드는 패턴으로 거부된다', () => {
for (const k of ['rebuy', 'purchase_count', 'last_purchase', 'cycle_days', 'next', 'target', 'myUnitAvg', 'unitAvg', 'belowAvg', 'savePct', 'price_history']) {
assert.equal(isPersonalKey(k, 'data/catalog.json'), true, k);
}
});

test('allowlist에 없는 새 키는 기본 거부된다', () => {
const v = [];
scanData({ id: 1, brandNewPersonalField: 1 }, 'data/catalog.json', v);
assert.equal(v.length, 1);
assert.match(v[0], /allowlist/);
});

test('공개 키만 있으면 검사를 통과한다', () => {
const v = [];
scanData({ id: 1, title: 'x', price: 100, url: 'https://example.com' }, 'data/catalog.json', v);
assert.deepEqual(v, []);
});
