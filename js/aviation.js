/**
 * Focus Flight — Core Aviation Engine
 * Handles global airport indexing/search, Haversine & great-circle geodesics,
 * real route & regional airline matching, realistic flight numbers,
 * aircraft fleet pairing, and multi-phase block-time flight physics.
 */
(function (global) {
  "use strict";

  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;
  const EARTH_RADIUS_KM = 6371.0088;
  const KM_TO_NM = 0.5399568;

  // Unpack compact tuples into ergonomic objects once at startup
  const raw = global.FOCUS_FLIGHT_DATA || {};

  const airports = (raw.airports || []).map((a) => {
    const obj = {
      iata: a[0],
      name: a[1],
      city: a[2],
      country: a[3],
      iso: a[4],
      region: a[5],
      lat: a[6],
      lon: a[7],
      tzOffset: a[8],
      tzName: a[9],
      hubScore: a[10],
      size: a[11], // 'L' | 'M' | 'S'
      zh: a[12] || "",
    };
    obj._search = `${obj.iata} ${obj.city} ${obj.name} ${obj.country} ${obj.zh}`.toLowerCase();
    return obj;
  });

  const airportByIata = new Map();
  for (const ap of airports) {
    airportByIata.set(ap.iata, ap);
  }

  const airlines = (raw.airlines || []).map((al) => ({
    iata: al[0],
    icao: al[1],
    name: al[2],
    zh: al[3] || "",
    iso: al[4],
    region: al[5],
    routeCount: al[6],
    color: al[7],
    fleetGroup: al[8],
    intlCapable: Boolean(al[9]),
  }));

  const airlineByIata = new Map();
  const airlinesByIso = new Map();
  const airlinesByRegion = new Map();
  for (const al of airlines) {
    airlineByIata.set(al.iata, al);
    if (al.iso) {
      if (!airlinesByIso.has(al.iso)) airlinesByIso.set(al.iso, []);
      airlinesByIso.get(al.iso).push(al);
    }
    if (al.region) {
      if (!airlinesByRegion.has(al.region)) airlinesByRegion.set(al.region, []);
      airlinesByRegion.get(al.region).push(al);
    }
  }

  const routes = raw.routes || {};
  const aircraftList = raw.aircraft || [];
  const aircraftByCode = new Map(aircraftList.map((ac) => [ac.code, ac]));

  // -------------------------------------------------------------------------
  // Fast Bilingual Global Airport Search
  // -------------------------------------------------------------------------
  const FEATURED_HUBS = ["TPE", "TSA", "HND", "NRT", "KIX", "CTS", "ICN", "HKG", "SIN", "LHR", "JFK", "LAX", "SFO", "CDG", "SYD", "DXB"];

  function searchAirports(query, limit = 18) {
    const q = (query || "").trim().toLowerCase();
    if (!q) {
      return FEATURED_HUBS.map((c) => airportByIata.get(c)).filter(Boolean).slice(0, limit);
    }

    const tokens = q.split(/\s+/).filter(Boolean);
    const matches = [];

    for (let i = 0; i < airports.length; i++) {
      const ap = airports[i];
      const hay = ap._search;
      let ok = true;
      for (let t = 0; t < tokens.length; t++) {
        if (!hay.includes(tokens[t])) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;

      let score = ap.hubScore;
      const iataLow = ap.iata.toLowerCase();
      const cityLow = ap.city.toLowerCase();
      if (iataLow === q) score += 100000;
      else if (iataLow.startsWith(q)) score += 15000;
      if (cityLow === q || (ap.zh && ap.zh.toLowerCase().split(" ").includes(q))) score += 12000;
      else if (cityLow.startsWith(q) || (ap.zh && ap.zh.toLowerCase().includes(q))) score += 5000;
      if (ap.country.toLowerCase().startsWith(q)) score += 1800;

      matches.push({ ap, score });
    }

    matches.sort((a, b) => b.score - a.score);
    return matches.slice(0, limit).map((m) => m.ap);
  }

  // -------------------------------------------------------------------------
  // Geodesic & Great-Circle Mathematics
  // -------------------------------------------------------------------------
  function haversineKm(lat1, lon1, lat2, lon2) {
    const dLat = (lat2 - lat1) * DEG2RAD;
    const dLon = (lon2 - lon1) * DEG2RAD;
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * DEG2RAD) * Math.cos(lat2 * DEG2RAD) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
    return EARTH_RADIUS_KM * c;
  }

  function bearingDeg(lat1, lon1, lat2, lon2) {
    const phi1 = lat1 * DEG2RAD;
    const phi2 = lat2 * DEG2RAD;
    const dLam = (lon2 - lon1) * DEG2RAD;
    const y = Math.sin(dLam) * Math.cos(phi2);
    const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLam);
    return ((Math.atan2(y, x) * RAD2DEG) + 360) % 360;
  }

  function interpolateGreatCircle(lat1, lon1, lat2, lon2, f) {
    const clamped = Math.max(0, Math.min(1, f));
    if (clamped <= 0) {
      return { lat: lat1, lon: lon1, bearing: bearingDeg(lat1, lon1, lat2, lon2) };
    }
    if (clamped >= 1) {
      const back = bearingDeg(lat2, lon2, lat1, lon1);
      return { lat: lat2, lon: lon2, bearing: (back + 180) % 360 };
    }

    const phi1 = lat1 * DEG2RAD;
    const lam1 = lon1 * DEG2RAD;
    const phi2 = lat2 * DEG2RAD;
    const lam2 = lon2 * DEG2RAD;

    const x1 = Math.cos(phi1) * Math.cos(lam1);
    const y1 = Math.cos(phi1) * Math.sin(lam1);
    const z1 = Math.sin(phi1);

    const x2 = Math.cos(phi2) * Math.cos(lam2);
    const y2 = Math.cos(phi2) * Math.sin(lam2);
    const z2 = Math.sin(phi2);

    const dot = Math.max(-1, Math.min(1, x1 * x2 + y1 * y2 + z1 * z2));
    const omega = Math.acos(dot);

    if (omega < 1e-6) {
      return { lat: lat1, lon: lon1, bearing: 0 };
    }

    const sinOmega = Math.sin(omega);
    const a = Math.sin((1 - clamped) * omega) / sinOmega;
    const b = Math.sin(clamped * omega) / sinOmega;

    const x = a * x1 + b * x2;
    const y = a * y1 + b * y2;
    const z = a * z1 + b * z2;

    const lat = Math.atan2(z, Math.sqrt(x * x + y * y)) * RAD2DEG;
    const lon = Math.atan2(y, x) * RAD2DEG;

    // Bearing toward destination from current point
    const bearing = bearingDeg(lat, lon, lat2, lon2);
    return { lat, lon, bearing };
  }

  function sampleGreatCircle(lat1, lon1, lat2, lon2, segments = 96) {
    const pts = [];
    for (let i = 0; i <= segments; i++) {
      const p = interpolateGreatCircle(lat1, lon1, lat2, lon2, i / segments);
      pts.push(p);
    }
    return pts;
  }

  // Deterministic lightweight hash for consistent taxi times, gates & flight numbers
  function stableHash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  // -------------------------------------------------------------------------
  // Realistic Airline Matching (Direct Routes Priority -> Smart Regional)
  // -------------------------------------------------------------------------
  function getAirlinesForRoute(origin, dest) {
    if (!origin || !dest || origin.iata === dest.iata) {
      return { source: "none", airlines: [] };
    }

    const key = `${origin.iata}-${dest.iata}`;
    const directCodes = routes[key];
    const isDomestic = Boolean(origin.iso && origin.iso === dest.iso);

    if (directCodes && directCodes.length > 0) {
      const list = directCodes
        .map((code) => airlineByIata.get(code))
        .filter(Boolean)
        .map((al) => Object.assign({}, al, { matchType: "direct" }));
      if (list.length > 0) {
        return { source: "direct", isDomestic, airlines: list };
      }
    }

    // Fallback: Intelligent country & region carrier matching
    const distKm = haversineKm(origin.lat, origin.lon, dest.lat, dest.lon);
    const picked = [];
    const seen = new Set();

    const addCarrier = (al, reason) => {
      if (!al || seen.has(al.iata)) return;
      seen.add(al.iata);
      picked.push(Object.assign({}, al, { matchType: reason }));
    };

    if (isDomestic) {
      // Strictly domestic carriers from that country ONLY (excluding international-only long-haul subsidiaries)
      const INTL_ONLY_CARRIERS = new Set(["ZG", "NQ", "D7", "TR"]);
      const countryCarriers = (airlinesByIso.get(origin.iso) || []).filter((a) => !INTL_ONLY_CARRIERS.has(a.iata));
      // For very short hops (< 450 km), bump regional/turboprop carriers slightly higher when appropriate
      countryCarriers.sort((a, b) => {
        const aReg = distKm < 420 && a.fleetGroup === "regional_prop" ? 40 : 0;
        const bReg = distKm < 420 && b.fleetGroup === "regional_prop" ? 40 : 0;
        return b.routeCount + bReg - (a.routeCount + aReg);
      });
      for (const al of countryCarriers.slice(0, 8)) {
        addCarrier(al, "domestic");
      }
      // If an obscure micro-nation has zero listed carriers, pick nearest regional carrier
      if (picked.length === 0) {
        const regCarriers = (airlinesByRegion.get(origin.region) || []).slice(0, 5);
        for (const al of regCarriers) addCarrier(al, "regional");
      }
      return { source: "smart_domestic", isDomestic: true, airlines: picked };
    }

    // International fallback: prioritize international-capable carriers from origin & destination countries
    const originCarriers = (airlinesByIso.get(origin.iso) || []).filter((a) => a.intlCapable);
    const destCarriers = (airlinesByIso.get(dest.iso) || []).filter((a) => a.intlCapable);

    // Filter out pure narrowbody LCCs for ultra-long-haul (> 6500 km) unless nothing else exists
    const filterByDistance = (list) => {
      if (distKm <= 6200) return list;
      const longHaul = list.filter((a) =>
        ["full_wide", "jp_full", "starlux", "b787_only", "sq_wide", "ek_wide", "a330_wide", "lcc_wide"].includes(a.fleetGroup)
      );
      return longHaul.length > 0 ? longHaul : list;
    };

    const oFiltered = filterByDistance(originCarriers);
    const dFiltered = filterByDistance(destCarriers);

    // Interleave origin and destination flag/major carriers cleanly
    const maxLen = Math.max(oFiltered.length, dFiltered.length);
    for (let i = 0; i < maxLen && picked.length < 8; i++) {
      if (oFiltered[i]) addCarrier(oFiltered[i], "country");
      if (dFiltered[i] && picked.length < 8) addCarrier(dFiltered[i], "country");
    }

    // If still fewer than 4, add top regional international carriers
    if (picked.length < 4) {
      const regPool = filterByDistance(
        [...(airlinesByRegion.get(origin.region) || []), ...(airlinesByRegion.get(dest.region) || [])].filter(
          (a) => a.intlCapable
        )
      );
      regPool.sort((a, b) => b.routeCount - a.routeCount);
      for (const al of regPool) {
        if (picked.length >= 6) break;
        addCarrier(al, "regional");
      }
    }

    return { source: "smart_intl", isDomestic: false, airlines: picked };
  }

  // -------------------------------------------------------------------------
  // Realistic Flight Number Generation
  // -------------------------------------------------------------------------
  const FAMOUS_FLIGHT_NUMBERS = {
    "TPE-NRT": { BR: ["198", "196", "184"], CI: ["100", "104", "108"], JX: ["800", "802", "804"], JL: ["802", "804"], NH: ["824"], IT: ["200", "202"], MM: ["620", "622"], GK: ["012"], CX: ["450"], TR: ["898"] },
    "NRT-TPE": { BR: ["197", "195", "183"], CI: ["101", "105", "109"], JX: ["801", "803", "805"], JL: ["809", "805"], NH: ["823"], IT: ["201", "203"], MM: ["621", "623"], GK: ["011"], CX: ["451"], TR: ["899"] },
    "TSA-HND": { BR: ["192", "190"], CI: ["220", "222"], JL: ["096", "098"], NH: ["852", "854"] },
    "HND-TSA": { BR: ["191", "189"], CI: ["221", "223"], JL: ["097", "099"], NH: ["851", "853"] },
    "TPE-KIX": { BR: ["132", "178", "130"], CI: ["156", "172", "152"], JX: ["820", "822"], IT: ["210", "212"], MM: ["022", "028"], CX: ["564"], JL: ["816"] },
    "HND-CTS": { JL: ["503", "505", "509", "515"], NH: ["051", "055", "059", "065"], BC: ["703", "709", "715"], HD: ["015", "019", "025"] },
    "CTS-HND": { JL: ["504", "508", "514", "520"], NH: ["054", "058", "064", "070"], BC: ["704", "710", "716"], HD: ["016", "020", "026"] },
    "HND-ITM": { JL: ["103", "107", "113", "119"], NH: ["015", "019", "025", "031"] },
    "HND-FUK": { JL: ["305", "311", "317"], NH: ["243", "247", "253"], BC: ["003", "007", "011"], "7G": ["041", "045"] },
    "HND-OKA": { JL: ["901", "905", "913"], NH: ["463", "467", "473"], BC: ["511", "515"], "6J": ["097"] },
    "TPE-LAX": { BR: ["012", "016", "006"], CI: ["006", "008"], JX: ["002"] },
    "TPE-SFO": { BR: ["018", "028"], CI: ["004"], JX: ["012"], UA: ["872"] },
    "TPE-LHR": { BR: ["067"], CI: ["081"] },
    "TPE-SIN": { SQ: ["877", "879"], BR: ["215", "225"], CI: ["753"], JX: ["741"], TR: ["899"] },
    "TPE-ICN": { KE: ["186", "188"], OZ: ["712"], BR: ["160", "170"], CI: ["160", "162"], IT: ["600"] },
    "TPE-HKG": { CX: ["495", "407", "469"], BR: ["867", "871"], CI: ["903", "909"], JX: ["231", "235"] },
    "JFK-LHR": { BA: ["112", "178", "116"], VS: ["004", "046"], AA: ["100", "106"], DL: ["001", "003"], B6: ["007", "020"] },
    "LHR-JFK": { BA: ["117", "175", "115"], VS: ["003", "045"], AA: ["101", "107"], DL: ["002", "004"], B6: ["008", "021"] },
    "SIN-LHR": { SQ: ["308", "318", "322"], BA: ["012", "016"] },
    "TSA-KNH": { B7: ["8801", "8805", "8811"], AE: ["1261", "1265", "1269"] },
    "TSA-MZG": { B7: ["8601", "8605", "8609"], AE: ["361", "365", "369"] },
  };

  function generateFlightNumber(airline, origin, dest, variantIndex = 0) {
    const key = `${origin.iata}-${dest.iata}`;
    const famous = FAMOUS_FLIGHT_NUMBERS[key] && FAMOUS_FLIGHT_NUMBERS[key][airline.iata];
    if (famous && famous.length > 0) {
      const code = famous[variantIndex % famous.length];
      return `${airline.iata} ${code}`;
    }

    const isDomestic = origin.iso && origin.iso === dest.iso;
    const distKm = haversineKm(origin.lat, origin.lon, dest.lat, dest.lon);
    const eastbound = ((dest.lon - origin.lon + 540) % 360) - 180 >= 0;
    const h = stableHash(`${airline.iata}:${origin.iata}:${dest.iata}:${variantIndex}`);

    let minN = 100;
    let maxN = 899;
    let pad = 3;

    // Carrier-authentic ranges
    if (airline.iata === "B7" && isDomestic) {
      minN = 8600; maxN = 9198; pad = 4;
    } else if (airline.iata === "AE" && isDomestic) {
      minN = 360; maxN = 798; pad = 3;
    } else if (airline.iata === "JL") {
      if (isDomestic) { minN = 101; maxN = 689; pad = 3; }
      else if (distKm > 6000) { minN = 2; maxN = 68; pad = 3; }
      else { minN = 701; maxN = 899; pad = 3; }
    } else if (airline.iata === "NH") {
      if (isDomestic) { minN = 15; maxN = 799; pad = 3; }
      else if (distKm > 6000) { minN = 2; maxN = 228; pad = 3; }
      else { minN = 801; maxN = 889; pad = 3; }
    } else if (airline.iata === "JX") {
      if (distKm > 6000) { minN = 2; maxN = 48; pad = 3; }
      else if (dest.iso === "JP" || origin.iso === "JP") { minN = 800; maxN = 879; pad = 3; }
      else { minN = 701; maxN = 799; pad = 3; }
    } else if (airline.iata === "BR" || airline.iata === "CI") {
      if (distKm > 6500) { minN = 2; maxN = 88; pad = 3; }
      else { minN = 100; maxN = 299; pad = 3; }
    } else if (airline.iata === "SQ" || airline.iata === "CX" || airline.iata === "EK" || airline.iata === "BA" || airline.iata === "QF") {
      if (distKm > 6000) { minN = 1; maxN = 349; pad = 3; }
      else { minN = 400; maxN = 899; pad = 3; }
    } else if (airline.iata === "WN" || airline.iata === "FR" || airline.iata === "U2") {
      minN = 1000; maxN = 4999; pad = 4;
    } else if (isDomestic) {
      minN = 100; maxN = 999; pad = 3;
    } else if (distKm > 6000) {
      minN = 1; maxN = 299; pad = 3;
    } else {
      minN = 300; maxN = 989; pad = 3;
    }

    const span = Math.max(2, maxN - minN);
    let num = minN + (h % span);
    // Aviation convention: even numbers often eastbound/northbound, odd westbound/southbound
    if ((eastbound && num % 2 !== 0) || (!eastbound && num % 2 === 0)) {
      num = num + 1 <= maxN ? num + 1 : num - 1;
    }
    return `${airline.iata} ${String(num).padStart(pad, "0")}`;
  }

  // -------------------------------------------------------------------------
  // Realistic Aircraft Matching by Airline Fleet + Route Distance
  // -------------------------------------------------------------------------
  const FLEET_POOLS = {
    regional_prop: { short: ["AT76", "DH8D"], med: ["E190", "A320"], long: ["A321", "B788"] },
    regional_jet: { short: ["E190", "BCS3", "DH8D"], med: ["E190", "BCS3", "A320"], long: ["A321", "B788"] },
    b737_only: { short: ["B738", "B38M"], med: ["B738", "B38M"], long: ["B38M", "B789"] },
    a320_only: { short: ["A320", "A321"], med: ["A320", "A321"], long: ["A321", "A339"] },
    lcc_narrow: { short: ["A320", "A321", "B738"], med: ["A320", "A321"], long: ["A321", "B789"] },
    lcc_wide: { short: ["A320", "A321"], med: ["A321", "B788", "A333"], long: ["B789", "A339", "B788"] },
    b787_only: { short: ["B788"], med: ["B788", "B789"], long: ["B788", "B789"] },
    a330_wide: { short: ["A333"], med: ["A333", "A339"], long: ["A333", "A339"] },
    starlux: { short: ["A321", "A339"], med: ["A339", "A321", "A359"], long: ["A359", "A35K"] },
    jp_domestic_jet: { short: ["B738", "B763"], med: ["B763", "B738"], long: ["B788"] },
    jp_full: { short: ["B738", "B763", "B788", "A359"], med: ["B788", "B789", "B763", "A321"], long: ["A35K", "B77W", "B789", "A359"] },
    sq_wide: { short: ["B38M", "B78X", "A359"], med: ["B78X", "A359"], long: ["A359", "A388", "B77W"] },
    ek_wide: { short: ["B77W", "A359"], med: ["B77W", "A388", "A359"], long: ["A388", "B77W", "A359"] },
    full_narrow: { short: ["A320", "B738", "E190"], med: ["A321", "B38M", "A320"], long: ["A321", "B788"] },
    full_wide: { short: ["A321", "B738", "A320"], med: ["A333", "A339", "B789", "A321", "B78X"], long: ["B77W", "A359", "B789", "A35K", "A388"] },
  };

  function getRecommendedAircraft(airline, origin, dest, distKm) {
    const fg = (airline && airline.fleetGroup) || "full_wide";
    const pool = FLEET_POOLS[fg] || FLEET_POOLS.full_wide;
    const isDomestic = origin && dest && origin.iso === dest.iso;
    const isMajorTrunk = origin && dest && origin.size === "L" && dest.size === "L";

    let candidates;
    if (distKm < 450 && fg === "regional_prop") {
      candidates = ["AT76", "DH8D"];
    } else if (fg === "jp_full" && isDomestic && isMajorTrunk && distKm >= 400) {
      // Iconic Japanese widebody domestic trunk operations (e.g. HND-CTS/ITM/FUK/OKA)
      candidates = airline.iata === "JL" ? ["A359", "B788", "B763", "B738"] : ["B788", "B789", "B763", "A321"];
    } else if (distKm < 1400) {
      candidates = pool.short;
    } else if (distKm < 4800) {
      candidates = pool.med;
    } else {
      candidates = pool.long;
    }

    // Ensure range sufficiency if possible
    const inRange = candidates
      .map((c) => aircraftByCode.get(c))
      .filter((ac) => ac && ac.maxRangeKm >= distKm * 0.98);

    if (inRange.length > 0) {
      return inRange[0];
    }
    // Fallback to any aircraft capable of the distance
    const capable = aircraftList.filter((ac) => ac.maxRangeKm >= distKm);
    if (capable.length > 0) {
      // Pick closest matching category (prefer B789 / A359 / A35K for ultra-long)
      return capable.find((a) => ["A359", "B789", "A35K", "B77W"].includes(a.code)) || capable[capable.length - 1];
    }
    return aircraftByCode.get("A35K") || aircraftList[aircraftList.length - 1];
  }

  // -------------------------------------------------------------------------
  // Multi-Phase Realistic Flight Block-Time Calculator
  // Phases: Boarding -> Taxi Out -> Takeoff & Climb -> Cruise -> Descent & Approach -> Taxi In -> Arrived
  // -------------------------------------------------------------------------
  function calculateFlightPlan(origin, dest, aircraft) {
    const distanceKm = haversineKm(origin.lat, origin.lon, dest.lat, dest.lon);
    const distanceNm = distanceKm * KM_TO_NM;
    const initialHeading = bearingDeg(origin.lat, origin.lon, dest.lat, dest.lon);
    const h = stableHash(`${origin.iata}-${dest.iata}`);

    // 1. Final Boarding & Cabin Door Arming (1–2 min)
    const boardingMin = distanceKm > 4500 ? 2 : 1;

    // 2. Taxi-out (10–15 min for major hubs, 8–12 min for regional)
    let taxiOutMin;
    if (origin.size === "L") taxiOutMin = 12 + (h % 4); // 12–15 min
    else if (origin.size === "M") taxiOutMin = 10 + (h % 3); // 10–12 min
    else taxiOutMin = 8 + (h % 3); // 8–10 min

    // 3. Taxi-in (8–12 min depending on destination airport size)
    let taxiInMin;
    if (dest.size === "L") taxiInMin = 10 + ((h >> 3) % 3); // 10–12 min
    else if (dest.size === "M") taxiInMin = 8 + ((h >> 3) % 3); // 8–10 min
    else taxiInMin = 7 + ((h >> 3) % 2); // 7–8 min

    // 4. Climb, Cruise & Descent calculation
    // For short hops where distance < climbDist + descentDist, scale altitude & climb/descent proportionally
    let climbDistKm = aircraft.climbDistKm;
    let descentDistKm = aircraft.descentDistKm;
    let climbMin = aircraft.climbMin;
    let descentMin = aircraft.descentMin;
    let cruiseAltFt = aircraft.cruiseAltFt;

    const minCombinedClimbDescent = climbDistKm + descentDistKm;
    if (distanceKm < minCombinedClimbDescent * 1.12) {
      const scale = Math.max(0.22, (distanceKm * 0.82) / minCombinedClimbDescent);
      climbDistKm = Math.round(climbDistKm * scale);
      descentDistKm = Math.round(descentDistKm * scale);
      climbMin = Math.max(4, Math.round(climbMin * Math.pow(scale, 0.72)));
      descentMin = Math.max(5, Math.round(descentMin * Math.pow(scale, 0.72)));
      cruiseAltFt = Math.max(8000, Math.round((cruiseAltFt * Math.min(1, scale * 1.25)) / 1000) * 1000);
    }

    const cruiseDistKm = Math.max(0, distanceKm - climbDistKm - descentDistKm);
    const cruiseMin = Math.max(2, Math.round((cruiseDistKm / aircraft.cruiseKmh) * 60));

    const airborneMin = climbMin + cruiseMin + descentMin;
    const totalBlockMin = boardingMin + taxiOutMin + airborneMin + taxiInMin;

    // Build exact phase timeline (in seconds)
    const phases = [];
    let cursorSec = 0;
    const pushPhase = (id, labelEn, labelZh, durationMin, startDistFrac, endDistFrac) => {
      const durSec = durationMin * 60;
      phases.push({
        id,
        labelEn,
        labelZh,
        durationMin,
        durationSec: durSec,
        startSec: cursorSec,
        endSec: cursorSec + durSec,
        startDistFrac,
        endDistFrac,
      });
      cursorSec += durSec;
    };

    const climbFrac = distanceKm > 0 ? Math.min(0.45, climbDistKm / distanceKm) : 0;
    const descentStartFrac = distanceKm > 0 ? Math.max(climbFrac, 1 - Math.min(0.45, descentDistKm / distanceKm)) : 1;

    pushPhase("boarding", "Boarding", "登機與艙門關閉", boardingMin, 0, 0);
    pushPhase("taxiOut", "Taxi Out", "推出與跑道滑行", taxiOutMin, 0, 0);
    pushPhase("takeoff", "Takeoff & Climb", "起飛與爬升", climbMin, 0, climbFrac);
    pushPhase("cruise", "Cruise", "高空巡航", cruiseMin, climbFrac, descentStartFrac);
    pushPhase("descent", "Descent & Approach", "下降與進場落地", descentMin, descentStartFrac, 1);
    pushPhase("taxiIn", "Taxi In", "落地滑行至登機門", taxiInMin, 1, 1);

    // Deterministic realistic gate & terminal labels
    const terminals = ["T1", "T2", "T3"];
    const depTerminal = origin.size === "L" ? terminals[h % 2] : "T1";
    const arrTerminal = dest.size === "L" ? terminals[(h >> 2) % 2] : "T1";
    const gateLetters = ["A", "B", "C", "D"];
    const depGate = `${gateLetters[h % gateLetters.length]}${1 + ((h >> 4) % 28)}`;
    const arrGate = `${gateLetters[(h >> 5) % gateLetters.length]}${1 + ((h >> 7) % 24)}`;

    const exceedsRange = distanceKm > aircraft.maxRangeKm;

    return {
      distanceKm: Math.round(distanceKm),
      distanceNm: Math.round(distanceNm),
      initialHeading: Math.round(initialHeading),
      cruiseAltFt,
      boardingMin,
      taxiOutMin,
      climbMin,
      cruiseMin,
      descentMin,
      taxiInMin,
      airborneMin,
      totalBlockMin,
      totalBlockSec: cursorSec,
      phases,
      depTerminal,
      arrTerminal,
      depGate,
      arrGate,
      exceedsRange,
    };
  }

  // Evaluate live telemetry at any elapsed flight second
  function evaluateTelemetry(flightPlan, origin, dest, aircraft, elapsedSec) {
    const totalSec = flightPlan.totalBlockSec;
    const clampedSec = Math.max(0, Math.min(totalSec, elapsedSec));
    const remainingSec = Math.max(0, totalSec - clampedSec);
    const overallProgress = totalSec > 0 ? clampedSec / totalSec : 1;

    if (clampedSec >= totalSec) {
      return {
        phaseId: "arrived",
        phaseEn: "Arrived",
        phaseZh: "已抵達登機門",
        phaseProgress: 1,
        overallProgress: 1,
        elapsedSec: totalSec,
        remainingSec: 0,
        distFrac: 1,
        distanceFlownKm: flightPlan.distanceKm,
        distanceRemainingKm: 0,
        altitudeFt: 0,
        speedKmh: 0,
        speedKts: 0,
        heading: Math.round(
          (bearingDeg(dest.lat, dest.lon, origin.lat, origin.lon) + 180) % 360
        ),
        lat: dest.lat,
        lon: dest.lon,
      };
    }

    let phase = flightPlan.phases[flightPlan.phases.length - 1];
    for (let i = 0; i < flightPlan.phases.length; i++) {
      const p = flightPlan.phases[i];
      if (clampedSec >= p.startSec && clampedSec < p.endSec) {
        phase = p;
        break;
      }
    }

    const phaseProgress = phase.durationSec > 0 ? (clampedSec - phase.startSec) / phase.durationSec : 1;
    const distFrac = phase.startDistFrac + (phase.endDistFrac - phase.startDistFrac) * phaseProgress;
    const pos = interpolateGreatCircle(origin.lat, origin.lon, dest.lat, dest.lon, distFrac);

    // Smooth realistic altitude & groundspeed envelopes
    let altitudeFt = 0;
    let speedKmh = 0;

    if (phase.id === "boarding") {
      altitudeFt = 0;
      speedKmh = 0;
    } else if (phase.id === "taxiOut") {
      altitudeFt = 0;
      speedKmh = phaseProgress < 0.15 ? 8 : 26 + Math.sin(phaseProgress * Math.PI * 3) * 4;
    } else if (phase.id === "takeoff") {
      // Ease-out climb curve
      const easeAlt = 1 - Math.pow(1 - phaseProgress, 1.75);
      altitudeFt = Math.round(flightPlan.cruiseAltFt * easeAlt);
      const easeSpd = 1 - Math.pow(1 - phaseProgress, 2.2);
      speedKmh = Math.round(240 + (aircraft.cruiseKmh - 240) * easeSpd);
    } else if (phase.id === "cruise") {
      altitudeFt = flightPlan.cruiseAltFt;
      speedKmh = Math.round(aircraft.cruiseKmh + Math.sin(phaseProgress * Math.PI * 5) * 4);
    } else if (phase.id === "descent") {
      const easeAlt = Math.pow(1 - phaseProgress, 1.45);
      altitudeFt = Math.round(flightPlan.cruiseAltFt * easeAlt);
      const easeSpd = Math.pow(1 - phaseProgress, 1.3);
      speedKmh = Math.round(235 + (aircraft.cruiseKmh - 235) * easeSpd);
    } else if (phase.id === "taxiIn") {
      altitudeFt = 0;
      speedKmh = phaseProgress > 0.85 ? 6 : 22 + Math.sin(phaseProgress * Math.PI * 2) * 3;
    }

    const distanceFlownKm = Math.round(flightPlan.distanceKm * distFrac);
    const distanceRemainingKm = Math.max(0, flightPlan.distanceKm - distanceFlownKm);

    return {
      phaseId: phase.id,
      phaseEn: phase.labelEn,
      phaseZh: phase.labelZh,
      phaseProgress,
      overallProgress,
      elapsedSec: clampedSec,
      remainingSec,
      distFrac,
      distanceFlownKm,
      distanceRemainingKm,
      altitudeFt,
      speedKmh: Math.round(speedKmh),
      speedKts: Math.round(speedKmh * KM_TO_NM),
      heading: Math.round(pos.bearing),
      lat: pos.lat,
      lon: pos.lon,
    };
  }

  // Format local time at an airport given a UTC timestamp (ms)
  function formatAirportLocalTime(utcMs, airport) {
    const offsetHours = typeof airport.tzOffset === "number" && !Number.isNaN(airport.tzOffset) ? airport.tzOffset : 0;
    const localMs = utcMs + offsetHours * 3600 * 1000;
    const d = new Date(localMs);
    const hh = String(d.getUTCHours()).padStart(2, "0");
    const mm = String(d.getUTCMinutes()).padStart(2, "0");
    const sign = offsetHours >= 0 ? "+" : "";
    const tzStr = `UTC${sign}${Number.isInteger(offsetHours) ? offsetHours : offsetHours.toFixed(1)}`;
    return { timeStr: `${hh}:${mm}`, tzStr, dateObj: d };
  }

  function formatDurationHM(totalMin) {
    const mins = Math.max(0, Math.round(totalMin));
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    if (h === 0) return `${m}m`;
    return `${h}h ${String(m).padStart(2, "0")}m`;
  }

  function formatCountdown(totalSec) {
    const s = Math.max(0, Math.ceil(totalSec));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
  }

  global.FocusAviation = {
    airports,
    airportByIata,
    airlines,
    airlineByIata,
    routes,
    aircraftList,
    aircraftByCode,
    searchAirports,
    haversineKm,
    bearingDeg,
    interpolateGreatCircle,
    sampleGreatCircle,
    getAirlinesForRoute,
    generateFlightNumber,
    getRecommendedAircraft,
    calculateFlightPlan,
    evaluateTelemetry,
    formatAirportLocalTime,
    formatDurationHM,
    formatCountdown,
    KM_TO_NM,
  };
})(window);
