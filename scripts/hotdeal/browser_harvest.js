#!/usr/bin/env node
// scripts/hotdeal/browser_harvest.js — 브라우저 세션(한국 exit)에서 핫딜 목록을 뽑는 스크립트.
//
// 왜 브라우저인가(2026-12-08 실측)
//   · 퀘이사존: 클라우드·아이맥 curl 모두 Cloudflare 확인(403). 브라우저로 열면 33행이 렌더된다.
//   · 번개장터: SPA 라 서버 HTML 에 목록이 없고, 내부 검색 API 는 policyKey 가 필요하다.
//
// 쓰는 법(스크립트 엔진의 브라우저 자동화에서, 페이지를 연 뒤):
//   const rows = <이 파일의 extractQuasarzone()> 를 browser_evaluate 로 실행
//   → 결과 JSON 을 data/hotdeals/harvest/quasarzone-YYYYMMDD-HHMM.json 으로 저장
//   번개장터는 extractBunjang() 를 /keywords/<검색어> 페이지에서 실행해
//   data/hotdeals/harvest/bunjang-<slug>-YYYYMMDD-HHMM.json 으로 저장한다.
//
// 이 파일은 브라우저에서 실행되는 함수 본문만 담는다(노드에서 require 하지 않는다).

function extractQuasarzone() {
  const rows = [...document.querySelectorAll('.v2-list-row--hotdeal')];
  const out = rows.map((r) => {
    const a = r.querySelector('a.subject-link');
    const priceEl = r.querySelector('.v2-list-row__price');
    const shipText = [...r.querySelectorAll('.v2-list-row__ship')].map((s) => s.textContent.trim()).join(' ');
    const priceTxt = priceEl ? priceEl.textContent.replace(/[^0-9]/g, '') : '';
    const cat = r.querySelector('.v2-badge');
    const nick = r.querySelector('.user-nick-text');
    const meta = [...r.querySelectorAll('.v2-list-row__meta-group span')].map((s) => s.textContent.trim());
    const ago = meta.find((t) => /(분|시간|일) 전|^\d{2}\.\d{2}/.test(t)) || null;
    const id = r.getAttribute('data-qc-id');
    return {
      id,
      title: a ? a.textContent.trim() : null,
      url: a ? new URL(a.getAttribute('href'), location.origin).href : null,
      category: cat ? cat.textContent.trim() : null,
      price: priceTxt ? Number(priceTxt) : null,
      shippingFree: /무료|0/.test(shipText),
      author: nick ? nick.textContent.trim() : null,
      postedText: ago,
      image: r.getAttribute('data-preview') || null,
      ended: /종료/.test(r.textContent),
    };
  });
  return { source: 'quasarzone', harvestedAt: new Date().toISOString(), listings: out.filter((x) => x.id && x.title) };
}

function extractBunjang() {
  const cards = [...document.querySelectorAll('a[href*="/products/"]')];
  const rows = cards.map((a) => {
    const txt = a.textContent.replace(/\s+/g, ' ').trim();
    const m = txt.match(/([0-9,]+)\s*원/);
    const price = m ? Number(m[1].replace(/,/g, '')) : null;
    const title = txt.replace(/^찜하기\s*/, '').replace(/^AD\s*/, '').replace(/[0-9,]+\s*원/, '').replace(/\d+(분|시간|일) 전.*$/, '').trim();
    const href = a.getAttribute('href') || '';
    const id = (href.match(/\/products\/(\d+)/) || [])[1] || null;
    const img = a.querySelector('img');
    return {
      id,
      title: title.slice(0, 120),
      url: href.startsWith('http') ? href : location.origin + href,
      price,
      postedAt: null,
      postedText: (txt.match(/\d+(분|시간|일) 전/) || [])[0] || null,
      region: null,
      image: img ? (img.currentSrc || img.src) : null,
      ad: /^ad\b/i.test(txt),
    };
  }).filter((x) => x.id && x.title && !x.ad);
  return { source: 'bunjang', harvestedAt: new Date().toISOString(), listings: rows };
}

if (typeof module !== 'undefined') module.exports = { extractQuasarzone, extractBunjang };
