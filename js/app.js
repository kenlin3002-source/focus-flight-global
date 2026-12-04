/**
 * Focus Flight — Main Application Controller
 * Orchestrates Dispatch UI, Boarding Pass, Live In-Flight Simulation Loop,
 * Web Audio Cabin Ambience, Radar Map, and Flight Logbook.
 */
(function (global) {
  "use strict";

  const AV = global.FocusAviation;
  const AudioEng = global.FocusAudio;
  const Logbook = global.FocusLogbook;

  const PHASE_COLORS = {
    boarding: "#a78bfa",
    taxiOut: "#f59e0b",
    takeoff: "#38bdf8",
    cruise: "#0ea5e9",
    descent: "#2dd4bf",
    taxiIn: "#10b981",
  };

  const STEPPER_STAGES = [
    { id: "boarding", en: "Boarding", zh: "登機" },
    { id: "taxiOut", en: "Taxi Out", zh: "起飛滑行" },
    { id: "takeoff", en: "Takeoff", zh: "起飛爬升" },
    { id: "cruise", en: "Cruise", zh: "高空巡航" },
    { id: "descent", en: "Descent", zh: "進場下降" },
    { id: "taxiIn", en: "Taxi In", zh: "落地滑行" },
    { id: "arrived", en: "Arrived", zh: "抵達" },
  ];

  // Application State
  const state = {
    activeView: "dispatch",
    origin: AV.airportByIata.get("TPE") || AV.airports[0],
    dest: AV.airportByIata.get("NRT") || AV.airports[1],
    matchedAirlines: [],
    matchSource: "direct",
    isDomestic: false,
    selectedAirline: null,
    flightNoVariant: 0,
    flightNumber: "",
    selectedAircraft: null,
    aircraftManualOverride: false,
    seat: "12A",
    focusGoal: "",
    flightPlan: null,
    speedMode: "1", // "1" | "2" | "10" | "60" | "preview"

    // Live flight state
    flight: null,
    tickTimerId: null,
  };

  // Map instances
  let previewMap = null;
  let inflightMap = null;
  let logbookMap = null;

  // DOM Shortcuts
  const $ = (id) => document.getElementById(id);

  // -------------------------------------------------------------------------
  // Utilities
  // -------------------------------------------------------------------------
  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function compassDir(deg) {
    const dirs = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
    return dirs[Math.round(((deg % 360) / 45)) % 8];
  }

  function formatCoords(lat, lon) {
    const ns = lat >= 0 ? "N" : "S";
    const ew = lon >= 0 ? "E" : "W";
    return `LAT ${Math.abs(lat).toFixed(2)}°${ns} · LON ${Math.abs(lon).toFixed(2)}°${ew}`;
  }

  function formatAirportLabel(ap) {
    if (!ap) return "";
    return `${ap.iata} — ${ap.city || ap.name} (${ap.country})`;
  }

  function getSpeedMultiplier(mode, totalBlockSec) {
    if (mode === "preview") {
      // Target ~45 seconds total wall time so every stage is clearly observable
      return Math.max(10, Math.round(totalBlockSec / 45));
    }
    return Math.max(1, Number(mode) || 1);
  }

  function getSpeedDisplayText(mode, totalBlockSec) {
    if (mode === "1") return { badge: "1x REAL-TIME", desc: "真實飛航時間（1 秒 = 1 秒）" };
    if (mode === "preview") {
      const m = getSpeedMultiplier("preview", totalBlockSec);
      return { badge: `PREVIEW ~${m}x`, desc: `測試預覽模式（約 45 秒完整體驗起降與巡航，約 ${m}x）` };
    }
    const m = Number(mode) || 1;
    return { badge: `${m}x SPEED`, desc: `模擬加速模式（真實時間的 ${m} 倍速）` };
  }

  // -------------------------------------------------------------------------
  // Navigation & Zulu Clock
  // -------------------------------------------------------------------------
  function switchView(viewName) {
    if (viewName === "inflight" && !state.flight) return;
    state.activeView = viewName;

    document.querySelectorAll(".view").forEach((el) => el.classList.remove("active"));
    document.querySelectorAll(".nav-tab").forEach((el) => el.classList.remove("active"));

    if (viewName === "dispatch") {
      $("viewDispatch").classList.add("active");
      $("tabDispatch").classList.add("active");
      setTimeout(() => {
        if (previewMap) {
          previewMap.resize();
          previewMap.fitRoute();
        }
      }, 20);
    } else if (viewName === "inflight") {
      $("viewInflight").classList.add("active");
      $("tabInflight").classList.add("active");
      setTimeout(() => {
        if (inflightMap) {
          inflightMap.resize();
          inflightMap.render();
        }
      }, 20);
    } else if (viewName === "logbook") {
      $("viewLogbook").classList.add("active");
      $("tabLogbook").classList.add("active");
      renderLogbookView();
      setTimeout(() => {
        if (logbookMap) {
          logbookMap.resize();
          logbookMap.render();
        }
      }, 30);
    }
  }

  function startZuluClock() {
    const update = () => {
      const now = new Date();
      const hh = String(now.getUTCHours()).padStart(2, "0");
      const mm = String(now.getUTCMinutes()).padStart(2, "0");
      const ss = String(now.getUTCSeconds()).padStart(2, "0");
      $("zuluClock").textContent = `${hh}:${mm}:${ss}Z`;
    };
    update();
    setInterval(update, 1000);
  }

  // -------------------------------------------------------------------------
  // Searchable Airport Combobox
  // -------------------------------------------------------------------------
  function setupAirportCombobox(role) {
    const input = $(role === "origin" ? "originInput" : "destInput");
    const dropdown = $(role === "origin" ? "originDropdown" : "destDropdown");
    const clearBtn = $(role === "origin" ? "clearOriginBtn" : "clearDestBtn");
    let activeIdx = 0;
    let currentList = [];

    const renderList = (query) => {
      const other = role === "origin" ? state.dest : state.origin;
      currentList = AV.searchAirports(query, 20).filter((ap) => !other || ap.iata !== other.iata);
      activeIdx = 0;

      if (currentList.length === 0) {
        dropdown.innerHTML = `<li class="airport-option"><div class="opt-body"><div class="opt-title">找不到符合「${escapeHtml(query)}」的機場</div><div class="opt-sub">請嘗試輸入 3 碼 IATA（如 TPE / HND / LHR）、城市或國家名稱</div></div></li>`;
        dropdown.hidden = false;
        return;
      }

      dropdown.innerHTML = currentList
        .map((ap, i) => {
          const zhHint = ap.zh ? ` · ${ap.zh.split(" ").slice(0, 2).join(" ")}` : "";
          const sizeTag = ap.size === "L" ? "HUB" : ap.size === "M" ? "INTL" : "REG";
          return `
            <li class="airport-option${i === 0 ? " active" : ""}" data-idx="${i}" role="option">
              <span class="opt-iata">${ap.iata}</span>
              <div class="opt-body">
                <div class="opt-title">${escapeHtml(ap.city || ap.name)} — ${escapeHtml(ap.country)}${escapeHtml(zhHint)}</div>
                <div class="opt-sub">${escapeHtml(ap.name)}</div>
              </div>
              <span class="opt-size">${sizeTag}</span>
            </li>
          `;
        })
        .join("");
      dropdown.hidden = false;
    };

    const pickAirport = (ap) => {
      if (!ap) return;
      if (role === "origin") state.origin = ap;
      else state.dest = ap;
      state.aircraftManualOverride = false;
      state.flightNoVariant = 0;
      dropdown.hidden = true;
      syncAirportInputs();
      refreshRoutePlan();
    };

    input.addEventListener("focus", () => {
      input.select();
      renderList("");
    });

    input.addEventListener("input", () => {
      renderList(input.value);
    });

    input.addEventListener("keydown", (e) => {
      if (dropdown.hidden) return;
      if (e.key === "ArrowDown") {
        e.preventDefault();
        activeIdx = Math.min(currentList.length - 1, activeIdx + 1);
        highlightOption();
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        activeIdx = Math.max(0, activeIdx - 1);
        highlightOption();
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (currentList[activeIdx]) pickAirport(currentList[activeIdx]);
      } else if (e.key === "Escape") {
        dropdown.hidden = true;
        syncAirportInputs();
      }
    });

    const highlightOption = () => {
      const items = dropdown.querySelectorAll(".airport-option");
      items.forEach((el, idx) => {
        el.classList.toggle("active", idx === activeIdx);
        if (idx === activeIdx) el.scrollIntoView({ block: "nearest" });
      });
    };

    dropdown.addEventListener("mousedown", (e) => {
      e.preventDefault(); // prevent blur before click fires
      const item = e.target.closest(".airport-option[data-idx]");
      if (!item) return;
      const idx = Number(item.dataset.idx);
      if (currentList[idx]) pickAirport(currentList[idx]);
    });

    input.addEventListener("blur", () => {
      setTimeout(() => {
        dropdown.hidden = true;
        syncAirportInputs();
      }, 120);
    });

    clearBtn.addEventListener("click", () => {
      input.value = "";
      input.focus();
      renderList("");
    });
  }

  function syncAirportInputs() {
    if (state.origin) {
      $("originInput").value = formatAirportLabel(state.origin);
      $("originCodeBadge").textContent = state.origin.iata;
      const tzSign = state.origin.tzOffset >= 0 ? "+" : "";
      $("originSubInfo").textContent = `${state.origin.name} · ${state.origin.city}, ${state.origin.country} (UTC${tzSign}${state.origin.tzOffset})`;
    }
    if (state.dest) {
      $("destInput").value = formatAirportLabel(state.dest);
      $("destCodeBadge").textContent = state.dest.iata;
      const tzSign = state.dest.tzOffset >= 0 ? "+" : "";
      $("destSubInfo").textContent = `${state.dest.name} · ${state.dest.city}, ${state.dest.country} (UTC${tzSign}${state.dest.tzOffset})`;
    }
  }

  // -------------------------------------------------------------------------
  // Route Planning, Airline Matching, Aircraft & Duration Breakdown
  // -------------------------------------------------------------------------
  function populateAircraftDropdown() {
    const sel = $("aircraftSelect");
    const groups = [
      { key: "turboprop", label: "支線螺旋槳客機 (Turboprop)" },
      { key: "regional", label: "區域噴射客機 (Regional Jet)" },
      { key: "narrowbody", label: "單走道窄體客機 (Narrowbody)" },
      { key: "widebody", label: "雙走道廣體客機 (Widebody)" },
      { key: "super", label: "雙層超大型客機 (Super)" },
    ];

    sel.innerHTML = groups
      .map((g) => {
        const opts = AV.aircraftList
          .filter((a) => a.category === g.key)
          .map(
            (a) =>
              `<option value="${a.code}">${a.name} — 巡航 ${a.cruiseKmh} km/h (最大航程 ${a.maxRangeKm.toLocaleString()} km)</option>`
          )
          .join("");
        return `<optgroup label="${g.label}">${opts}</optgroup>`;
      })
      .join("");
  }

  function refreshRoutePlan() {
    if (!state.origin || !state.dest) return;

    const match = AV.getAirlinesForRoute(state.origin, state.dest);
    state.matchedAirlines = match.airlines;
    state.matchSource = match.source;
    state.isDomestic = match.isDomestic;

    // Keep previous airline if still in matched list, else pick top recommended
    const stillValid = state.selectedAirline && match.airlines.find((a) => a.iata === state.selectedAirline.iata);
    state.selectedAirline = stillValid || match.airlines[0] || AV.airlines[0];

    renderAirlineList();
    updateFlightAndAircraft();
  }

  function renderAirlineList() {
    const pill = $("airlineMatchPill");
    if (state.matchSource === "direct") {
      pill.textContent = `✓ 真實直飛航線 (${state.matchedAirlines.length} 家執飛)`;
      pill.classList.remove("smart");
    } else if (state.matchSource === "smart_domestic") {
      pill.textContent = `智慧國內線匹配 · 僅顯示 ${state.origin.country} 籍航空`;
      pill.classList.add("smart");
    } else {
      pill.textContent = "智慧國家／區域航空匹配";
      pill.classList.add("smart");
    }

    const grid = $("airlineGrid");
    grid.innerHTML = state.matchedAirlines
      .map((al) => {
        const isSel = state.selectedAirline && al.iata === state.selectedAirline.iata;
        const primaryName = al.zh ? `${al.zh}` : al.name;
        const secondaryName = al.zh ? al.name : `${al.icao || al.iata} · ${al.iso}`;
        return `
          <button
            type="button"
            class="airline-card${isSel ? " selected" : ""}"
            style="--carrier-color: ${al.color}"
            data-iata="${al.iata}"
            role="radio"
            aria-checked="${isSel}"
          >
            <div class="al-top">
              <span class="al-code">${al.iata}</span>
              <span class="al-iso">${al.iso || ""}</span>
            </div>
            <div class="al-name">${escapeHtml(primaryName)}</div>
            <div class="al-sub">${escapeHtml(secondaryName)}</div>
          </button>
        `;
      })
      .join("");
  }

  function updateFlightAndAircraft() {
    if (!state.origin || !state.dest || !state.selectedAirline) return;

    const distKm = AV.haversineKm(state.origin.lat, state.origin.lon, state.dest.lat, state.dest.lon);

    // Flight Number
    state.flightNumber = AV.generateFlightNumber(state.selectedAirline, state.origin, state.dest, state.flightNoVariant);
    $("selectedFlightNumber").textContent = state.flightNumber;

    // Aircraft Auto-Match unless manually overridden
    if (!state.aircraftManualOverride) {
      state.selectedAircraft = AV.getRecommendedAircraft(state.selectedAirline, state.origin, state.dest, distKm);
      $("aircraftSelect").value = state.selectedAircraft.code;
      $("aircraftAutoTag").textContent = "AUTO MATCHED";
    } else {
      $("aircraftAutoTag").textContent = "MANUAL AIRCRAFT";
    }

    const ac = state.selectedAircraft;
    $("aircraftSpecsGrid").innerHTML = `
      <div class="ac-spec"><span class="ac-spec-lbl">巡航速度</span><span class="ac-spec-val">${ac.cruiseKmh} km/h</span></div>
      <div class="ac-spec"><span class="ac-spec-lbl">馬赫 / 節</span><span class="ac-spec-val">M${ac.mach.toFixed(2)} · ${ac.cruiseKts}kt</span></div>
      <div class="ac-spec"><span class="ac-spec-lbl">巡航高度</span><span class="ac-spec-val">FL${Math.round(ac.cruiseAltFt / 100)}</span></div>
      <div class="ac-spec"><span class="ac-spec-lbl">最大航程</span><span class="ac-spec-val">${ac.maxRangeKm.toLocaleString()} km</span></div>
    `;

    // Calculate Real Flight Plan
    const plan = AV.calculateFlightPlan(state.origin, state.dest, ac);
    state.flightPlan = plan;
    $("rangeWarning").hidden = !plan.exceedsRange;

    // Update Preview Map & Metrics
    $("previewFromCode").textContent = state.origin.iata;
    $("previewToCode").textContent = state.dest.iata;
    $("previewDistKm").textContent = `${plan.distanceKm.toLocaleString()} km`;
    $("previewDistNm").textContent = `${plan.distanceNm.toLocaleString()} nm`;
    $("previewHeading").textContent = `HDG ${String(plan.initialHeading).padStart(3, "0")}°`;

    if (previewMap) {
      previewMap.setRoute(state.origin, state.dest, state.selectedAirline.color, true);
    }

    // Update Real Duration Breakdown UI
    $("totalDurationDisplay").textContent = AV.formatDurationHM(plan.totalBlockMin);
    $("totalDurationSub").textContent = `總計 ${plan.totalBlockMin} 分鐘真實飛航專注（空中飛時 ${AV.formatDurationHM(plan.airborneMin)} ＋ 地面登機滑行 ${plan.boardingMin + plan.taxiOutMin + plan.taxiInMin} 分鐘）`;

    const nowMs = Date.now();
    const arrMs = nowMs + plan.totalBlockSec * 1000;
    const depLocal = AV.formatAirportLocalTime(nowMs, state.origin);
    const arrLocal = AV.formatAirportLocalTime(arrMs, state.dest);
    $("depTimeIata").textContent = state.origin.iata;
    $("depLocalTime").textContent = depLocal.timeStr;
    $("depTzText").textContent = depLocal.tzStr;
    $("arrTimeIata").textContent = state.dest.iata;
    $("arrLocalTime").textContent = arrLocal.timeStr;
    $("arrTzText").textContent = arrLocal.tzStr;

    // Proportional Stacked Phase Bar
    $("phaseBarVisual").innerHTML = plan.phases
      .map((p) => {
        const pct = Math.max(2, (p.durationMin / plan.totalBlockMin) * 100);
        return `<div class="phase-bar-seg" style="width:${pct}%;background:${PHASE_COLORS[p.id]}" title="${p.labelZh}: ${p.durationMin}m"></div>`;
      })
      .join("");

    // Itemized Phase Breakdown Cards
    $("phaseBreakdownGrid").innerHTML = plan.phases
      .map((p) => {
        const extra = p.id === "cruise" ? ` · ${ac.cruiseKmh} km/h` : "";
        return `
          <div class="phase-item">
            <div class="phase-item-left">
              <span class="phase-swatch" style="background:${PHASE_COLORS[p.id]}"></span>
              <div>
                <span class="phase-item-name">${p.labelZh}</span>
                <span class="phase-item-en">${p.labelEn}${extra}</span>
              </div>
            </div>
            <span class="phase-item-dur">${AV.formatDurationHM(p.durationMin)}</span>
          </div>
        `;
      })
      .join("");
  }

  // -------------------------------------------------------------------------
  // Boarding Pass Modal
  // -------------------------------------------------------------------------
  function openBoardingPassModal() {
    if (!state.origin || !state.dest || !state.selectedAirline || !state.flightPlan) return;

    const al = state.selectedAirline;
    const ac = state.selectedAircraft;
    const plan = state.flightPlan;
    const goal = ($("focusGoalInput").value || "").trim();
    state.focusGoal = goal;

    const nowMs = Date.now();
    const depLocal = AV.formatAirportLocalTime(nowMs, state.origin);
    const arrLocal = AV.formatAirportLocalTime(nowMs + plan.totalBlockSec * 1000, state.dest);

    const card = $("boardingPassCard");
    card.style.setProperty("--carrier-color", al.color);

    $("bpCarrierCode").textContent = al.iata;
    $("bpCarrierName").textContent = al.zh ? `${al.name} · ${al.zh}` : al.name;
    $("bpFlightNo").textContent = state.flightNumber;
    $("bpFromIata").textContent = state.origin.iata;
    $("bpFromCity").textContent = `${state.origin.city || state.origin.name}, ${state.origin.country}`;
    $("bpDepTime").innerHTML = `${depLocal.timeStr} <span>${depLocal.tzStr}</span>`;
    $("bpToIata").textContent = state.dest.iata;
    $("bpToCity").textContent = `${state.dest.city || state.dest.name}, ${state.dest.country}`;
    $("bpArrTime").innerHTML = `${arrLocal.timeStr} <span>${arrLocal.tzStr}</span>`;
    $("bpDistText").textContent = `${plan.distanceKm.toLocaleString()} km · ${plan.distanceNm.toLocaleString()} nm`;
    $("bpDurText").textContent = `BLOCK ${AV.formatDurationHM(plan.totalBlockMin)}`;

    const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
    const d = new Date();
    $("bpDate").textContent = `${String(d.getDate()).padStart(2, "0")} ${months[d.getMonth()]} ${d.getFullYear()}`;
    $("bpGate").textContent = `${plan.depTerminal} / ${plan.depGate}`;
    $("bpSeat").textContent = state.seat;
    $("bpAircraft").textContent = ac.name;

    $("bpGoalVal").textContent = goal || "沉浸式專注飛航時段 · Deep Focus Session";
    $("bpPhaseSummary").textContent =
      `Boarding ${plan.boardingMin}m + Taxi-Out ${plan.taxiOutMin}m + Climb ${plan.climbMin}m + Cruise ${AV.formatDurationHM(plan.cruiseMin)} + Descent ${plan.descentMin}m + Taxi-In ${plan.taxiInMin}m`;

    // Stub details
    $("bpStubFn").textContent = state.flightNumber;
    $("bpStubFrom").textContent = state.origin.iata;
    $("bpStubTo").textContent = state.dest.iata;
    $("bpStubGate").textContent = plan.depGate;
    $("bpStubSeat").textContent = state.seat;
    $("bpStubBlock").textContent = AV.formatDurationHM(plan.totalBlockMin);

    const serial = `FF-${d.getFullYear()}-${state.flightNumber.replace(/\s+/g, "")}-${state.seat}`;
    $("bpSerial").textContent = serial;
    renderBarcode($("bpBarcode"), serial);

    syncSpeedPillsUI();
    $("boardingModal").hidden = false;
  }

  function renderBarcode(container, seedStr) {
    let h = 5381;
    for (let i = 0; i < seedStr.length; i++) h = ((h << 5) + h) ^ seedStr.charCodeAt(i);
    const bars = [];
    for (let i = 0; i < 42; i++) {
      h = Math.imul(h ^ (i * 2654435761), 1597334677);
      const w = 1 + (Math.abs(h) % 3);
      bars.push(`<span style="width:${w}px"></span>`);
    }
    container.innerHTML = bars.join("");
  }

  function syncSpeedPillsUI() {
    document.querySelectorAll("#bpSpeedPills .speed-pill, #ifSpeedPills .speed-pill").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.speed === state.speedMode);
    });
    if (state.flight) {
      const info = getSpeedDisplayText(state.speedMode, state.flight.plan.totalBlockSec);
      $("ifSpeedActiveBadge").textContent = info.badge;
      $("ifSpeedExplain").textContent = info.desc;
    }
  }

  // -------------------------------------------------------------------------
  // Live In-Flight Simulation Engine
  // -------------------------------------------------------------------------
  function startFlightFromBoardingPass() {
    if (state.flight && !state.flight.logged) {
      teardownActiveFlight();
    }
    $("boardingModal").hidden = true;

    const autoAudio = $("bpAutoAudioCheck").checked;
    const nowPerf = performance.now();

    state.flight = {
      origin: state.origin,
      dest: state.dest,
      airline: state.selectedAirline,
      aircraft: state.selectedAircraft,
      flightNumber: state.flightNumber,
      seat: state.seat,
      focusGoal: state.focusGoal,
      plan: state.flightPlan,
      startedWallMs: Date.now(),
      elapsedFlightSec: 0,
      actualWallSec: 0,
      lastPerfMs: nowPerf,
      paused: false,
      lastPhaseId: null,
      logged: false,
      maxSpeedUsed: state.speedMode,
    };

    // Enable In-Flight tab
    const tabIf = $("tabInflight");
    tabIf.disabled = false;
    tabIf.classList.add("is-flying");
    $("navInflightTimer").hidden = false;

    // Populate static header fields
    $("ifCarrierDot").style.background = state.flight.airline.color;
    $("ifFlightNumber").textContent = state.flight.flightNumber;
    $("ifAirlineName").textContent = state.flight.airline.zh
      ? `${state.flight.airline.name} · ${state.flight.airline.zh}`
      : state.flight.airline.name;
    $("ifAircraftBadge").textContent = state.flight.aircraft.name;
    $("ifOriginIata").textContent = state.flight.origin.iata;
    $("ifOriginCity").textContent = state.flight.origin.city || state.flight.origin.name;
    $("ifDestIata").textContent = state.flight.dest.iata;
    $("ifDestCity").textContent = state.flight.dest.city || state.flight.dest.name;

    if (state.flight.focusGoal) {
      $("ifGoalBox").hidden = false;
      $("ifGoalText").textContent = state.flight.focusGoal;
      $("ifGoalCheck").checked = false;
    } else {
      $("ifGoalBox").hidden = true;
    }

    $("ifAnnouncementFeed").innerHTML = "";
    $("ifPauseBtn").textContent = "⏸ 暫停飛航";
    renderPhaseStepper("boarding");
    syncSpeedPillsUI();

    // Audio
    if (autoAudio) {
      AudioEng.start();
    }
    syncAudioUI();

    switchView("inflight");

    // Initialize live radar map route
    if (inflightMap) {
      inflightMap.resize();
      inflightMap.setRoute(state.flight.origin, state.flight.dest, state.flight.airline.color, true);
      inflightMap.startPulse();
    }

    // Begin simulation tick loop (100ms cadence for silky telemetry & map motion)
    if (state.tickTimerId) clearInterval(state.tickTimerId);
    updateInflightFrame(true);
    state.tickTimerId = setInterval(() => updateInflightFrame(false), 100);
  }

  function renderPhaseStepper(activePhaseId) {
    const activeIdx = STEPPER_STAGES.findIndex((s) => s.id === activePhaseId);
    $("ifPhaseStepper").innerHTML = STEPPER_STAGES.map((s, idx) => {
      const cls = idx < activeIdx ? "done" : idx === activeIdx ? "active" : "";
      const pipText = idx < activeIdx ? "✓" : idx + 1;
      return `
        <div class="step-node ${cls}">
          <span class="step-pip">${pipText}</span>
          <span class="step-en">${s.en}</span>
          <span class="step-zh">${s.zh}</span>
        </div>
      `;
    }).join("");
  }

  function pushAnnouncement(message) {
    const feed = $("ifAnnouncementFeed");
    const now = new Date();
    const stamp = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}:${String(now.getSeconds()).padStart(2, "0")}`;
    const row = document.createElement("div");
    row.className = "ann-row";
    row.innerHTML = `<span class="ann-time">${stamp}</span><span>${escapeHtml(message)}</span>`;
    feed.prepend(row);
  }

  function getPhaseAnnouncement(phaseId, fl) {
    const ac = fl.aircraft.name;
    const flLevel = `FL${Math.round(fl.plan.cruiseAltFt / 100)}`;
    const depCity = fl.origin.city || fl.origin.iata;
    const arrCity = fl.dest.city || fl.dest.iata;

    switch (phaseId) {
      case "boarding":
        return `歡迎搭乘 ${fl.flightNumber}（${ac}），自 ${depCity} (${fl.origin.iata}) ${fl.plan.depGate} 登機門出發，艙門關閉中。`;
      case "taxiOut":
        return `後推完成，雙發引擎啟動正常，正沿滑行道前往起飛跑道（預計滑行 ${fl.plan.taxiOutMin} 分鐘）。`;
      case "takeoff":
        return `塔台核准起飛！正加速離地並穩定爬升至預定巡航高度 ${flLevel}。`;
      case "cruise":
        return `已抵達巡航高度 ${flLevel}（巡航地速約 ${fl.aircraft.cruiseKmh} km/h），安全帶指示燈熄滅，祝您專注順心。`;
      case "descent":
        return `抵達下降頂點 (Top of Descent)，開始平緩下降高度並準備向 ${arrCity} (${fl.dest.iata}) 進場。`;
      case "taxiIn":
        return `已安全降落於 ${fl.dest.name}，正滑行前往抵達登機門 ${fl.plan.arrTerminal}/${fl.plan.arrGate}。`;
      case "arrived":
        return `已停靠 ${fl.dest.iata} 登機門，引擎關閉。恭喜完成本次 ${AV.formatDurationHM(fl.plan.totalBlockMin)} 專注飛航！`;
      default:
        return "";
    }
  }

  function updateInflightFrame(forceInit) {
    const fl = state.flight;
    if (!fl) return;

    const nowPerf = performance.now();
    const dtWall = forceInit ? 0 : Math.min(2.0, (nowPerf - fl.lastPerfMs) / 1000);
    fl.lastPerfMs = nowPerf;

    if (!fl.paused && !fl.logged) {
      const mult = getSpeedMultiplier(state.speedMode, fl.plan.totalBlockSec);
      fl.actualWallSec += dtWall;
      fl.elapsedFlightSec = Math.min(fl.plan.totalBlockSec, fl.elapsedFlightSec + dtWall * mult);
    }

    const tel = AV.evaluateTelemetry(fl.plan, fl.origin, fl.dest, fl.aircraft, fl.elapsedFlightSec);

    // Phase transition hook
    if (tel.phaseId !== fl.lastPhaseId) {
      const prevPhase = fl.lastPhaseId;
      fl.lastPhaseId = tel.phaseId;
      renderPhaseStepper(tel.phaseId);
      AudioEng.setPhase(tel.phaseId);
      const msg = getPhaseAnnouncement(tel.phaseId, fl);
      if (msg) pushAnnouncement(msg);
      if (prevPhase && ["cruise", "descent", "arrived"].includes(tel.phaseId)) {
        AudioEng.playCabinChime(tel.phaseId === "arrived" ? "double" : "single");
      }
    }

    // Update HUD Elements
    const badge = $("ifPhaseBadge");
    badge.classList.toggle("phase-arrived", tel.phaseId === "arrived");
    $("ifPhaseEn").textContent = tel.phaseEn.toUpperCase();
    $("ifPhaseZh").textContent = tel.phaseZh;

    const pctStr = `${(tel.overallProgress * 100).toFixed(1)}%`;
    $("ifProgressPct").textContent = pctStr;
    $("ifProgressFill").style.width = `${(tel.overallProgress * 100).toFixed(2)}%`;
    $("ifDistSummary").textContent = `${tel.distanceFlownKm.toLocaleString()} / ${fl.plan.distanceKm.toLocaleString()} km`;

    const remStr = AV.formatCountdown(tel.remainingSec);
    $("ifCountdown").textContent = remStr;
    $("ifElapsed").textContent = AV.formatCountdown(tel.elapsedSec);
    $("navInflightTimer").textContent = remStr;

    // ETA in destination local time based on remaining flight time
    const mult = getSpeedMultiplier(state.speedMode, fl.plan.totalBlockSec);
    const etaLocal = AV.formatAirportLocalTime(Date.now() + tel.remainingSec * 1000, fl.dest);
    $("ifEtaLocal").textContent = `${etaLocal.timeStr} (${etaLocal.tzStr})`;

    $("ifAltitude").textContent = `${tel.altitudeFt.toLocaleString()} ft`;
    $("ifFlightLevel").textContent = tel.altitudeFt >= 10000 ? `FL${Math.round(tel.altitudeFt / 100)}` : tel.altitudeFt > 0 ? "CLB/APP" : "GND";
    $("ifSpeedKmh").textContent = `${tel.speedKmh.toLocaleString()} km/h`;
    $("ifSpeedKts").textContent = `${tel.speedKts.toLocaleString()} kts`;
    $("ifHeading").textContent = `${String(tel.heading).padStart(3, "0")}°`;
    $("ifHeadingDir").textContent = compassDir(tel.heading);
    $("ifDistRemKm").textContent = `${tel.distanceRemainingKm.toLocaleString()} km`;
    $("ifDistRemNm").textContent = `${Math.round(tel.distanceRemainingKm * AV.KM_TO_NM).toLocaleString()} nm`;
    $("ifCoordsHud").textContent = formatCoords(tel.lat, tel.lon);

    // Update browser tab title
    if (tel.phaseId !== "arrived") {
      document.title = `[${remStr}] ${fl.flightNumber} ${fl.origin.iata}→${fl.dest.iata} · Focus Flight`;
    } else {
      document.title = `ARRIVED ${fl.origin.iata}→${fl.dest.iata} · Focus Flight`;
    }

    // Update Live Radar Map
    if (inflightMap) {
      inflightMap.setPlaneState({
        lat: tel.lat,
        lon: tel.lon,
        distFrac: tel.distFrac,
        phaseId: tel.phaseId,
      });
    }

    // Handle Arrival Completion!
    if (tel.phaseId === "arrived" && !fl.logged) {
      fl.logged = true;
      completeFlight(fl, mult);
    }
  }

  function completeFlight(fl) {
    if (state.tickTimerId) {
      clearInterval(state.tickTimerId);
      state.tickTimerId = null;
    }

    $("tabInflight").classList.remove("is-flying");
    $("navInflightTimer").textContent = "ARRIVED";
    if (inflightMap) inflightMap.stopPulse();

    // Gently lower cabin engine noise on arrival
    AudioEng.setPhase("arrived");

    const speedLabel = fl.maxSpeedUsed === "1" ? "1x 真實" : fl.maxSpeedUsed === "preview" ? "預覽模式" : `${fl.maxSpeedUsed}x`;

    const saved = Logbook.addEntry({
      originIata: fl.origin.iata,
      originCity: fl.origin.city || fl.origin.name,
      originCountry: fl.origin.country,
      originLat: fl.origin.lat,
      originLon: fl.origin.lon,
      destIata: fl.dest.iata,
      destCity: fl.dest.city || fl.dest.name,
      destCountry: fl.dest.country,
      destLat: fl.dest.lat,
      destLon: fl.dest.lon,
      airlineIata: fl.airline.iata,
      airlineName: fl.airline.name,
      airlineZh: fl.airline.zh,
      airlineColor: fl.airline.color,
      flightNumber: fl.flightNumber,
      aircraftCode: fl.aircraft.code,
      aircraftName: fl.aircraft.name,
      seat: fl.seat,
      blockDurationMin: fl.plan.totalBlockMin,
      actualWallSec: fl.actualWallSec,
      distanceKm: fl.plan.distanceKm,
      distanceNm: fl.plan.distanceNm,
      speedMode: speedLabel,
      focusGoal: fl.focusGoal,
      status: "arrived",
    });

    updateLogCountBadge();
    showArrivalModal(saved);
  }

  function showArrivalModal(record) {
    $("arrivalTitle").textContent = `歡迎抵達 ${record.destCity}！`;
    $("arrivalSubtitle").textContent = `${record.flightNumber}（${record.airlineZh || record.airlineName}）已安全抵達並自動寫入飛行日誌。`;
    $("arrModalFrom").textContent = record.originIata;
    $("arrModalTo").textContent = record.destIata;

    const wallMin = Math.max(1, Math.round(record.actualWallSec / 60));
    const wallDisplay = record.actualWallSec < 90 ? `${Math.round(record.actualWallSec)} 秒` : AV.formatDurationHM(wallMin);

    $("arrivalMetricsGrid").innerHTML = `
      <div class="arr-metric"><span class="arr-metric-lbl">真實飛航總時長</span><span class="arr-metric-val mono">${AV.formatDurationHM(record.blockDurationMin)}</span></div>
      <div class="arr-metric"><span class="arr-metric-lbl">本次飛行里程</span><span class="arr-metric-val mono">${record.distanceKm.toLocaleString()} km (${record.distanceNm.toLocaleString()} nm)</span></div>
      <div class="arr-metric"><span class="arr-metric-lbl">執飛機型 / 座位</span><span class="arr-metric-val mono">${record.aircraftName} · ${record.seat}</span></div>
      <div class="arr-metric"><span class="arr-metric-lbl">實際花費時間 / 倍速</span><span class="arr-metric-val mono">${wallDisplay} (${record.speedMode})</span></div>
    `;
    $("arrivalModal").hidden = false;
  }

  function abortCurrentFlight() {
    if (!state.flight) return;
    if (!state.flight.logged) {
      const ok = global.confirm("確定要提前結束本次航程並返回航班規劃嗎？（未完成航程不會計入飛行日誌）");
      if (!ok) return;
    }
    teardownActiveFlight();
    switchView("dispatch");
  }

  function teardownActiveFlight() {
    if (state.tickTimerId) {
      clearInterval(state.tickTimerId);
      state.tickTimerId = null;
    }
    if (inflightMap) inflightMap.stopPulse();
    AudioEng.stop();
    syncAudioUI();

    state.flight = null;
    const tabIf = $("tabInflight");
    tabIf.disabled = true;
    tabIf.classList.remove("is-flying");
    $("navInflightTimer").hidden = true;
    document.title = "Focus Flight — 專注航班 | 真實全球飛航專注儀表板";
  }

  function syncAudioUI() {
    const btn = $("ifAudioToggle");
    const on = AudioEng.isPlaying;
    btn.classList.toggle("on", on);
    btn.setAttribute("aria-pressed", String(on));
    $("ifAudioToggleText").textContent = on ? "播放中" : "已關閉";
  }

  // -------------------------------------------------------------------------
  // Flight Logbook View
  // -------------------------------------------------------------------------
  function updateLogCountBadge() {
    const entries = Logbook.loadAll();
    $("navLogCount").textContent = String(entries.length);
  }

  function renderLogbookView() {
    const entries = Logbook.loadAll();
    const stats = Logbook.getStats(entries);
    const filter = ($("logSearchInput").value || "").trim().toLowerCase();

    $("navLogCount").textContent = String(entries.length);
    $("statFlights").textContent = stats.flightCount.toLocaleString();
    $("statHours").textContent = AV.formatDurationHM(stats.totalBlockMin);
    const totalWallMin = Math.round(stats.totalWallSec / 60);
    $("statWallSub").textContent = `實際計時累計 ${AV.formatDurationHM(totalWallMin)}`;
    $("statDistance").textContent = `${stats.totalDistanceKm.toLocaleString()} km`;
    $("statDistanceNm").textContent = `${Math.round(stats.totalDistanceKm * AV.KM_TO_NM).toLocaleString()} nm`;
    $("statAirports").textContent = `${stats.uniqueAirports} / ${stats.uniqueCountries}`;
    $("statAirlinesSub").textContent = `搭乘過 ${stats.uniqueAirlines} 家航空公司`;

    if (logbookMap) {
      logbookMap.setNetworkRoutes(entries);
    }

    const filtered = !filter
      ? entries
      : entries.filter((e) => {
          const hay = `${e.originIata} ${e.originCity} ${e.destIata} ${e.destCity} ${e.airlineName} ${e.airlineZh} ${e.flightNumber} ${e.aircraftName} ${e.focusGoal}`.toLowerCase();
          return hay.includes(filter);
        });

    if (entries.length === 0) {
      $("logbookEmpty").hidden = false;
      $("logTableWrap").hidden = true;
      return;
    }

    $("logbookEmpty").hidden = true;
    $("logTableWrap").hidden = false;

    if (filtered.length === 0) {
      $("logTableBody").innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--text-muted);padding:26px">找不到符合「${escapeHtml(filter)}」的飛航紀錄</td></tr>`;
      return;
    }

    $("logTableBody").innerHTML = filtered
      .map((e) => {
        const dt = new Date(e.completedAt);
        const dateStr = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
        const timeStr = `${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`;
        const carrierDisp = e.airlineZh ? `${e.airlineZh} (${e.airlineName})` : e.airlineName;
        return `
          <tr>
            <td class="mono">${dateStr}<span class="log-sub">${timeStr}</span></td>
            <td class="log-route-cell">
              ${escapeHtml(e.originIata)} → ${escapeHtml(e.destIata)}
              <span class="log-sub">${escapeHtml(e.originCity)} → ${escapeHtml(e.destCity)}</span>
            </td>
            <td>
              <span class="log-carrier-pill">
                <span class="log-swatch" style="background:${e.airlineColor || "#38bdf8"}"></span>
                <strong class="mono">${escapeHtml(e.flightNumber)}</strong>
              </span>
              <span class="log-sub">${escapeHtml(carrierDisp)}</span>
            </td>
            <td class="mono">${escapeHtml(e.aircraftName)}<span class="log-sub">SEAT ${escapeHtml(e.seat)}</span></td>
            <td class="mono">
              ${AV.formatDurationHM(e.blockDurationMin)}
              <span class="log-speed-tag">${escapeHtml(e.speedMode)}</span>
            </td>
            <td class="mono">${Number(e.distanceKm).toLocaleString()} km<span class="log-sub">${Number(e.distanceNm).toLocaleString()} nm</span></td>
            <td>${escapeHtml(e.focusGoal || "—")}</td>
            <td>
              <button type="button" class="log-del-btn" data-del-id="${e.id}" title="刪除此筆紀錄">✕</button>
            </td>
          </tr>
        `;
      })
      .join("");
  }

  // -------------------------------------------------------------------------
  // Event Binding & Initialization
  // -------------------------------------------------------------------------
  function bindEvents() {
    // Top navigation
    document.querySelectorAll(".nav-tab").forEach((btn) => {
      btn.addEventListener("click", () => switchView(btn.dataset.view));
    });
    $("brandHome").addEventListener("click", () => switchView("dispatch"));

    // Airport comboboxes
    setupAirportCombobox("origin");
    setupAirportCombobox("dest");

    // Swap origin/dest
    $("swapAirportsBtn").addEventListener("click", () => {
      const tmp = state.origin;
      state.origin = state.dest;
      state.dest = tmp;
      state.aircraftManualOverride = false;
      state.flightNoVariant = 0;
      syncAirportInputs();
      refreshRoutePlan();
    });

    // Quick preset route chips
    $("presetChips").addEventListener("click", (e) => {
      const btn = e.target.closest(".chip[data-from]");
      if (!btn) return;
      const o = AV.airportByIata.get(btn.dataset.from);
      const d = AV.airportByIata.get(btn.dataset.to);
      if (!o || !d) return;
      state.origin = o;
      state.dest = d;
      state.aircraftManualOverride = false;
      state.flightNoVariant = 0;
      syncAirportInputs();
      refreshRoutePlan();
    });

    // Airline card selection
    $("airlineGrid").addEventListener("click", (e) => {
      const card = e.target.closest(".airline-card[data-iata]");
      if (!card) return;
      const al = state.matchedAirlines.find((a) => a.iata === card.dataset.iata);
      if (!al) return;
      state.selectedAirline = al;
      state.flightNoVariant = 0;
      state.aircraftManualOverride = false;
      renderAirlineList();
      updateFlightAndAircraft();
    });

    // Cycle flight number
    $("cycleFlightNoBtn").addEventListener("click", () => {
      state.flightNoVariant += 1;
      updateFlightAndAircraft();
    });

    // Seat selector
    $("seatSelector").addEventListener("click", (e) => {
      const pill = e.target.closest(".seat-pill[data-seat]");
      if (!pill) return;
      state.seat = pill.dataset.seat;
      document.querySelectorAll("#seatSelector .seat-pill").forEach((p) => p.classList.remove("active"));
      pill.classList.add("active");
    });

    // Aircraft manual override
    $("aircraftSelect").addEventListener("change", (e) => {
      const ac = AV.aircraftByCode.get(e.target.value);
      if (!ac) return;
      state.selectedAircraft = ac;
      state.aircraftManualOverride = true;
      updateFlightAndAircraft();
    });

    // Preview map controls
    $("previewZoomIn").addEventListener("click", () => previewMap && previewMap.zoomBy(1.35));
    $("previewZoomOut").addEventListener("click", () => previewMap && previewMap.zoomBy(1 / 1.35));
    $("previewFit").addEventListener("click", () => previewMap && previewMap.fitRoute());

    // Boarding Pass modal open/close/depart
    $("generatePassBtn").addEventListener("click", openBoardingPassModal);
    $("closeBoardingModal").addEventListener("click", () => { $("boardingModal").hidden = true; });
    $("bpBackBtn").addEventListener("click", () => { $("boardingModal").hidden = true; });
    $("boardingModal").addEventListener("click", (e) => {
      if (e.target === $("boardingModal")) $("boardingModal").hidden = true;
    });
    $("bpDepartBtn").addEventListener("click", startFlightFromBoardingPass);

    // Speed multiplier selector (shared across Boarding Pass & In-Flight HUD)
    const handleSpeedClick = (e) => {
      const btn = e.target.closest(".speed-pill[data-speed]");
      if (!btn) return;
      state.speedMode = btn.dataset.speed;
      if (state.flight && state.speedMode !== "1") {
        state.flight.maxSpeedUsed = state.speedMode;
      }
      syncSpeedPillsUI();
    };
    $("bpSpeedPills").addEventListener("click", handleSpeedClick);
    $("ifSpeedPills").addEventListener("click", handleSpeedClick);

    // In-Flight map controls
    $("ifZoomIn").addEventListener("click", () => inflightMap && inflightMap.zoomBy(1.35));
    $("ifZoomOut").addEventListener("click", () => inflightMap && inflightMap.zoomBy(1 / 1.35));
    $("ifFitRoute").addEventListener("click", () => {
      if (!inflightMap) return;
      inflightMap.setAutoFollow(false);
      $("ifFollowPlane").classList.remove("active");
      inflightMap.fitRoute();
    });
    $("ifFollowPlane").addEventListener("click", () => {
      if (!inflightMap) return;
      const next = !inflightMap.autoFollow;
      inflightMap.setAutoFollow(next);
      $("ifFollowPlane").classList.toggle("active", next);
    });

    // Cabin White Noise audio controls
    $("ifAudioToggle").addEventListener("click", () => {
      AudioEng.toggle();
      syncAudioUI();
    });
    $("ifAudioVolume").addEventListener("input", (e) => {
      const val = Number(e.target.value);
      $("ifAudioVolText").textContent = `${val}%`;
      AudioEng.setVolume(val / 100);
    });
    $("ifChimeToggle").addEventListener("change", (e) => {
      AudioEng.chimeEnabled = e.target.checked;
    });

    // Pause / Resume & Abort
    $("ifPauseBtn").addEventListener("click", () => {
      if (!state.flight || state.flight.logged) return;
      state.flight.paused = !state.flight.paused;
      state.flight.lastPerfMs = performance.now();
      $("ifPauseBtn").textContent = state.flight.paused ? "▶ 繼續飛航" : "⏸ 暫停飛航";
    });
    $("ifAbortBtn").addEventListener("click", abortCurrentFlight);

    // Arrival Modal buttons
    $("arrViewLogBtn").addEventListener("click", () => {
      $("arrivalModal").hidden = true;
      teardownActiveFlight();
      switchView("logbook");
    });
    $("arrNewFlightBtn").addEventListener("click", () => {
      $("arrivalModal").hidden = true;
      teardownActiveFlight();
      switchView("dispatch");
    });

    // Logbook actions
    $("logSearchInput").addEventListener("input", renderLogbookView);
    $("emptyGoDispatchBtn").addEventListener("click", () => switchView("dispatch"));
    $("exportLogBtn").addEventListener("click", () => Logbook.exportJson());
    $("clearLogBtn").addEventListener("click", () => {
      if (Logbook.loadAll().length === 0) return;
      if (global.confirm("確定要清空所有本地飛行日誌紀錄嗎？此動作無法復原。")) {
        Logbook.clearAll();
        renderLogbookView();
      }
    });
    $("logTableBody").addEventListener("click", (e) => {
      const btn = e.target.closest(".log-del-btn[data-del-id]");
      if (!btn) return;
      Logbook.removeEntry(btn.dataset.delId);
      renderLogbookView();
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (!$("boardingModal").hidden) $("boardingModal").hidden = true;
      }
    });
  }

  function init() {
    $("dbStatsPill").textContent = `${AV.airports.length.toLocaleString()} APTS · ${AV.airlines.length.toLocaleString()} AIRLINES`;
    startZuluClock();
    populateAircraftDropdown();

    // Initialize vector radar maps
    previewMap = new global.FlightRadarMap($("previewMapCanvas"), { interactive: true });
    inflightMap = new global.FlightRadarMap($("inflightMapCanvas"), { interactive: true });
    inflightMap.onAutoFollowChange = (on) => $("ifFollowPlane").classList.toggle("active", on);
    logbookMap = new global.FlightRadarMap($("logbookMapCanvas"), { interactive: true });

    bindEvents();
    syncAirportInputs();
    refreshRoutePlan();
    updateLogCountBadge();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})(window);
