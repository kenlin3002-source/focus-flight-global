/**
 * Focus Flight — Flight Logbook Persistence (localStorage)
 */
(function (global) {
  "use strict";

  const STORAGE_KEY = "focus_flight_logbook_v1";

  function loadAll() {
    try {
      const raw = global.localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function saveAll(entries) {
    try {
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
      return true;
    } catch (_) {
      return false;
    }
  }

  function addEntry(entry) {
    const entries = loadAll();
    const record = {
      id: `FL-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
      completedAt: new Date().toISOString(),
      originIata: entry.originIata,
      originCity: entry.originCity,
      originCountry: entry.originCountry,
      originLat: entry.originLat,
      originLon: entry.originLon,
      destIata: entry.destIata,
      destCity: entry.destCity,
      destCountry: entry.destCountry,
      destLat: entry.destLat,
      destLon: entry.destLon,
      airlineIata: entry.airlineIata,
      airlineName: entry.airlineName,
      airlineZh: entry.airlineZh || "",
      airlineColor: entry.airlineColor || "#38bdf8",
      flightNumber: entry.flightNumber,
      aircraftCode: entry.aircraftCode,
      aircraftName: entry.aircraftName,
      seat: entry.seat || "12A",
      blockDurationMin: entry.blockDurationMin,
      actualWallSec: Math.round(entry.actualWallSec || 0),
      distanceKm: Math.round(entry.distanceKm || 0),
      distanceNm: Math.round(entry.distanceNm || 0),
      speedMode: entry.speedMode || "1x",
      focusGoal: (entry.focusGoal || "").trim(),
      status: entry.status || "arrived",
    };
    entries.unshift(record);
    saveAll(entries);
    return record;
  }

  function removeEntry(id) {
    const entries = loadAll().filter((e) => e.id !== id);
    saveAll(entries);
    return entries;
  }

  function clearAll() {
    saveAll([]);
  }

  function getStats(entries = null) {
    const list = entries || loadAll();
    const airportsSet = new Set();
    const countriesSet = new Set();
    const airlinesSet = new Set();
    let totalBlockMin = 0;
    let totalDistanceKm = 0;
    let totalWallSec = 0;

    for (const e of list) {
      if (e.originIata) airportsSet.add(e.originIata);
      if (e.destIata) airportsSet.add(e.destIata);
      if (e.originCountry) countriesSet.add(e.originCountry);
      if (e.destCountry) countriesSet.add(e.destCountry);
      if (e.airlineIata) airlinesSet.add(e.airlineIata);
      totalBlockMin += Number(e.blockDurationMin || 0);
      totalDistanceKm += Number(e.distanceKm || 0);
      totalWallSec += Number(e.actualWallSec || 0);
    }

    return {
      flightCount: list.length,
      totalBlockMin,
      totalWallSec,
      totalDistanceKm,
      uniqueAirports: airportsSet.size,
      uniqueCountries: countriesSet.size,
      uniqueAirlines: airlinesSet.size,
    };
  }

  function exportJson() {
    const entries = loadAll();
    const blob = new Blob([JSON.stringify(entries, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `focus-flight-logbook-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  global.FocusLogbook = {
    loadAll,
    addEntry,
    removeEntry,
    clearAll,
    getStats,
    exportJson,
  };
})(window);
