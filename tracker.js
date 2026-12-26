// Turns snapshots from the mic into "which string, and how far out".
// 1. A long-window spectrum, with whatever was sounding before the pluck (hum, a neighbor's note) set aside.
// 2. The string is chosen once per pluck, from how well each string's overtones explain the sound.
// 3. The pitch is agreed between that string's overtones over the last moments of the note.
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

// What is new since just before the pluck, so that a string still ringing from earlier does not vote
function since(mag, before) {
  if (!before) return mag;
  const fresh = new Float32Array(mag.length);
  let added = 0, all = 0;
  for (let k = 0; k < mag.length; k++) { fresh[k] = Math.max(0, mag[k] - before[k]); added += fresh[k] * fresh[k]; all += mag[k] * mag[k]; }
  return added > 0.25 * all ? fresh : mag;   // a soft repeat of the same note adds little: use everything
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

// What each overtone of one string says about its pitch, in cents from the target.
// On a real banjo they do not quite agree, and the lowest one is often faint and pulled off.
function overtones(mag, quiet, rate, i, targets, expect) {
  const found = [];
  for (let h = 1; h <= 6 && h * targets[i] < 4500; h++) {
    const stretch = h * Math.sqrt((1 + 3e-5 * h * h) / (1 + 3e-5));   // strings are a little stiff
    const p = expect ? peakNear(mag, quiet, rate, stretch * expect, 22) : peakNear(mag, quiet, rate, stretch * targets[i], h === 1 ? 150 : 100);
    if (p) found.push({ h, cents: PT.centsBetween(p.f / stretch, targets[i]), amp: p.amp, snr: p.snr });
  }
  const strongest = Math.max(0, ...found.map(x => x.amp));
  return found.filter(x => x.amp > 0.07 * strongest).map(x => ({ ...x, share: x.amp / strongest }));
}

const middle = list => { const s = [...list].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// Can a lower string, ringing along, put one of its own overtones here? (The G's 3rd lands on the D's 2nd.)
function shared(i, h, targets) {
  return targets.some((t, j) => {
    const m = Math.round(h * targets[i] / t);
    return j !== i && t < targets[i] && m <= 6 && Math.abs(PT.centsBetween(h * targets[i], m * t)) < 35;
  });
}

// One figure from the last moments of a note. A strong fundamental is the pitch; when it is faint,
// the steady overtones that no other string can be producing decide instead.
function combine(history, targets) {
  const parts = [];
  for (let h = 1; h <= 6; h++) {
    const seen = history.map(frame => frame.find(x => x.h === h)).filter(Boolean);
    if (!seen.length) continue;
    const value = middle(seen.map(x => x.cents)), wander = middle(seen.map(x => Math.abs(x.cents - value)));
    const share = seen.reduce((t, x) => t + x.share, 0) / history.length;
    let weight = Math.sqrt(share) * (seen.length / history.length) / (1 + (wander / 2.5) ** 2) / Math.sqrt(h);
    if (h > 1 && shared(history.i, h, targets)) weight *= 0.2;
    parts.push({ h, value, weight, share });
  }
  if (!parts.length) return null;
  // the fundamental leads when it is loud and the overtones broadly back it up
  const first = parts.find(p => p.h === 1), others = parts.filter(p => p.h > 1);
  if (first) first.weight *= first.share < 0.5 ? first.share : !others.length || Math.abs(first.value - middle(others.map(p => p.value))) < 8 ? 2 : 0.2;
  parts.sort((a, b) => a.value - b.value);
  let seen = 0;
  const half = parts.reduce((t, p) => t + p.weight, 0) / 2, centre = parts.find(p => (seen += p.weight) >= half).value;
  // blend the ones near the middle one, fading out those further away
  let total = 0, sum = 0;
  for (const p of parts) { const w = p.weight * Math.exp(-(((p.value - centre) / 5) ** 2)); total += w; sum += w * p.value; }
  return sum / total;
}

function createTracker() {
  let floor = 0, level = 0, quiet = null, held = null, sum = null, frames = 0, sinceNote = 0, stronger = 0;
  let previous = null, before = null, history = [], fullest = 0, turned = 0, good = 0, shown = null, cents = 0, lastRead = -1e9, pluckedAt = -1e9;
  const clear = () => { held = null; sum = null; frames = 0; history = []; fullest = 0; turned = 0; stronger = 0; good = 0; };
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
      const onset = loud > Math.max(0.003, level * 1.5, floor * 3);
      if (onset) { if (now - pluckedAt > 300) before = previous; clear(); pluckedAt = now; }
      level = loud;
      const mag = spectrum(buf);
      previous = mag;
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
      let i = locked ?? held, frame = null;
      if (far) {
        i = far.i;
        frame = [{ h: 1, cents: PT.centsBetween(far.f, targets[i]), share: 1, snr: 99 }];
      } else {
        if (i === null) {
          const c = chooseString(since(mag, before), quiet, rate, targets), top = Math.max(...c.scores);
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
        if (i !== null) {
          const last = history.i === i && history.length > 3 ? targets[i] * 2 ** (cents / 1200) : null;
          frame = overtones(mag, quiet, rate, i, targets, shown === i ? last : null);
          if (last && !frame.length) frame = overtones(mag, quiet, rate, i, targets, null);
          // a bump from handling the banjo has no family of overtones
          if (!frame.length || (frame.length < 2 && frame[0].snr < 40)) return stale();
        }
        if (!frame) return stale();
      }
      if (history.i !== i) history = Object.assign([], { i });
      // a nearly dead note wanders: keep the answer it gave while it was strong
      const strength = Math.hypot(...frame.map(x => x.amp || 0));
      fullest = Math.max(fullest, strength);
      if (history.length >= 8 && strength < 0.15 * fullest) return stale();
      history.push(frame);
      if (history.length > 30) history.shift();
      // a turning peg moves every overtone: forget the old pitch at once
      turned = history.length > 3 && Math.abs(combine(Object.assign([frame], { i }), targets) - combine(history, targets)) > 7 ? turned + 1 : 0;
      if (turned >= 3) { history = Object.assign(history.slice(-3), { i }); turned = 0; }
      const value = combine(history, targets);
      if (Math.abs(value) < 140) good++;
      lastRead = now;
      // say nothing new until three looks in a row agree, so a bump or a scrape is not read as a note
      const first = shown !== i;
      const looks = history.slice(-3).map(x => combine(Object.assign([x], { i }), targets));
      if (history.length < 2 || (first && (history.length < 3 || Math.max(...looks) - Math.min(...looks) > 12))) return shown === null ? null : { i: shown, cents, live: false };
      // hold small flickers still, follow a turning peg at once
      cents = shown === i ? cents + (value - cents) * (Math.abs(value - cents) < 2 ? 0.3 : 0.7) : value;
      shown = i;
      return { i, cents, live: true };
    },
  };
}
if (typeof module !== "undefined") module.exports = createTracker;
