/**
 * Focus Flight — Web Audio API Cabin Ambience Synthesizer
 * Generates soft, realistic pressurized aircraft cabin white noise:
 * - Warm brown/pink noise filtered for cabin airflow & HVAC hum
 * - Subtle low-frequency turbofan engine drone that responds to flight phase
 * - Authentic soft dual-tone airline cabin chime on phase transitions
 */
(function (global) {
  "use strict";

  class CabinAudioEngine {
    constructor() {
      this.ctx = null;
      this.isPlaying = false;
      this.volume = 0.42;
      this.chimeEnabled = true;
      this.currentPhase = "boarding";

      this.masterGain = null;
      this.airFilter = null;
      this.airGain = null;
      this.engineFilter = null;
      this.engineGain = null;
      this.rumbleOsc = null;
      this.rumbleGain = null;
      this._nodes = [];
    }

    _ensureContext() {
      if (this.ctx) return true;
      const AudioCtx = global.AudioContext || global.webkitAudioContext;
      if (!AudioCtx) return false;
      this.ctx = new AudioCtx();
      return true;
    }

    _createNoiseBuffer(durationSec, type) {
      const sampleRate = this.ctx.sampleRate;
      const length = Math.floor(sampleRate * durationSec);
      const buffer = this.ctx.createBuffer(2, length, sampleRate);

      for (let ch = 0; ch < 2; ch++) {
        const data = buffer.getChannelData(ch);
        if (type === "brown") {
          let last = 0;
          for (let i = 0; i < length; i++) {
            const white = Math.random() * 2 - 1;
            last = (last + 0.022 * white) / 1.022;
            data[i] = last * 3.1;
          }
        } else {
          // Voss-McCartney / Paul Kellet pink noise approximation
          let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
          for (let i = 0; i < length; i++) {
            const white = Math.random() * 2 - 1;
            b0 = 0.99886 * b0 + white * 0.0555179;
            b1 = 0.99332 * b1 + white * 0.0750759;
            b2 = 0.96900 * b2 + white * 0.1538520;
            b3 = 0.86650 * b3 + white * 0.3104856;
            b4 = 0.55000 * b4 + white * 0.5329522;
            b5 = -0.7616 * b5 - white * 0.0168980;
            data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.095;
            b6 = white * 0.115926;
          }
        }
        // Smooth seamless loop crossfade at edges (last 0.1s)
        const fadeSamples = Math.min(Math.floor(sampleRate * 0.1), Math.floor(length / 8));
        for (let i = 0; i < fadeSamples; i++) {
          const t = i / fadeSamples;
          data[length - fadeSamples + i] = data[length - fadeSamples + i] * (1 - t) + data[i] * t;
        }
      }
      return buffer;
    }

    start() {
      if (!this._ensureContext()) return false;
      if (this.ctx.state === "suspended") {
        this.ctx.resume();
      }
      if (this.isPlaying) return true;

      const now = this.ctx.currentTime;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.setValueAtTime(0.0001, now);
      this.masterGain.gain.exponentialRampToValueAtTime(Math.max(0.001, this.volume * 0.65), now + 1.1);
      this.masterGain.connect(this.ctx.destination);

      // Layer 1: Soft Cabin Airflow / Pressurization (pink noise -> warm bandpass)
      const pinkBuf = this._createNoiseBuffer(6, "pink");
      const airSrc = this.ctx.createBufferSource();
      airSrc.buffer = pinkBuf;
      airSrc.loop = true;

      this.airFilter = this.ctx.createBiquadFilter();
      this.airFilter.type = "lowpass";
      this.airFilter.frequency.setValueAtTime(520, now);
      this.airFilter.Q.setValueAtTime(0.65, now);

      const airHighpass = this.ctx.createBiquadFilter();
      airHighpass.type = "highpass";
      airHighpass.frequency.setValueAtTime(110, now);

      this.airGain = this.ctx.createGain();
      this.airGain.gain.setValueAtTime(0.45, now);

      airSrc.connect(airHighpass);
      airHighpass.connect(this.airFilter);
      this.airFilter.connect(this.airGain);
      this.airGain.connect(this.masterGain);
      airSrc.start(now);

      // Layer 2: Deep Fuselage / Jet Engine Drone (brown noise -> lowpass)
      const brownBuf = this._createNoiseBuffer(6, "brown");
      const engSrc = this.ctx.createBufferSource();
      engSrc.buffer = brownBuf;
      engSrc.loop = true;

      this.engineFilter = this.ctx.createBiquadFilter();
      this.engineFilter.type = "lowpass";
      this.engineFilter.frequency.setValueAtTime(165, now);
      this.engineFilter.Q.setValueAtTime(0.9, now);

      this.engineGain = this.ctx.createGain();
      this.engineGain.gain.setValueAtTime(0.65, now);

      engSrc.connect(this.engineFilter);
      this.engineFilter.connect(this.engineGain);
      this.engineGain.connect(this.masterGain);
      engSrc.start(now);

      // Layer 3: Subtle harmonic turbofan hum (very gentle sine @ ~94 Hz)
      this.rumbleOsc = this.ctx.createOscillator();
      this.rumbleOsc.type = "sine";
      this.rumbleOsc.frequency.setValueAtTime(94, now);

      this.rumbleGain = this.ctx.createGain();
      this.rumbleGain.gain.setValueAtTime(0.025, now);

      this.rumbleOsc.connect(this.rumbleGain);
      this.rumbleGain.connect(this.masterGain);
      this.rumbleOsc.start(now);

      this._nodes = [airSrc, engSrc, this.rumbleOsc];
      this.isPlaying = true;
      this.setPhase(this.currentPhase);
      return true;
    }

    stop() {
      if (!this.isPlaying || !this.ctx) return;
      const now = this.ctx.currentTime;
      try {
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setValueAtTime(Math.max(0.0001, this.masterGain.gain.value), now);
        this.masterGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
      } catch (_) {}

      const nodesToStop = this._nodes.slice();
      this._nodes = [];
      this.isPlaying = false;

      setTimeout(() => {
        for (const n of nodesToStop) {
          try { n.stop(); } catch (_) {}
          try { n.disconnect(); } catch (_) {}
        }
      }, 500);
    }

    toggle() {
      if (this.isPlaying) {
        this.stop();
        return false;
      }
      return this.start();
    }

    setVolume(val) {
      this.volume = Math.max(0, Math.min(1, Number(val)));
      if (this.isPlaying && this.masterGain && this.ctx) {
        const now = this.ctx.currentTime;
        this.masterGain.gain.setTargetAtTime(Math.max(0.0001, this.volume * 0.65), now, 0.08);
      }
    }

    setPhase(phaseId) {
      this.currentPhase = phaseId;
      if (!this.isPlaying || !this.ctx || !this.airFilter || !this.engineFilter) return;

      const now = this.ctx.currentTime;
      // Gently sculpt cabin soundscape by flight phase
      const profiles = {
        boarding: { airFreq: 380, airGain: 0.30, engFreq: 110, engGain: 0.22, oscFreq: 76, oscGain: 0.01 },
        taxiOut:  { airFreq: 430, airGain: 0.36, engFreq: 145, engGain: 0.48, oscFreq: 86, oscGain: 0.02 },
        takeoff:  { airFreq: 690, airGain: 0.56, engFreq: 245, engGain: 0.85, oscFreq: 114, oscGain: 0.036 },
        cruise:   { airFreq: 520, airGain: 0.46, engFreq: 165, engGain: 0.62, oscFreq: 94, oscGain: 0.022 },
        descent:  { airFreq: 470, airGain: 0.42, engFreq: 145, engGain: 0.50, oscFreq: 88, oscGain: 0.018 },
        taxiIn:   { airFreq: 400, airGain: 0.34, engFreq: 130, engGain: 0.38, oscFreq: 82, oscGain: 0.014 },
        arrived:  { airFreq: 320, airGain: 0.22, engFreq: 95,  engGain: 0.14, oscFreq: 70, oscGain: 0.004 },
      };
      const p = profiles[phaseId] || profiles.cruise;

      this.airFilter.frequency.setTargetAtTime(p.airFreq, now, 0.6);
      this.airGain.gain.setTargetAtTime(p.airGain, now, 0.6);
      this.engineFilter.frequency.setTargetAtTime(p.engFreq, now, 0.6);
      this.engineGain.gain.setTargetAtTime(p.engGain, now, 0.6);
      if (this.rumbleOsc && this.rumbleGain) {
        this.rumbleOsc.frequency.setTargetAtTime(p.oscFreq, now, 0.6);
        this.rumbleGain.gain.setTargetAtTime(p.oscGain, now, 0.6);
      }
    }

    // Authentic subtle Airbus/Boeing cabin seatbelt chime (ding-dong)
    playCabinChime(type = "double") {
      if (!this.chimeEnabled) return;
      if (!this.isPlaying) return; // Only chime when audio is enabled by user
      if (!this._ensureContext()) return;
      if (this.ctx.state === "suspended") this.ctx.resume();

      const now = this.ctx.currentTime;
      const vol = Math.max(0.03, this.volume * 0.14);

      const tone = (freq, startOffset, dur) => {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + startOffset);

        gain.gain.setValueAtTime(0.0001, now + startOffset);
        gain.gain.linearRampToValueAtTime(vol, now + startOffset + 0.018);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + dur);

        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now + startOffset);
        osc.stop(now + startOffset + dur + 0.04);
      };

      if (type === "single") {
        tone(880, 0, 0.75);
      } else {
        // Classic aircraft HI-LO chime (G5 -> E5)
        tone(783.99, 0, 0.55);
        tone(659.25, 0.32, 0.85);
      }
    }
  }

  global.FocusAudio = new CabinAudioEngine();
})(window);
