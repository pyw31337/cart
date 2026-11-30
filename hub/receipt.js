/* / (허브) — 오프라인 영수증 탭 (Phase 3 → Phase 4 이식)
   사진 업로드 → 브라우저 안 OCR → 초안 확인·수정 → 원장(purchase/purchase_line) 적재.
   OCR 은 WASM(Tesseract.js)으로 기기 안에서만 돌고, 원본은 확인 전까지 서버로 보내지 않는다.
   OS 기본 UI(alert·confirm·select)를 쓰지 않는다 — LC.toast·커스텀 칩만 쓴다. */
(function () {
  "use strict";
  var LC = window.LC;
  var API = "/api/private/receipts";
  var OCR_CDN = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";

  var state = { list: [], markets: {}, file: null, dataUrl: null, ocrText: "", receiptId: null, busy: false };

  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return LC.esc ? LC.esc(s) : String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  }); }
  function won(n) { return n == null ? "—" : (LC.num ? LC.num(n) + "원" : Number(n).toLocaleString("ko-KR") + "원"); }

  function api(params, opts) {
    var u = new URL(API, location.origin);
    Object.keys(params || {}).forEach(function (k) {
      if (params[k] !== "" && params[k] != null) u.searchParams.set(k, params[k]);
    });
    var o = opts || {};
    return fetch(u.toString(), {
      method: o.method || "GET",
      credentials: "include",
      headers: o.body ? { "Content-Type": "application/json", Accept: "application/json" } : { Accept: "application/json" },
      body: o.body ? JSON.stringify(o.body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (b) {
        if (!r.ok) {
          var e = new Error((b && b.error) || ("HTTP " + r.status));
          e.status = r.status; e.body = b;
          throw e;
        }
        return b;
      });
    });
  }

  /* ---------------------------------------------------------------- 목록 */
  function renderList() {
    var box = $("rcpList");
    if (!box) return;
    if (!state.list.length) {
      box.innerHTML = '<div class="rcp-empty">아직 올린 영수증이 없습니다. 아래에서 사진을 고르면 됩니다.</div>';
      return;
    }
    box.innerHTML = state.list.map(function (r) {
      var badge = r.status === "draft" ? '<span class="rcp-badge draft">초안</span>'
        : '<span class="rcp-badge ok">적재됨</span>';
      return '<button type="button" class="rcp-item" data-rcp-open="' + esc(r.receiptId) + '">' +
        '<span class="rcp-item-main"><b>' + esc(r.storeName || r.market) + '</b>' + badge + '</span>' +
        '<span class="rcp-item-sub">' + esc(r.purchasedAt || "") + ' · ' + (r.itemCount || 0) + '줄 · ' + won(r.totalKrw) + '</span>' +
        '</button>';
    }).join("");
    box.querySelectorAll("[data-rcp-open]").forEach(function (b) {
      b.addEventListener("click", function () { openReceipt(b.dataset.rcpOpen); });
    });
  }

  function loadList() {
    return api().then(function (b) {
      state.list = b.receipts || [];
      state.markets = b.markets || {};
      if (b.setupNeeded && $("rcpList")) {
        $("rcpList").innerHTML = '<div class="rcp-empty">영수증 저장소를 준비 중입니다 — 원격 D1 스키마 반영(12-01 09:00 이후) 뒤에 쓸 수 있습니다.</div>';
      } else {
        renderList();
      }
      renderMarketChips();
    }).catch(function (e) {
      LC.toast("영수증 목록을 불러오지 못했습니다: " + e.message);
    });
  }

  function openReceipt(id) {
    api({ id: id }).then(function (b) {
      var r = b.receipt;
      state.receiptId = r.receiptId;
      state.ocrText = "";
      fillForm({
        marketCode: r.marketCode, storeName: r.storeName, purchasedAt: r.purchasedAt,
        totalKrw: r.totalKrw, lines: r.lines, ocrEngine: r.ocrEngine
      });
      if (r.hasImage) $("rcpPreview").innerHTML = '<img alt="영수증 원본" src="' + API + '?image=' + encodeURIComponent(r.receiptId) + '">';
      else $("rcpPreview").innerHTML = "";
      $("rcpStatus").textContent = r.status === "confirmed"
        ? "이미 원장에 들어간 영수증입니다 · " + (r.purchaseId || "")
        : "초안을 불러왔습니다. 확인 후 적재하세요.";
      $("rcpConfirm").disabled = r.status === "confirmed";
      $("rcpSave").disabled = r.status === "confirmed";
      $("rcpDiscard").disabled = r.status === "confirmed";
    }).catch(function (e) { LC.toast(e.message); });
  }

  /* ---------------------------------------------------------------- 폼 */
  function renderMarketChips() {
    var box = $("rcpMarkets");
    if (!box) return;
    var sel = state.marketCode || "";
    box.innerHTML = Object.keys(state.markets).map(function (code) {
      return '<button type="button" role="radio" aria-checked="' + (code === sel ? "true" : "false") + '"' +
        ' data-market="' + esc(code) + '">' + esc(state.markets[code]) + "</button>";
    }).join("");
    box.querySelectorAll("[data-market]").forEach(function (b) {
      b.addEventListener("click", function () {
        state.marketCode = b.dataset.market;
        renderMarketChips();
      });
    });
  }

  function lineRow(l, i) {
    return '<tr data-line="' + i + '">' +
      '<td><input class="rcp-in" data-f="name" value="' + esc(l.name || "") + '" aria-label="상품명" /></td>' +
      '<td><input class="rcp-in num" data-f="qty" inputmode="numeric" value="' + esc(l.qty == null ? 1 : l.qty) + '" aria-label="수량" /></td>' +
      '<td><input class="rcp-in num" data-f="unitKrw" inputmode="numeric" value="' + esc(l.unitKrw == null ? "" : l.unitKrw) + '" placeholder="—" aria-label="단가" /></td>' +
      '<td><input class="rcp-in num" data-f="paidKrw" inputmode="numeric" value="' + esc(l.paidKrw == null ? "" : l.paidKrw) + '" aria-label="금액" /></td>' +
      '<td><button type="button" class="rcp-del" data-del="' + i + '" aria-label="줄 삭제">×</button></td>' +
      "</tr>";
  }

  function renderLines() {
    var body = $("rcpLines");
    if (!body) return;
    body.innerHTML = state.lines.map(lineRow).join("");
    body.querySelectorAll("[data-f]").forEach(function (inp) {
      inp.addEventListener("input", function () {
        var tr = inp.closest("tr");
        var i = +tr.getAttribute("data-line");
        var f = inp.dataset.f;
        var v = inp.value;
        state.lines[i][f] = f === "name" ? v : (v === "" ? null : parseInt(String(v).replace(/[^\d-]/g, ""), 10));
        updateSum();
      });
    });
    body.querySelectorAll("[data-del]").forEach(function (b) {
      b.addEventListener("click", function () {
        state.lines.splice(+b.dataset.del, 1);
        renderLines();
        updateSum();
      });
    });
  }

  function updateSum() {
    var sum = state.lines.reduce(function (s, l) { return s + (Number(l.paidKrw) || 0); }, 0);
    var total = Number(state.totalKrw) || 0;
    var el = $("rcpSum");
    if (!el) return;
    var diff = sum - total;
    el.textContent = "줄 합계 " + won(sum) + (total ? " · 합계 " + won(total) + (Math.abs(diff) > 0 ? " (차 " + won(diff) + ")" : "") : "");
    el.className = "rcp-sum" + (total && Math.abs(diff) > Math.max(1000, total * 0.02) ? " warn" : "");
  }

  function fillForm(d) {
    state.lines = (d.lines || []).map(function (l) {
      return { name: l.name, qty: l.qty == null ? 1 : l.qty, unitKrw: l.unitKrw, paidKrw: l.paidKrw, isDiscount: !!l.isDiscount };
    });
    state.marketCode = d.marketCode || state.marketCode || "";
    state.storeName = d.storeName || "";
    state.purchasedAt = d.purchasedAt || "";
    state.totalKrw = d.totalKrw;
    if ($("rcpStore")) $("rcpStore").value = state.storeName;
    if ($("rcpDate")) $("rcpDate").value = state.purchasedAt;
    if ($("rcpTotal")) $("rcpTotal").value = d.totalKrw == null ? "" : d.totalKrw;
    if ($("rcpEngine")) $("rcpEngine").textContent = d.ocrEngine && d.ocrEngine !== "manual" ? "OCR " + d.ocrEngine : "직접 입력";
    renderMarketChips();
    renderLines();
    updateSum();
  }

  function collect() {
    return {
      receiptId: state.receiptId || undefined,
      draft: {
        marketCode: state.marketCode,
        storeName: state.storeName,
        purchasedAt: state.purchasedAt,
        totalKrw: state.totalKrw,
        ocrEngine: state.ocrEngine || "manual",
        ocrText: state.ocrText || null,
        lines: state.lines
      },
      image: state.dataUrl ? { mime: state.imageMime || "image/jpeg", data: state.dataUrl } : null
    };
  }

  /* ---------------------------------------------------------------- OCR */
  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement("script");
      s.src = src; s.async = true;
      s.onload = res; s.onerror = function () { rej(new Error("OCR 엔진을 불러오지 못했습니다.")); };
      document.head.appendChild(s);
    });
  }

  function shrink(file, maxSide) {
    return new Promise(function (res, rej) {
      var img = new Image();
      var url = URL.createObjectURL(file);
      img.onload = function () {
        var scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        var c = document.createElement("canvas");
        c.width = Math.round(img.width * scale);
        c.height = Math.round(img.height * scale);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        res({ dataUrl: c.toDataURL("image/jpeg", 0.82), w: c.width, h: c.height });
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error("이미지를 읽지 못했습니다.")); };
      img.src = url;
    });
  }

  function ocrFile(shrunken) {
    var go = function () {
      if (!window.Tesseract || !window.Tesseract.recognize) throw new Error("OCR 엔진이 없습니다.");
      return window.Tesseract.recognize(shrunken.dataUrl, "kor", {
        logger: function (m) {
          if (m && m.status === "recognizing text" && $("rcpOcrState")) {
            $("rcpOcrState").textContent = "글자 읽는 중 " + Math.round((m.progress || 0) * 100) + "%";
          }
        }
      });
    };
    return Promise.resolve()
      .then(function () { if (window.Tesseract) return null; return loadScript(OCR_CDN); })
      .then(go)
      .then(function (r) {
        var text = (r && r.data && r.data.text) || "";
        return { text: text, confidence: r && r.data && r.data.confidence ? Math.round(r.data.confidence) : null };
      });
  }

  function onPick(e) {
    var file = e.target.files && e.target.files[0];
    if (!file) return;
    state.file = file;
    state.receiptId = null;
    $("rcpOcrState").textContent = "사진 준비 중…";
    shrink(file, 1600).catch(function () { return { dataUrl: null }; }).then(function (sh) {
      state.dataUrl = sh.dataUrl;
      state.imageMime = "image/jpeg";
      $("rcpPreview").innerHTML = sh.dataUrl ? '<img alt="영수증 미리보기" src="' + sh.dataUrl + '">' : "";
      if (!sh.dataUrl) { $("rcpOcrState").textContent = "미리보기를 만들지 못했습니다."; return; }
      $("rcpOcrState").textContent = "글자 읽는 중…";
      return ocrFile(sh).then(function (r) {
        state.ocrText = r.text || "";
        state.ocrEngine = "tesseract-js";
        $("rcpOcrState").textContent = "읽음 · 신뢰도 " + (r.confidence == null ? "—" : r.confidence + "%");
        // 파싱은 서버(receipt-core)에서 한 번만 한다 — 브라우저와 서버가 다른 규칙을 갖지 않도록.
        return api({}, { method: "POST", body: { action: "parse", text: state.ocrText } })
          .then(function (b) {
            var parsed = b.draft || {};
            fillForm({
              marketCode: parsed.marketCode || state.marketCode, storeName: parsed.storeName,
              purchasedAt: parsed.purchasedAt, totalKrw: parsed.totalKrw,
              lines: parsed.lines || [], ocrEngine: "tesseract-js"
            });
            var warn = (parsed.warnings || []).concat(b.warnings || []);
            $("rcpStatus").textContent = warn.length ? warn.join(" ") : "사진에서 읽은 값을 확인해 주세요.";
          });
      }).catch(function (err) {
        state.ocrEngine = "manual";
        $("rcpOcrState").textContent = "자동 인식 실패 — 직접 입력하세요. (" + err.message + ")";
      });
    });
  }

  /* ---------------------------------------------------------------- 저장/적재 */
  function save() {
    if (state.busy) return;
    state.busy = true;
    $("rcpSave").disabled = true;
    api({}, { method: "POST", body: Object.assign({ action: "save" }, collect()) })
      .then(function (b) {
        state.receiptId = b.receiptId;
        $("rcpStatus").textContent = "초안을 저장했습니다." + ((b.warnings || []).length ? " " + b.warnings.join(" ") : "");
        LC.toast("초안 저장");
        return loadList();
      })
      .catch(function (e) { LC.toast(e.message); })
      .finally(function () { state.busy = false; $("rcpSave").disabled = false; });
  }

  function confirmLoad() {
    if (state.busy) return;
    state.busy = true;
    $("rcpConfirm").disabled = true;
    var body = Object.assign({ action: "confirm" }, collect());
    api({}, { method: "POST", body: body })
      .then(function (b) {
        state.receiptId = b.receiptId;
        $("rcpStatus").textContent = b.already
          ? "이미 적재된 영수증입니다."
          : "원장에 넣었습니다 · " + b.lineCount + "줄 · " + won(b.totalKrw);
        LC.toast(b.already ? "이미 적재됨" : "원장 적재 완료");
        $("rcpConfirm").disabled = true;
        $("rcpSave").disabled = true;
        fillForm({ marketCode: state.marketCode, storeName: state.storeName, purchasedAt: state.purchasedAt,
          totalKrw: state.totalKrw, lines: state.lines, ocrEngine: state.ocrEngine });
        return loadList();
      })
      .catch(function (e) { LC.toast(e.message); })
      .finally(function () { state.busy = false; });
  }

  function discard() {
    if (!state.receiptId) { reset(); return; }
    api({ id: state.receiptId }, { method: "DELETE" })
      .then(function () { LC.toast("버렸습니다"); reset(); return loadList(); })
      .catch(function (e) { LC.toast(e.message); });
  }

  function reset() {
    state.receiptId = null; state.file = null; state.dataUrl = null; state.ocrText = ""; state.ocrEngine = "manual";
    fillForm({ marketCode: "", storeName: "", purchasedAt: "", totalKrw: null, lines: [] });
    $("rcpPreview").innerHTML = "";
    $("rcpStatus").textContent = "";
    $("rcpOcrState").textContent = "";
    $("rcpConfirm").disabled = false;
    $("rcpSave").disabled = false;
    $("rcpDiscard").disabled = false;
  }

  function bind() {
    if (state.bound) return;
    state.bound = true;
    var file = $("rcpFile");
    if (file) file.addEventListener("change", onPick);
    var pick = $("rcpPick");
    if (pick) pick.addEventListener("click", function () { file && file.click(); });
    if ($("rcpSave")) $("rcpSave").addEventListener("click", save);
    if ($("rcpConfirm")) $("rcpConfirm").addEventListener("click", confirmLoad);
    if ($("rcpDiscard")) $("rcpDiscard").addEventListener("click", discard);
    if ($("rcpAddLine")) $("rcpAddLine").addEventListener("click", function () {
      state.lines.push({ name: "", qty: 1, unitKrw: null, paidKrw: null });
      renderLines();
    });
    ["rcpStore", "rcpDate", "rcpTotal"].forEach(function (id) {
      var el = $(id);
      if (el) el.addEventListener("input", function () {
        if (id === "rcpStore") state.storeName = el.value;
        if (id === "rcpDate") state.purchasedAt = el.value;
        if (id === "rcpTotal") state.totalKrw = el.value === "" ? null : parseInt(String(el.value).replace(/[^\d]/g, ""), 10);
        if (id === "rcpTotal") updateSum();
      });
    });
    var today = $("rcpToday");
    if (today) today.addEventListener("click", function () {
      var d = new Date(Date.now() + 9 * 3600e3);
      state.purchasedAt = d.toISOString().slice(0, 10);
      if ($("rcpDate")) $("rcpDate").value = state.purchasedAt;
    });
  }

  function boot() {
    if (!state.lines) { state.lines = []; }
    bind();
    if (!state.loaded) {
      state.loaded = true;
      loadList();
      renderLines();
      updateSum();
    }
  }

  window.LCReceipt = { boot: boot };
})();
