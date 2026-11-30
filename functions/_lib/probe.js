// functions/_lib/probe.js — 붙여넣은 상품 URL 에서 이름·사진·현재가를 읽어 본다(최선 노력).
//
// 왜 필요한가: URL 만으로 추적을 추가하려면 상품명이 있어야 한다. 사용자가 이미 산 상품이면
// D1 offer 로 바로 찾지만, 새 상품은 아무 데도 없다. 서버에서 한 번 읽어 보고, 막히면
// 화면이 이름·가격을 물어보는 2번째 단계로 넘어간다(추측으로 채우지 않는다).
//
// 안전: 남의 사이트에 GET 1회·4초 제한. 실패는 오류가 아니라 null 이다.
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';

function pick(html, re) {
  const m = html.match(re);
  return m ? m[1] : null;
}

function decode(s) {
  if (!s) return null;
  return String(s)
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ').trim() || null;
}

function priceOf(html) {
  const raw = pick(html, /property=["']product:price:amount["'][^>]*content=["']([\d.,]+)/i)
    || pick(html, /content=["']([\d.,]+)["'][^>]*property=["']product:price:amount/i)
    || pick(html, /itemprop=["']price["'][^>]*content=["']([\d.,]+)/i)
    || pick(html, /"price"\s*:\s*"?(\d{2,9})/i)
    || pick(html, /"salePrice"\s*:\s*(\d{2,9})/i);
  if (!raw) return null;
  const n = Number(String(raw).replace(/[^\d]/g, ''));
  return isFinite(n) && n > 0 ? n : null;
}

export async function probeProduct(rawUrl) {
  const url = String(rawUrl || '');
  if (!/^https?:\/\//i.test(url)) return { ok: false, reason: 'bad_url' };
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 4000);
  try {
    const res = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: ctl.signal,
      headers: { 'User-Agent': UA, 'Accept-Language': 'ko-KR,ko;q=0.9', Accept: 'text/html,application/xhtml+xml' },
    });
    if (!res.ok) return { ok: false, reason: 'http_' + res.status };
    const type = res.headers.get('content-type') || '';
    if (!/text\/html|application\/xhtml/.test(type)) return { ok: false, reason: 'not_html' };
    const html = (await res.text()).slice(0, 400000);
    const name = decode(pick(html, /property=["']og:title["'][^>]*content=["']([^"']+)/i))
      || decode(pick(html, /<title[^>]*>([^<]+)/i));
    const image = pick(html, /property=["']og:image["'][^>]*content=["']([^"']+)/i) || null;
    const price = priceOf(html);
    if (!name && !price) return { ok: false, reason: 'no_metadata' };
    return { ok: true, name, image, price, fetchedAt: new Date().toISOString() };
  } catch (e) {
    return { ok: false, reason: e && e.name === 'AbortError' ? 'timeout' : 'fetch_failed' };
  } finally {
    clearTimeout(timer);
  }
}
