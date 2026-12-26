// Turns snapshots from the mic into "which string, and how far out".
// 1. A long-window spectrum, with whatever was sounding before the pluck (hum, a neighbor's note) set aside.
// 2. The string is chosen once per pluck, from how well each string's overtones explain the sound.
// 3. The pitch comes from that string's own fundamental, or its 2nd or 3rd overtone if the mic barely hears it.
const PT = typeof require !== "undefined" ? require("./pitch.js") : { detectPitch, centsBetween, nearestString };

const SIZE = 8192, FFT = 32768;
const hann = Float64Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (SIZE - 1)));
const cosT = Float64Array.from({ length: FFT / 2 }, (_, i) => Math.cos(2 * Math.PI * i / FFT));
const sinT = Float64Array.from({ length: FFT / 2 }, (_, i) => -Math.sin(2 * Math.PI * i / FFT));
const re = new Float64Array(FFT), im = new Float64Array(FFT);

function spectrum(buf) {
  re.fill(0); im.fill(0);
  for (let i = 0; i < SIZE; i++) re[i] = buf[i] * hann[i];
  for (let i = 1, j = 0; i < FFT; i++) {
    let bit = FFT >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; }
  }
  for (let len = 2; len <= FFT; len <<= 1) {
    const half = len >> 1, step = FFT / len;
    for (let i = 0; i < FFT; i += len) for (let k = 0; k < half; k++) {
      const c = cosT[k * step], s = sinT[k * step], a = i + k, b = a + half;
      const x = re[b] * c - im[b] * s, y = re[b] * s + im[b] * c;
      re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
    }
  }
  const mag = new Float32Array(3300);   // up to about 4.8 kHz
  for (let k = 0; k < mag.length; k++) mag[k] = Math.hypot(re[k], im[k]);
  return mag;
}

// The strongest real peak within `reach` cents of f, placed between bins by fitting a curve
function peakNear(mag, quiet, rate, f, reach) {
  const bin = rate / FFT, lo = Math.max(2, Math.floor(f * 2 ** (-reach / 1200) / bin)), hi = Math.min(mag.length - 2, Math.ceil(f * 2 ** (reach / 1200) / bin));
  let best = 0;
  for (let k = lo; k <= hi; k++) if (mag[k] >= mag[k - 1] && mag[k] > mag[k + 1] && (!best || mag[k] > mag[best]) && !(quiet && mag[k] < 2.2 * quiet[k])) best = k;
  if (!best) return null;
  const around = Array.from(mag.subarray(Math.max(0, best - 90), best + 90)).sort((a, b) => a - b);
  const snr = mag[best] / (around[around.length >> 1] + 1e-9);
  if (snr < 5) return null;
  const a = Math.log(mag[best - 1] + 1e-12), b = Math.log(mag[best]), c = Math.log(mag[best + 1] + 1e-12);
  const shift = 0.5 * (a - c) / (a - 2 * b + c || 1);
  return { f: (best + shift) * bin, amp: mag[best], snr };
}

// How well a string's overtones account for what is sounding
function score(mag, quiet, rate, i, targets) {
  let total = 0;
  for (let h = 1; h <= 4; h++) {
    const p = peakNear(mag, quiet, rate, h * targets[i], 150);
    if (!p) continue;
    const off = PT.centsBetween(p.f / h, targets[i]);
    total += p.amp / Math.sqrt(h) * Math.exp(-((off / 90) ** 2));
  }
  return total;
}

// Strings an octave apart share every overtone of the upper one; only the lower one has the 1st and 3rd
function octaveMate(i, targets) {
  return targets.findIndex((t, n) => n !== i && Math.abs(Math.abs(PT.centsBetween(t, targets[i])) - 1200) < 60);
}

function chooseString(mag, quiet, rate, targets) {
  const scores = targets.map((_, i) => score(mag, quiet, rate, i, targets));
  let best = scores.indexOf(Math.max(...scores));
  const mate = octaveMate(best, targets);
  if (mate >= 0) {
    const [lo, hi] = targets[best] < targets[mate] ? [best, mate] : [mate, best];
    const amp = h => peakNear(mag, quiet, rate, h * targets[lo], 70)?.amp || 0;
    const even = Math.hypot(amp(2), amp(4));
    best = amp(3) > 0.07 * even || amp(1) > 0.35 * even ? lo : hi;
  }
  return { i: best, scores };
}

// The plain pitch of what is loudest, if it is nowhere near the string (or any string) in any octave
function farOut(buf, mag, quiet, rate, targets, locked) {
  const rough = PT.detectPitch(buf.subarray(SIZE - 4096), rate);
  if (!rough) return null;
  const miss = t => Math.abs(((PT.centsBetween(rough, t) % 1200) + 1800) % 1200 - 600);
  const i = locked ?? PT.nearestString(rough, targets);
  if (locked === null ? targets.some(t => miss(t) < 140) : miss(targets[i]) < 140) return null;
  const found = peakNear(mag, quiet, rate, rough, 40);
  let loudest = 0;
  for (let k = Math.floor(60 * FFT / rate); k < mag.length; k++) if (mag[k] > loudest && !(quiet && mag[k] < 2.2 * quiet[k])) loudest = mag[k];
  return found && found.amp > 0.5 * loudest ? { i, f: found.f } : null;
}

// Frequency of one string's fundamental, or null if it cannot be measured well
function measure(mag, quiet, rate, i, targets, expect) {
  const mate = octaveMate(i, targets), lower = mate >= 0 && targets[i] < targets[mate];
  const p = [1, 2, 3].map(h => {
    const found = (expect && peakNear(mag, quiet, rate, h * expect, 25)) || peakNear(mag, quiet, rate, h * targets[i], h === 1 ? 160 : 140);
    // strings are a little stiff, so overtones sit slightly high
    return found && { ...found, f1: found.f / h / Math.sqrt((1 + 5e-5 * h * h) / (1 + 5e-5)) };
  });
  const strongest = Math.max(0, ...p.map(x => x?.amp || 0));
  const agree = (a, b) => a && b && Math.abs(PT.centsBetween(a.f1, b.f1)) < 12;
  const good = (x, share) => x && x.snr > 8 && x.amp > share * strongest;
  const [one, two, three] = p;
  // lower of an octave pair: the upper string has nothing at this fundamental, so trust it even when faint
  if (lower && good(one, 0.03)) return one.f1;
  // upper of a pair: the other string's overtones land on its 1st and 2nd, so its 3rd is the cleanest
  if (mate >= 0 && !lower) return good(one, 0.6) ? one.f1 : [three, two, one].find(x => good(x, 0.08))?.f1 ?? null;
  if (good(one, 0.12) || (one && one.snr > 8 && (agree(one, two) || agree(one, three)))) return one.f1;
  return [two, three, one].find(x => x && x.amp > 0.12 * strongest)?.f1 ?? null;
}

function createTracker() {
  let floor = 0, level = 0, quiet = null, held = null, sum = null, frames = 0, sinceNote = 0, stronger = 0;
  let recent = [], good = 0, shown = null, cents = 0, lastRead = -1e9, pluckedAt = -1e9;
  const clear = () => { held = null; sum = null; frames = 0; recent = []; stronger = 0; good = 0; };
  return {
    size: SIZE, step: 50, green: 2,
    reset() { clear(); shown = null; level = 0; },
    push(buf, rate, now, targets, locked = null) {
      // loudness of the newest 40 ms, to notice a pluck quickly
      const n = Math.min(SIZE, Math.round(rate * 0.04));
      let power = 0;
      for (let i = SIZE - n; i < SIZE; i++) power += buf[i] * buf[i];
      const loud = Math.sqrt(power / n);
      floor = Math.max(1e-5, floor ? Math.min(floor * 1.015, loud) : Math.min(loud, 0.01));
      if (loud > Math.max(0.003, level * 1.5, floor * 3)) { clear(); pluckedAt = now; }
      level = loud;
      const mag = spectrum(buf);
      const ringing = loud > Math.max(0.0015, floor * 1.8);
      if (!ringing && now - pluckedAt > 400 && loud < 0.012) {
        // nothing is being played: remember what the room sounds like
        if (++sinceNote > 4) { quiet = quiet ? quiet.map((q, k) => 0.8 * q + 0.2 * mag[k]) : mag.slice(); }
      } else sinceNote = 0;
      const stale = () => {
        if (shown !== null && now - lastRead > 2500) { shown = null; clear(); }
        return shown === null ? null : { i: shown, cents, live: false };
      };
      // wait until the pick noise and the first sag in pitch have mostly left the window
      if (loud < 0.0012 || pluckedAt < 0 || now - pluckedAt < 200) return stale();

      // Far out of tune, as after restringing: the overtones land in the wrong places, so go by the plain pitch
      const far = good < 3 ? farOut(buf, mag, quiet, rate, targets, locked) : null;
      let i = locked ?? held, f = null;
      if (far) {
        ({ i, f } = far);
      } else {
        if (i === null) {
          const c = chooseString(mag, quiet, rate, targets), top = Math.max(...c.scores);
          if (top > 0) {
            sum = sum ? sum.map((v, k) => v + c.scores[k]) : c.scores;
            frames++;
            i = c.i;
            if (frames >= 3) held = i;
          }
        } else if (locked === null) {
          // a soft pluck of another string can slip by without a jump in loudness
          const c = chooseString(mag, quiet, rate, targets);
          const other = c.i !== held && c.i !== octaveMate(held, targets) && c.scores[c.i] > 3 * c.scores[held];
          stronger = other ? stronger + 1 : 0;
          if (stronger >= 5) { clear(); return stale(); }
        }
        const expect = recent.length > 2 && recent.i === i ? targets[i] * 2 ** (recent.at(-1) / 1200) : null;
        if (i !== null) f = measure(mag, quiet, rate, i, targets, expect);
        if (f === null) return stale();
      }
      const off = PT.centsBetween(f, targets[i]);
      if (Math.abs(off) < 140) good++;
      if (recent.length && (recent.i !== i || Math.abs(off - recent.at(-1)) > 40)) recent = [];
      recent = Object.assign([...recent, off].slice(-5), { i });
      lastRead = now;
      if (recent.length < 2) return shown === null ? null : { i: shown, cents, live: false };
      const sorted = [...recent].sort((a, b) => a - b), mid = sorted.length >> 1;
      const value = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
      // hold small flickers still, follow a turning peg at once
      cents = shown === i ? cents + (value - cents) * (Math.abs(value - cents) < 2 ? 0.3 : 0.7) : value;
      shown = i;
      return { i, cents, live: true };
    },
  };
}
if (typeof module !== "undefined") module.exports = createTracker;
