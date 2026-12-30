// 렛츠카트 쇼핑 도우미 위젯 — 상품 상세 페이지에서 내 구매 기록·다나와 스펙·해외직구 가격을 함께 보여 준다.
// 주문·메일 원문은 브라우저 밖으로 나가지 않는다(로컬-퍼스트). 공개 카탈로그 조회는 공개 상품 정보만 읽는다.
(() => {
  if (document.getElementById('letsbuy-widget')) return;
  // 표시 정제 — assets/product-name.js 와 같은 규칙(엔티티 해석 · 공백 한 칸). 위젯은 content script 라 따로 둔다.
  const cleanName = (s) => String(s == null ? '' : s)
    .replace(/&(amp|lt|gt|quot|apos|nbsp);/gi, (m, c) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }[c.toLowerCase()]))
    .replace(/\s+/g, ' ').trim();
  const escHtml = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const host = location.hostname;
  const path = location.pathname;

  // 1. 주문목록, 장바구니, 결제, 로그인, 오류 화면에서는 실행하지 않는다
  if (/(?:purchase|order|cart|checkout|login|member|error|signin)/i.test(path + location.search)) return;

  // 2. 실제 상품 상세 페이지(PDP)에서만 동작한다
  const isGmarketProd = /gmarket\.co\.kr$/.test(host) && /\/item/i.test(path);
  const isNaverProd = /(?:shopping\.naver\.com|smartstore\.naver\.com)$/.test(host) && (/\/products\//.test(path) || /\/detail\//.test(path));
  if (!isGmarketProd && !isNaverProd) return;

  // 3. 에러 문구나 시스템 텍스트는 상품명에서 배제한다
  const titleEl = document.querySelector('h1.prod-buy-header__title, h1.itemtit, h2.product_title, .itemtit, h1');
  const title = (titleEl?.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 100);
  if (!title || title.length < 4) return;
  if (/(?:301|403|404|500|moved permanently|cloudfront|access denied|오류|로그인|장바구니|주문내역|구매목록)/i.test(title)) return;

  chrome.runtime.sendMessage({ type: 'lookup', name: title }, res => {
    if (chrome.runtime.lastError || !res) return;
    const el = document.createElement('div');
    el.id = 'letsbuy-widget';
    el.innerHTML = `
      <style>
        #letsbuy-widget {
          position: fixed; bottom: 24px; right: 24px; z-index: 999990;
          width: 284px; background: #ffffff; border-radius: 18px;
          box-shadow: 0 10px 36px rgba(10,28,56,.16), 0 2px 8px rgba(10,28,56,.06);
          font-family: -apple-system, BlinkMacSystemFont, "Pretendard", system-ui, sans-serif;
          overflow: hidden; border: 1px solid #e9ecef;
          transition: transform .2s ease, opacity .2s ease;
        }
        #letsbuy-widget .hd {
          display: flex; align-items: center; padding: 12px 16px 10px;
          background: linear-gradient(135deg, #1B64DA 0%, #3182F6 100%);
          color: #fff;
        }
        #letsbuy-widget .hd b { font-size: 13px; font-weight: 700; letter-spacing: -.2px; }
        #letsbuy-widget .hd .tag {
          font-size: 12px; background: rgba(255,255,255,.18); padding: 2px 7px;
          border-radius: 999px; margin-left: 8px; font-weight: 500;
        }
        #letsbuy-widget .close {
          margin-left: auto; width: 22px; height: 22px; border-radius: 50%;
          background: rgba(255,255,255,.18); display: grid; place-items: center;
          cursor: pointer; font-size: 14px; line-height: 1; transition: background .15s;
        }
        #letsbuy-widget .close:hover { background: rgba(255,255,255,.3); }
        #letsbuy-widget .bd { padding: 13px 16px 15px; }
        #letsbuy-widget .hist {
          font-size: 13px; line-height: 1.45; color: #1e293b; margin-bottom: 12px;
          padding: 8px 10px; background: #f8fafc; border-radius: 10px; border-left: 3px solid #3b82f6;
        }
        #letsbuy-widget .hist b { color: #0f172a; }
        #letsbuy-widget .sec { font-size: 12px; font-weight: 700; color: #475569; margin: 10px 0 8px; }
        #letsbuy-widget .btns { display: flex; gap: 6px; }
        #letsbuy-widget .btns a {
          flex: 1; text-align: center; padding: 8px 0; border-radius: 9px;
          font-size: 12px; font-weight: 700; text-decoration: none; color: #fff;
          transition: opacity .15s, transform .1s;
        }
        #letsbuy-widget .btns a:hover { opacity: .9; transform: translateY(-1px); }
        #letsbuy-widget .ali { background: #FF4747; }
        #letsbuy-widget .temu { background: #FB7701; }
        #letsbuy-widget .amz { background: #FF9900; color: #111 !important; }
        #letsbuy-widget .more {
          display: block; margin-top: 11px; text-align: center;
          color: #2563eb; font-size: 12px; font-weight: 600; text-decoration: none;
        }
        #letsbuy-widget .more:hover { text-decoration: underline; }
      </style>
      <div class="hd">
        <b>렛츠카트</b>
        <span class="tag">구매 비서</span>
        <div class="close" onclick="this.closest('#letsbuy-widget').remove()">×</div>
      </div>
      <div class="bd">
        <div class="hist">
          ${res?.found
            ? `이전에 구매한 품목이에요 · <b>${res.count}회</b><br><span style="color:#64748b;font-size:12px">마지막 결제 ${res.lastPrice ? Number(res.lastPrice).toLocaleString() + '원' : ''}</span>`
            : '<span style="color:#64748b;font-size:12px">수집된 이전 구매 기록에는 없는 상품이에요</span>'}
        </div>
        ${res?.catalog ? `<div class="sec">다나와 스펙</div>
        <div class="hist" style="border-left-color:#3182F6">
          ${res.catalog.danawaName ? `<span style="color:#64748b;font-size:12px">${escHtml(cleanName(res.catalog.danawaName))}</span><br>` : ''}
          ${res.catalog.rating ? `★ ${Number(res.catalog.rating).toFixed(1)}${res.catalog.reviews ? ' · 후기 ' + Number(res.catalog.reviews).toLocaleString() : ''}` : ''}
          ${res.catalog.price ? ` · 최저 ${Number(res.catalog.price).toLocaleString()}원` : ''}
          ${res.catalog.pcode ? `<br><a href="${res.catalog.pcode}" target="_blank" rel="noopener" style="color:#1B64DA;font-size:12px;font-weight:700">다나와에서 스펙 보기</a>` : ''}
        </div>` : ''}
        <div class="sec">해외직구 더 싸게?</div>
        <div class="btns">
          <a class="ali" href="https://www.aliexpress.com/wholesale?SearchText=${encodeURIComponent(title)}" target="_blank" rel="noopener">알리</a>
          <a class="temu" href="https://www.temu.com/search_result.html?search_key=${encodeURIComponent(title)}" target="_blank" rel="noopener">테무</a>
          <a class="amz" href="https://www.amazon.com/s?k=${encodeURIComponent(title)}" target="_blank" rel="noopener">아마존</a>
        </div>
        <a class="more" href="https://letscart.pages.dev/local/#records" target="_blank" rel="noopener">내 구매 기록 전체 보기 →</a>
      </div>
    `;
    document.body.appendChild(el);
  });
})();
