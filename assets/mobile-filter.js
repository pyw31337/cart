/* 렛츠카트 모바일 1줄 접힘 필터 + 백드롭 바텀시트 (<= 767px)
   기존 데스크톱 칩/버튼을 클릭해 상태를 동기화하므로 URL·정렬·필터 로직을 그대로 유지한다. */
(function () {
  "use strict";

  var CHEV_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"></polyline></svg>';

  var backdrop = null;
  var titleEl = null;
  var listEl = null;
  var lastTrigger = null;

  function ensureSheet() {
    if (backdrop) return;
    backdrop = document.createElement("div");
    backdrop.className = "lc-mf-backdrop";
    backdrop.id = "lcMobSheet";
    backdrop.setAttribute("aria-hidden", "true");
    backdrop.innerHTML =
      '<div class="lc-mf-sheet" role="dialog" aria-modal="true" aria-labelledby="lcMobSheetTitle">' +
        '<div class="lc-mf-handle" aria-hidden="true"></div>' +
        '<div class="lc-mf-head">' +
          '<h2 class="lc-mf-title" id="lcMobSheetTitle">필터 선택</h2>' +
          '<button type="button" class="lc-mf-close" aria-label="닫기">×</button>' +
        '</div>' +
        '<div class="lc-mf-list" id="lcMobSheetList"></div>' +
      '</div>';
    document.body.appendChild(backdrop);
    titleEl = backdrop.querySelector("#lcMobSheetTitle");
    listEl = backdrop.querySelector("#lcMobSheetList");

    backdrop.addEventListener("click", function (e) {
      if (e.target === backdrop || e.target.closest(".lc-mf-close")) closeSheet();
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && backdrop.classList.contains("is-open")) closeSheet();
    });
  }

  function closeSheet() {
    if (!backdrop) return;
    backdrop.classList.remove("is-open");
    backdrop.setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";
    if (lastTrigger && lastTrigger.focus) {
      try { lastTrigger.focus(); } catch (e) {}
    }
    lastTrigger = null;
  }

  function formatCount(raw) {
    if (raw === null || raw === undefined) return "";
    var s = String(raw).trim();
    if (!s) return "";
    if (/^\d+$/.test(s)) return Number(s).toLocaleString("ko-KR");
    return s;
  }

  function openSheet(title, options, triggerBtn) {
    ensureSheet();
    lastTrigger = triggerBtn || null;
    titleEl.textContent = title;
    listEl.innerHTML = "";
    options.forEach(function (opt) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "lc-mf-opt" + (opt.selected ? " is-selected" : "");
      btn.setAttribute("aria-pressed", opt.selected ? "true" : "false");

      var main = document.createElement("span");
      main.className = "lc-mf-opt-main";
      main.textContent = opt.label;
      btn.appendChild(main);

      var right = document.createElement("span");
      right.className = "lc-mf-opt-right";
      var formattedCnt = formatCount(opt.count);
      if (formattedCnt !== "") {
        var cnt = document.createElement("span");
        cnt.className = "lc-mf-cnt";
        cnt.textContent = formattedCnt;
        right.appendChild(cnt);
      }
      if (opt.selected) {
        var chk = document.createElement("span");
        chk.className = "lc-mf-check";
        chk.setAttribute("aria-hidden", "true");
        chk.textContent = "✓";
        right.appendChild(chk);
      }
      btn.appendChild(right);

      btn.addEventListener("click", function () {
        if (opt.el) opt.el.click();
        closeSheet();
      });
      listEl.appendChild(btn);
    });

    backdrop.classList.add("is-open");
    backdrop.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
    var sel = listEl.querySelector(".lc-mf-opt.is-selected");
    if (sel && sel.scrollIntoView) sel.scrollIntoView({ block: "nearest" });
  }

  function parseButtonText(btn) {
    var cntEl = btn.querySelector(".cnt, .n, .platform-count, .hd-cnt");
    var count = cntEl ? cntEl.textContent.trim() : "";
    if (count === "" && btn.hasAttribute("data-count")) {
      count = btn.getAttribute("data-count") || "";
    }
    var clone = btn.cloneNode(true);
    var c2 = clone.querySelector(".cnt, .n, .platform-count, .hd-cnt");
    if (c2) c2.remove();
    var label = clone.textContent.replace(/\s+/g, " ").trim();
    return { label: label, count: count };
  }

  function makeTrigger(cls) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = cls || "lc-mf-trigger";
    b.setAttribute("aria-haspopup", "dialog");
    b.innerHTML = '<span class="lc-mf-trigger-val"></span><span class="lc-mf-chev">' + CHEV_SVG + '</span>';
    return b;
  }

  function setTrigger(btn, text, active) {
    var v = btn.querySelector(".lc-mf-trigger-val");
    if (v && v.textContent !== text) v.textContent = text;
    var want = !!active;
    if (btn.classList.contains("is-active") !== want) btn.classList.toggle("is-active", want);
  }

  function readOptions(container, selector, isSelectedFn) {
    if (!container) return [];
    var btns = Array.prototype.slice.call(container.querySelectorAll(selector));
    return btns.map(function (el) {
      var parsed = parseButtonText(el);
      return {
        el: el,
        label: parsed.label,
        count: parsed.count,
        selected: !!isSelectedFn(el)
      };
    });
  }

  function bindCatalog() {
    var catbar = document.querySelector(".catbar");
    var l1Box = document.getElementById("l1");
    var l2Row = document.getElementById("l2row");
    var l2Box = document.getElementById("l2");
    var bRow = document.getElementById("brow");
    var bBox = document.getElementById("brands");
    if (!catbar || !l1Box) return;

    var bar = document.createElement("div");
    bar.className = "lc-mf-bar";
    bar.id = "lcMfCatalogBar";

    var tL1 = makeTrigger("lc-mf-trigger");
    var tL2 = makeTrigger("lc-mf-trigger");
    var tBr = makeTrigger("lc-mf-trigger");
    tL2.hidden = true;
    tBr.hidden = true;
    bar.appendChild(tL1);
    bar.appendChild(tL2);
    bar.appendChild(tBr);
    catbar.insertBefore(bar, catbar.firstChild);

    function isPressed(el) { return el.getAttribute("aria-pressed") === "true"; }

    function sync() {
      var l1Opts = readOptions(l1Box, ".chip2", isPressed);
      var l1Sel = l1Opts.find(function (o) { return o.selected; });
      var l1IsDefault = !l1Sel || !l1Sel.el.getAttribute("data-l1");
      setTrigger(tL1, l1IsDefault ? "모든 대분류" : l1Sel.label, !l1IsDefault);

      if (l2Row && !l2Row.hidden && l2Box) {
        var l2Opts = readOptions(l2Box, ".chip2", isPressed);
        var l2Sel = l2Opts.find(function (o) { return o.selected; });
        var l2IsDefault = !l2Sel || !l2Sel.el.getAttribute("data-group");
        tL2.hidden = l2Opts.length === 0;
        setTrigger(tL2, l2IsDefault ? (l2Sel ? l2Sel.label : "모든 소분류") : l2Sel.label, !l2IsDefault);
      } else {
        tL2.hidden = true;
      }

      if (bRow && !bRow.hidden && bBox) {
        var bOpts = readOptions(bBox, ".chip2", isPressed);
        var bSel = bOpts.find(function (o) { return o.selected; });
        var bIsDefault = !bSel || !bSel.el.getAttribute("data-brand");
        tBr.hidden = bOpts.length === 0;
        setTrigger(tBr, bIsDefault ? "모든 브랜드" : bSel.label, !bIsDefault);
      } else {
        tBr.hidden = true;
      }
    }

    tL1.addEventListener("click", function () {
      openSheet("대분류 선택", readOptions(l1Box, ".chip2", isPressed), tL1);
    });
    tL2.addEventListener("click", function () {
      openSheet("소분류 선택", readOptions(l2Box, ".chip2", isPressed), tL2);
    });
    tBr.addEventListener("click", function () {
      openSheet("브랜드 선택", readOptions(bBox, ".chip2", isPressed), tBr);
    });

    var mo = new MutationObserver(sync);
    mo.observe(l1Box, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-pressed"] });
    if (l2Box) mo.observe(l2Box, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-pressed"] });
    if (bBox) mo.observe(bBox, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-pressed"] });
    if (l2Row) mo.observe(l2Row, { attributes: true, attributeFilter: ["hidden"] });
    if (bRow) mo.observe(bRow, { attributes: true, attributeFilter: ["hidden"] });
    var qBtn = document.getElementById("qBtn");
    var qIn = document.getElementById("q");
    if (qBtn && qIn) {
      qBtn.addEventListener("click", function () {
        qIn.dispatchEvent(new Event("input", { bubbles: true }));
        qIn.blur();
      });
    }

    var sortDD = document.getElementById("sortDD");
    if (sortDD) {
      var sortTrigger = sortDD.querySelector(".dd-btn");
      if (sortTrigger) {
        sortTrigger.addEventListener("click", function (e) {
          if (window.innerWidth <= 767) {
            e.preventDefault();
            e.stopImmediatePropagation();
            sortDD.classList.remove("open");
            var items = Array.prototype.slice.call(sortDD.querySelectorAll(".dd-item")).map(function (el) {
              return {
                el: el,
                label: el.getAttribute("data-label") || el.textContent.trim(),
                count: "",
                selected: el.getAttribute("aria-checked") === "true"
              };
            });
            openSheet("정렬", items, sortTrigger);
          }
        }, true);
      }
    }

    sync();
  }

  function bindHotdeal() {
    var controls = document.querySelector(".hd-controls");
    var sortsBox = document.querySelector(".hd-sorts");
    var filters = document.querySelector(".hd-filters");
    var gBox = document.getElementById("hdGroups");
    var sBox = document.getElementById("hdSources");
    if (!controls || !filters) return;

    var sortBtn = makeTrigger("lc-mf-sort-btn");
    var listHead = document.querySelector(".hd-list-head");
    if (listHead) listHead.appendChild(sortBtn);
    else controls.appendChild(sortBtn);

    var hdQBtn = document.getElementById("hdQBtn");
    var hdQ = document.getElementById("hdQ");
    if (hdQBtn && hdQ) {
      hdQBtn.addEventListener("click", function () {
        hdQ.dispatchEvent(new Event("input", { bubbles: true }));
        hdQ.blur();
      });
    }

    var bar = document.createElement("div");
    bar.className = "lc-mf-bar";
    bar.id = "lcMfHotdealBar";
    var tGrp = makeTrigger("lc-mf-trigger");
    var tSrc = makeTrigger("lc-mf-trigger");
    bar.appendChild(tGrp);
    bar.appendChild(tSrc);
    filters.insertBefore(bar, filters.firstChild);

    function isPressed(el) { return el.getAttribute("aria-pressed") === "true"; }

    function sync() {
      var sortOpts = readOptions(sortsBox, ".hd-chip", isPressed);
      var sortSel = sortOpts.find(function (o) { return o.selected; }) || sortOpts[0];
      if (sortSel) {
        var sortIsDefault = sortSel.el.getAttribute("data-sort") === "new";
        setTrigger(sortBtn, sortSel.label, !sortIsDefault);
      }

      var gOpts = readOptions(gBox, "button", isPressed);
      var gSel = gOpts.find(function (o) { return o.selected; });
      var gIsDefault = !gSel || gSel.el.getAttribute("data-group") === "all" || gSel.label === "전체";
      setTrigger(tGrp, gIsDefault ? "모든 품목군" : gSel.label, !gIsDefault);

      var sOpts = readOptions(sBox, "button", isPressed);
      var sSel = sOpts.find(function (o) { return o.selected; });
      var sIsDefault = !sSel || sSel.el.getAttribute("data-source") === "all" || sSel.label === "출처 전체";
      setTrigger(tSrc, sIsDefault ? "모든 출처" : sSel.label, !sIsDefault);
    }

    sortBtn.addEventListener("click", function () {
      openSheet("정렬", readOptions(sortsBox, ".hd-chip", isPressed), sortBtn);
    });
    tGrp.addEventListener("click", function () {
      openSheet("품목군 선택", readOptions(gBox, "button", isPressed), tGrp);
    });
    tSrc.addEventListener("click", function () {
      openSheet("출처 선택", readOptions(sBox, "button", isPressed), tSrc);
    });

    var mo = new MutationObserver(sync);
    if (sortsBox) mo.observe(sortsBox, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-pressed"] });
    if (gBox) mo.observe(gBox, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-pressed"] });
    if (sBox) mo.observe(sBox, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-pressed"] });
    sync();
  }

  function bindTracker() {
    var platformBar = document.querySelector(".platform-bar");
    var pBox = document.getElementById("platformTabs");
    var toolbar = document.querySelector(".toolbar");
    var cBox = document.getElementById("chipsScroll");
    var searchWrap = toolbar ? toolbar.querySelector(".search-wrap") : null;
    var searchInput = document.getElementById("searchInput");
    var headerActions = document.querySelector(".header-actions");
    var addBtn = document.getElementById("btnOpenAdd");
    if (!platformBar || !pBox || !toolbar || !cBox) return;

    var searchRow = null;
    var desktopPlaceholder = searchInput ? searchInput.getAttribute("placeholder") || "" : "";
    if (searchWrap) {
      searchRow = document.createElement("div");
      searchRow.className = "lc-mf-search-row";
      toolbar.insertBefore(searchRow, searchWrap);
      searchRow.appendChild(searchWrap);
    }

    var mq = window.matchMedia ? window.matchMedia("(max-width: 767px)") : null;
    function syncResponsiveAddBtn() {
      var isMobile = mq ? mq.matches : window.innerWidth <= 767;
      if (addBtn && searchRow && headerActions) {
        if (isMobile) {
          if (addBtn.parentNode !== searchRow) searchRow.appendChild(addBtn);
        } else {
          if (addBtn.parentNode !== headerActions) headerActions.appendChild(addBtn);
        }
      }
      if (searchInput) {
        searchInput.setAttribute("placeholder", isMobile ? "상품·플랫폼 검색" : desktopPlaceholder);
      }
    }
    syncResponsiveAddBtn();
    if (mq) {
      if (mq.addEventListener) mq.addEventListener("change", syncResponsiveAddBtn);
      else if (mq.addListener) mq.addListener(syncResponsiveAddBtn);
    }

    var bar = document.createElement("div");
    bar.className = "lc-mf-bar";
    bar.id = "lcMfTrackerBar";
    var tPlat = makeTrigger("lc-mf-trigger");
    var tCat = makeTrigger("lc-mf-trigger");
    bar.appendChild(tPlat);
    bar.appendChild(tCat);
    toolbar.insertBefore(bar, toolbar.firstChild); /* 필터 행을 검색 행 위로 */

    function isActive(el) { return el.classList.contains("is-active"); }

    function sync() {
      var pOpts = readOptions(pBox, ".platform-tab", isActive);
      var pSel = pOpts.find(function (o) { return o.selected; });
      var pIsDefault = !pSel || pSel.el.getAttribute("data-platform") === "전체";
      setTrigger(tPlat, pIsDefault ? "모든 플랫폼" : (pSel.label + (pSel.count ? " (" + pSel.count + ")" : "")), !pIsDefault);

      var cOpts = readOptions(cBox, ".chip", isActive);
      var cSel = cOpts.find(function (o) { return o.selected; });
      var cIsDefault = !cSel || cSel.el.getAttribute("data-filter") === "전체";
      setTrigger(tCat, cIsDefault ? "모든 상태·카테고리" : cSel.label, !cIsDefault);
    }

    tPlat.addEventListener("click", function () {
      openSheet("플랫폼 선택", readOptions(pBox, ".platform-tab", isActive), tPlat);
    });
    tCat.addEventListener("click", function () {
      openSheet("상태·카테고리 선택", readOptions(cBox, ".chip", isActive), tCat);
    });

    var mo = new MutationObserver(sync);
    mo.observe(pBox, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "aria-selected"] });
    mo.observe(cBox, { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "data-count"] });
    sync();
  }

  function init() {
    var page = document.body ? document.body.getAttribute("data-page") : "";
    if (page === "catalog") bindCatalog();
    else if (page === "hotdeal") bindHotdeal();
    else if (page === "tracker") bindTracker();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
