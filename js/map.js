/**
 * Focus Flight — Interactive Offline Vector Aviation World Map
 * Renders Natural Earth 110m landmasses, aviation graticule, great-circle arcs
 * with seamless antimeridian (Pacific) wrapping, animated aircraft icon,
 * zoom/pan interactions, and personal logbook route network.
 */
(function (global) {
  "use strict";

  const DEG2RAD = Math.PI / 180;
  const MAX_LAT = 82;

  function clampLat(lat) {
    return Math.max(-MAX_LAT, Math.min(MAX_LAT, lat));
  }

  // Normalized Mercator X in [-0.5, 0.5] (can extend beyond for wrapped longitudes)
  function lonToNormX(lon) {
    return lon / 360;
  }

  // Normalized Mercator Y (0 at equator, positive southward)
  function latToNormY(lat) {
    const rad = clampLat(lat) * DEG2RAD;
    return -Math.log(Math.tan(Math.PI / 4 + rad / 2)) / (2 * Math.PI);
  }

  function normYToLat(ny) {
    const rad = 2 * Math.atan(Math.exp(-ny * 2 * Math.PI)) - Math.PI / 2;
    return rad / DEG2RAD;
  }

  // Unwrap an array of {lat, lon} points so consecutive longitudes never jump by > 180 deg
  function unwrapTrack(points) {
    if (!points || points.length === 0) return [];
    const out = [{ lat: points[0].lat, lon: points[0].lon }];
    for (let i = 1; i < points.length; i++) {
      let lon = points[i].lon;
      const prev = out[i - 1].lon;
      while (lon - prev > 180) lon -= 360;
      while (lon - prev < -180) lon += 360;
      out.push({ lat: points[i].lat, lon });
    }
    return out;
  }

  class FlightRadarMap {
    constructor(canvas, options = {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext("2d");
      this.interactive = options.interactive !== false;
      this.landPolys = (global.FOCUS_FLIGHT_DATA && global.FOCUS_FLIGHT_DATA.worldLand) || [];
      this.majorHubs = (global.FocusAviation ? global.FocusAviation.airports.slice(0, 95) : []);

      // Camera state in normalized Mercator coordinates
      this.centerLon = 128;
      this.centerLat = 26;
      this.zoom = 1.4; // 1.0 = full world width fits canvas width
      this.minZoom = 1.0;
      this.maxZoom = 18.0;
      this.autoFollow = false;

      // Active single route data
      this.origin = null;
      this.dest = null;
      this.unwrappedTrack = [];
      this.planeState = null; // { lat, lon, distFrac, phaseId, accentColor }
      this.accentColor = "#38bdf8";

      // Logbook network mode
      this.networkRoutes = null; // array of { origin, dest, color, count }

      // Interaction state
      this._dragging = false;
      this._lastX = 0;
      this._lastY = 0;
      this._pulsePhase = 0;
      this._rafId = null;
      this._width = 600;
      this._height = 360;
      this._dpr = Math.min(global.devicePixelRatio || 1, 2);

      this._bindEvents();
      this.resize();
    }

    _bindEvents() {
      this._onResize = () => {
        this.resize();
        this.render();
      };
      global.addEventListener("resize", this._onResize);

      if (typeof ResizeObserver !== "undefined" && this.canvas.parentElement) {
        this._ro = new ResizeObserver(() => {
          this.resize();
          this.render();
        });
        this._ro.observe(this.canvas.parentElement);
      }

      if (!this.interactive) return;

      this.canvas.addEventListener("wheel", (e) => {
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
        this.zoomBy(factor, e.offsetX, e.offsetY);
      }, { passive: false });

      this.canvas.addEventListener("pointerdown", (e) => {
        this._dragging = true;
        this._lastX = e.clientX;
        this._lastY = e.clientY;
        this.autoFollow = false;
        if (this.onAutoFollowChange) this.onAutoFollowChange(false);
        this.canvas.setPointerCapture(e.pointerId);
      });

      this.canvas.addEventListener("pointermove", (e) => {
        if (!this._dragging) return;
        const dx = e.clientX - this._lastX;
        const dy = e.clientY - this._lastY;
        this._lastX = e.clientX;
        this._lastY = e.clientY;

        const worldPx = this._getWorldPixelSize();
        this.centerLon -= (dx / worldPx) * 360;
        // Wrap centerLon smoothly into [-180, 180]
        this.centerLon = ((((this.centerLon + 180) % 360) + 360) % 360) - 180;

        const curNy = latToNormY(this.centerLat);
        const nextNy = Math.max(-0.42, Math.min(0.42, curNy - dy / worldPx));
        this.centerLat = clampLat(normYToLat(nextNy));
        this.render();
      });

      const stopDrag = (e) => {
        if (!this._dragging) return;
        this._dragging = false;
        try { this.canvas.releasePointerCapture(e.pointerId); } catch (_) {}
      };
      this.canvas.addEventListener("pointerup", stopDrag);
      this.canvas.addEventListener("pointercancel", stopDrag);
    }

    resize() {
      const parent = this.canvas.parentElement;
      if (!parent) return;
      const rect = parent.getBoundingClientRect();
      if (rect.width < 10 || rect.height < 10) return;
      this._width = Math.round(rect.width);
      this._height = Math.round(rect.height);
      this._dpr = Math.min(global.devicePixelRatio || 1, 2);
      this.canvas.width = Math.round(this._width * this._dpr);
      this.canvas.height = Math.round(this._height * this._dpr);
    }

    _getWorldPixelSize() {
      return Math.max(this._width, this._height * 1.45) * this.zoom;
    }

    project(lat, lon, lonShift = 0) {
      const worldPx = this._getWorldPixelSize();
      const cx = lonToNormX(this.centerLon);
      const cy = latToNormY(this.centerLat);
      const px = (lonToNormX(lon + lonShift) - cx) * worldPx + this._width / 2;
      const py = (latToNormY(lat) - cy) * worldPx + this._height / 2;
      return [px, py];
    }

    // Choose best 360-deg wrap shift so a given longitude is closest to centerLon
    bestShiftForLon(lon) {
      let best = 0;
      let minDiff = Math.abs(lon - this.centerLon);
      for (const s of [-360, 360, -720, 720]) {
        const d = Math.abs(lon + s - this.centerLon);
        if (d < minDiff) {
          minDiff = d;
          best = s;
        }
      }
      return best;
    }

    zoomBy(factor, anchorX = null, anchorY = null) {
      const nextZoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom * factor));
      if (Math.abs(nextZoom - this.zoom) < 1e-4) return;

      if (anchorX !== null && anchorY !== null) {
        const oldWorld = this._getWorldPixelSize();
        const dx = anchorX - this._width / 2;
        const dy = anchorY - this._height / 2;
        const targetLon = this.centerLon + (dx / oldWorld) * 360;
        const targetNy = latToNormY(this.centerLat) + dy / oldWorld;

        this.zoom = nextZoom;
        const newWorld = this._getWorldPixelSize();
        this.centerLon = targetLon - (dx / newWorld) * 360;
        this.centerLon = ((((this.centerLon + 180) % 360) + 360) % 360) - 180;
        this.centerLat = clampLat(normYToLat(Math.max(-0.42, Math.min(0.42, targetNy - dy / newWorld))));
      } else {
        this.zoom = nextZoom;
      }
      this.render();
    }

    setAutoFollow(enabled) {
      this.autoFollow = Boolean(enabled);
      if (this.autoFollow && this.planeState) {
        this.centerLon = this.planeState.lon;
        this.centerLat = clampLat(this.planeState.lat);
        if (this.zoom < 2.2) this.zoom = 2.6;
        this.render();
      }
    }

    setRoute(origin, dest, accentColor = "#38bdf8", fit = true) {
      this.networkRoutes = null;
      this.origin = origin;
      this.dest = dest;
      this.accentColor = accentColor || "#38bdf8";
      if (origin && dest && global.FocusAviation) {
        const rawPts = global.FocusAviation.sampleGreatCircle(origin.lat, origin.lon, dest.lat, dest.lon, 110);
        this.unwrappedTrack = unwrapTrack(rawPts);
        if (fit) this.fitRoute();
      } else {
        this.unwrappedTrack = [];
      }
      this.render();
    }

    setPlaneState(state) {
      this.planeState = state;
      if (this.autoFollow && state) {
        this.centerLon = state.lon;
        this.centerLat = clampLat(state.lat);
      }
      this.render();
    }

    fitRoute() {
      if (!this.unwrappedTrack || this.unwrappedTrack.length < 2) {
        this.centerLon = 128;
        this.centerLat = 26;
        this.zoom = 1.4;
        this.render();
        return;
      }

      let minX = Infinity, maxX = -Infinity;
      let minY = Infinity, maxY = -Infinity;
      for (const p of this.unwrappedTrack) {
        const nx = lonToNormX(p.lon);
        const ny = latToNormY(p.lat);
        if (nx < minX) minX = nx;
        if (nx > maxX) maxX = nx;
        if (ny < minY) minY = ny;
        if (ny > maxY) maxY = ny;
      }

      const midX = (minX + maxX) / 2;
      const midY = (minY + maxY) / 2;
      let midLon = midX * 360;
      midLon = ((((midLon + 180) % 360) + 360) % 360) - 180;

      this.centerLon = midLon;
      this.centerLat = clampLat(normYToLat(midY));

      const spanX = Math.max(0.015, maxX - minX);
      const spanY = Math.max(0.015, maxY - minY);
      const baseWorld = Math.max(this._width, this._height * 1.45);
      const padW = this._width * 0.66;
      const padH = this._height * 0.56;

      const zx = padW / (spanX * baseWorld);
      const zy = padH / (spanY * baseWorld);
      this.zoom = Math.max(1.05, Math.min(9.5, Math.min(zx, zy)));
      this.render();
    }

    setNetworkRoutes(entries) {
      this.origin = null;
      this.dest = null;
      this.planeState = null;
      this.unwrappedTrack = [];

      const byKey = new Map();
      for (const e of entries || []) {
        if (typeof e.originLat !== "number" || typeof e.destLat !== "number") continue;
        const key = `${e.originIata}-${e.destIata}`;
        if (!byKey.has(key)) {
          const pts = global.FocusAviation
            ? unwrapTrack(global.FocusAviation.sampleGreatCircle(e.originLat, e.originLon, e.destLat, e.destLon, 64))
            : [];
          byKey.set(key, {
            originIata: e.originIata,
            originLat: e.originLat,
            originLon: e.originLon,
            destIata: e.destIata,
            destLat: e.destLat,
            destLon: e.destLon,
            color: e.airlineColor || "#38bdf8",
            track: pts,
            count: 1,
          });
        } else {
          byKey.get(key).count += 1;
        }
      }
      this.networkRoutes = Array.from(byKey.values());
      this.centerLon = this.networkRoutes.length ? this.networkRoutes[0].originLon : 120;
      this.centerLat = 24;
      this.zoom = 1.15;
      this.render();
    }

    startPulse() {
      if (this._rafId) return;
      const loop = () => {
        this._pulsePhase = (this._pulsePhase + 0.03) % (Math.PI * 2);
        if (this.planeState) this.render();
        this._rafId = global.requestAnimationFrame(loop);
      };
      this._rafId = global.requestAnimationFrame(loop);
    }

    stopPulse() {
      if (this._rafId) {
        global.cancelAnimationFrame(this._rafId);
        this._rafId = null;
      }
    }

    render() {
      const ctx = this.ctx;
      const w = this._width;
      const h = this._height;
      if (w < 10 || h < 10) return;

      ctx.save();
      ctx.scale(this._dpr, this._dpr);

      // 1. Deep cockpit radar ocean background
      const bg = ctx.createRadialGradient(w * 0.5, h * 0.45, 20, w * 0.5, h * 0.5, Math.max(w, h) * 0.85);
      bg.addColorStop(0, "#0b1526");
      bg.addColorStop(1, "#050912");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // 2. Graticule grid
      this._drawGraticule(ctx, w, h);

      // 3. Landmasses (wrapped at -360, 0, +360 so Pacific/Atlantic never clip!)
      this._drawLand(ctx, w, h);

      // 4. Subtle global hub radar blips
      this._drawMajorHubs(ctx, w, h);

      // 5. Logbook network OR active single flight route
      if (this.networkRoutes) {
        this._drawNetworkRoutes(ctx);
      } else if (this.origin && this.dest && this.unwrappedTrack.length > 1) {
        this._drawActiveFlight(ctx);
      }

      ctx.restore();
    }

    _drawGraticule(ctx, w, h) {
      const step = this.zoom > 5 ? 5 : this.zoom > 2.5 ? 15 : 30;
      ctx.save();
      ctx.lineWidth = 0.7;

      // Latitude lines
      for (let lat = -60; lat <= 75; lat += step) {
        const [, y] = this.project(lat, this.centerLon, 0);
        if (y < -2 || y > h + 2) continue;
        ctx.strokeStyle = lat === 0 ? "rgba(56, 189, 248, 0.14)" : "rgba(148, 163, 184, 0.06)";
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      // Longitude lines across wraps
      for (const shift of [-360, 0, 360]) {
        for (let lon = -180; lon < 180; lon += step) {
          const [x] = this.project(0, lon, shift);
          if (x < -2 || x > w + 2) continue;
          ctx.strokeStyle = lon === 0 ? "rgba(56, 189, 248, 0.12)" : "rgba(148, 163, 184, 0.06)";
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, h);
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    _drawLand(ctx, w, h) {
      ctx.save();
      ctx.fillStyle = "#111e33";
      ctx.strokeStyle = "rgba(96, 145, 200, 0.28)";
      ctx.lineWidth = Math.min(1.25, 0.65 + this.zoom * 0.08);
      ctx.lineJoin = "round";

      for (const shift of [-360, 0, 360]) {
        // Quick viewport cull for this world copy
        const [leftX] = this.project(0, -180, shift);
        const [rightX] = this.project(0, 180, shift);
        if (rightX < -40 || leftX > w + 40) continue;

        ctx.beginPath();
        for (let i = 0; i < this.landPolys.length; i++) {
          const ring = this.landPolys[i];
          if (!ring || ring.length < 3) continue;
          for (let j = 0; j < ring.length; j++) {
            const [px, py] = this.project(ring[j][1], ring[j][0], shift);
            if (j === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
        }
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    _drawMajorHubs(ctx, w, h) {
      ctx.save();
      ctx.fillStyle = "rgba(148, 163, 184, 0.24)";
      for (const shift of [-360, 0, 360]) {
        for (let i = 0; i < this.majorHubs.length; i++) {
          const ap = this.majorHubs[i];
          const [x, y] = this.project(ap.lat, ap.lon, shift);
          if (x < -4 || x > w + 4 || y < -4 || y > h + 4) continue;
          ctx.beginPath();
          ctx.arc(x, y, 1.4, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();
    }

    _drawNetworkRoutes(ctx) {
      const airportsDrawn = new Map();

      for (const rt of this.networkRoutes) {
        if (!rt.track || rt.track.length < 2) continue;
        const midLon = rt.track[Math.floor(rt.track.length / 2)].lon;
        const shift = this.bestShiftForLon(midLon);

        ctx.save();
        ctx.strokeStyle = "rgba(56, 189, 248, 0.55)";
        ctx.lineWidth = Math.min(3, 1.35 + rt.count * 0.35);
        ctx.shadowColor = "rgba(56, 189, 248, 0.45)";
        ctx.shadowBlur = 8;
        ctx.beginPath();
        rt.track.forEach((p, idx) => {
          const [x, y] = this.project(p.lat, p.lon, shift);
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.stroke();
        ctx.restore();

        const first = rt.track[0];
        const last = rt.track[rt.track.length - 1];
        airportsDrawn.set(rt.originIata, this.project(first.lat, first.lon, shift));
        airportsDrawn.set(rt.destIata, this.project(last.lat, last.lon, shift));
      }

      for (const [iata, [x, y]] of airportsDrawn.entries()) {
        this._drawAirportMarker(ctx, x, y, iata, "#38bdf8", false);
      }
    }

    _drawActiveFlight(ctx) {
      const track = this.unwrappedTrack;
      const midPt = track[Math.floor(track.length / 2)];
      const shift = this.bestShiftForLon(midPt.lon);

      const projected = track.map((p) => this.project(p.lat, p.lon, shift));
      const distFrac = this.planeState ? Math.max(0, Math.min(1, this.planeState.distFrac)) : 0;

      // Split track into flown & remaining segments
      const splitFloat = distFrac * (projected.length - 1);
      const splitIdx = Math.floor(splitFloat);
      const fracBetween = splitFloat - splitIdx;

      let planePos = projected[0];
      let screenAngle = 0;

      if (projected.length >= 2) {
        if (distFrac <= 0) {
          planePos = projected[0];
          screenAngle = Math.atan2(projected[1][1] - projected[0][1], projected[1][0] - projected[0][0]);
        } else if (distFrac >= 1) {
          const n = projected.length;
          planePos = projected[n - 1];
          screenAngle = Math.atan2(projected[n - 1][1] - projected[n - 2][1], projected[n - 1][0] - projected[n - 2][0]);
        } else {
          const p0 = projected[splitIdx];
          const p1 = projected[Math.min(projected.length - 1, splitIdx + 1)];
          planePos = [
            p0[0] + (p1[0] - p0[0]) * fracBetween,
            p0[1] + (p1[1] - p0[1]) * fracBetween,
          ];
          screenAngle = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]);
        }
      }

      // Remaining planned track (dashed)
      ctx.save();
      ctx.strokeStyle = this.planeState ? "rgba(148, 163, 184, 0.45)" : "rgba(56, 189, 248, 0.75)";
      ctx.lineWidth = this.planeState ? 1.8 : 2.2;
      ctx.setLineDash([6, 6]);
      ctx.beginPath();
      if (this.planeState && distFrac > 0 && distFrac < 1) {
        ctx.moveTo(planePos[0], planePos[1]);
        for (let i = splitIdx + 1; i < projected.length; i++) {
          ctx.lineTo(projected[i][0], projected[i][1]);
        }
      } else if (!this.planeState || distFrac === 0) {
        for (let i = 0; i < projected.length; i++) {
          if (i === 0) ctx.moveTo(projected[i][0], projected[i][1]);
          else ctx.lineTo(projected[i][0], projected[i][1]);
        }
      }
      ctx.stroke();
      ctx.restore();

      // Flown glowing contrail
      if (this.planeState && distFrac > 0) {
        ctx.save();
        ctx.strokeStyle = "#38bdf8";
        ctx.lineWidth = 2.8;
        ctx.shadowColor = "rgba(56, 189, 248, 0.75)";
        ctx.shadowBlur = 12;
        ctx.beginPath();
        ctx.moveTo(projected[0][0], projected[0][1]);
        for (let i = 1; i <= splitIdx; i++) {
          ctx.lineTo(projected[i][0], projected[i][1]);
        }
        ctx.lineTo(planePos[0], planePos[1]);
        ctx.stroke();
        ctx.restore();
      } else if (!this.planeState) {
        // Preview mode subtle glow under route
        ctx.save();
        ctx.strokeStyle = "rgba(56, 189, 248, 0.22)";
        ctx.lineWidth = 6;
        ctx.beginPath();
        for (let i = 0; i < projected.length; i++) {
          if (i === 0) ctx.moveTo(projected[i][0], projected[i][1]);
          else ctx.lineTo(projected[i][0], projected[i][1]);
        }
        ctx.stroke();
        ctx.restore();
      }

      // Origin & Destination markers
      const origPt = projected[0];
      const destPt = projected[projected.length - 1];
      this._drawAirportMarker(ctx, origPt[0], origPt[1], this.origin.iata, "#10b981", true);
      this._drawAirportMarker(ctx, destPt[0], destPt[1], this.dest.iata, "#f59e0b", true);

      // Live Aircraft Marker
      if (this.planeState) {
        this._drawAircraftIcon(ctx, planePos[0], planePos[1], screenAngle);
      } else if (projected.length > 4) {
        // Preview directional chevron at midpoint
        const m = Math.floor(projected.length / 2);
        const ang = Math.atan2(projected[m + 1][1] - projected[m - 1][1], projected[m + 1][0] - projected[m - 1][0]);
        this._drawAircraftIcon(ctx, projected[m][0], projected[m][1], ang, true);
      }
    }

    _drawAirportMarker(ctx, x, y, iata, color, showPill) {
      ctx.save();
      // Outer ring
      ctx.beginPath();
      ctx.arc(x, y, 7, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(7, 11, 18, 0.7)";
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // Core dot
      ctx.beginPath();
      ctx.arc(x, y, 3, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();

      if (showPill) {
        ctx.font = '700 11px "JetBrains Mono", "Cascadia Mono", Consolas, monospace';
        const textW = ctx.measureText(iata).width;
        const pillW = textW + 12;
        const pillH = 20;
        const px = Math.max(6, Math.min(this._width - pillW - 6, x - pillW / 2));
        // Avoid colliding with top map overlay bar
        const py = y < 62 ? y + 12 : y - 28;

        ctx.fillStyle = "rgba(8, 14, 26, 0.88)";
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        this._roundRect(ctx, px, py, pillW, pillH, 5);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = "#f8fafc";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(iata, px + pillW / 2, py + pillH / 2 + 0.5);
      }
      ctx.restore();
    }

    _drawAircraftIcon(ctx, x, y, angleRad, isPreview = false) {
      ctx.save();
      ctx.translate(x, y);

      if (!isPreview) {
        // Pulsing radar ring around live plane
        const pulse = (Math.sin(this._pulsePhase) + 1) * 0.5;
        ctx.beginPath();
        ctx.arc(0, 0, 12 + pulse * 10, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(56, 189, 248, ${0.42 - pulse * 0.34})`;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }

      ctx.rotate(angleRad);
      const s = isPreview ? 0.82 : 1.05;
      ctx.scale(s, s);

      ctx.shadowColor = "rgba(56, 189, 248, 0.9)";
      ctx.shadowBlur = isPreview ? 6 : 14;
      ctx.fillStyle = isPreview ? "#e0f2fe" : "#ffffff";

      // Clean swept-wing commercial jetliner silhouette pointing right (+X)
      ctx.beginPath();
      ctx.moveTo(12, 0);        // Nose
      ctx.lineTo(5, 1.8);
      ctx.lineTo(-2, 11);       // Right wingtip
      ctx.lineTo(-4.8, 10.5);
      ctx.lineTo(-1.2, 1.8);
      ctx.lineTo(-8, 1.4);
      ctx.lineTo(-11.5, 5.2);   // Right tailplane
      ctx.lineTo(-13, 4.8);
      ctx.lineTo(-10.8, 0);
      ctx.lineTo(-13, -4.8);    // Left tailplane
      ctx.lineTo(-11.5, -5.2);
      ctx.lineTo(-8, -1.4);
      ctx.lineTo(-1.2, -1.8);
      ctx.lineTo(-4.8, -10.5);  // Left wingtip
      ctx.lineTo(-2, -11);
      ctx.lineTo(5, -1.8);
      ctx.closePath();
      ctx.fill();

      ctx.restore();
    }

    _roundRect(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.arcTo(x + w, y, x + w, y + h, r);
      ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r);
      ctx.arcTo(x, y, x + w, y, r);
      ctx.closePath();
    }

    destroy() {
      this.stopPulse();
      global.removeEventListener("resize", this._onResize);
      if (this._ro) this._ro.disconnect();
    }
  }

  global.FlightRadarMap = FlightRadarMap;
})(window);
