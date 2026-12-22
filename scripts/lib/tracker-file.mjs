// scripts/lib/tracker-file.mjs — 트래커 data.json 위치를 한 곳에서 정한다 (2026-12-23)
//
// 09:00 가격 확인 작업이 옛 체크아웃(/workspace/coupang-price-tracker)에서 이 저장소로 옮겨 온다.
// 옛 경로를 고정해 읽으면 옮긴 뒤 알림이 멈춘 가격으로 판정한다. 두 파일 중 확인일(liveDate)이
// 더 최근인 쪽을 쓰고, 같으면 이 저장소 파일을 쓴다.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const TRACKER_CANDIDATES = [path.join(REPO, 'data.json'), '/workspace/coupang-price-tracker/data.json'];

function latestDay(file) {
  try {
    const list = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(list) || !list.length) return null;
    return list.reduce((m, x) => { const d = String(x.liveDate || '').slice(0, 10); return d > m ? d : m; }, '');
  } catch { return null; }
}

export function trackerFile(candidates = TRACKER_CANDIDATES) {
  let best = null;
  for (const file of candidates) {
    const day = latestDay(file);
    if (day !== null && (!best || day > best.day)) best = { file, day };
  }
  return best ? best.file : candidates[0];
}
