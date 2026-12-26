// Tuning data and pitch math (shared by the page and the tests)
const NOTES = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"];
// MIDI numbers for strings 5, 4, 3, 2, 1
const TUNINGS = [
  { name: "Open G", midi: [67,50,55,59,62] },
  { name: "Double C", midi: [67,48,55,60,62] },
  { name: "Sawmill", midi: [67,50,55,60,62] },
  { name: "Open D", midi: [66,50,54,57,62] },
  { name: "Standard C", midi: [67,48,55,59,62] },
];
const freqOf = m => 440 * Math.pow(2, (m - 69) / 12);
const noteOf = m => NOTES[m % 12];
const centsBetween = (f, target) => 1200 * Math.log2(f / target);

// YIN pitch detection. Returns Hz, or null for quiet or unclear sound.
function detectPitch(buf, rate, { min = 60, max = 1200, threshold = 0.15, gate = 0.0015 } = {}) {
  let power = 0;
  for (const v of buf) power += v * v;
  if (Math.sqrt(power / buf.length) < gate) return null;
  const tauMax = Math.min(Math.floor(rate / min), buf.length >> 1);
  const tauMin = Math.floor(rate / max), size = buf.length - tauMax;
  const d = new Float32Array(tauMax + 1);
  d[0] = 1;
  let sum = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    let s = 0;
    for (let i = 0; i < size; i++) { const x = buf[i] - buf[i + tau]; s += x * x; }
    sum += s;
    d[tau] = sum ? s * tau / sum : 1;
  }
  for (let tau = Math.max(tauMin, 2); tau < tauMax; tau++) {
    if (d[tau] >= threshold) continue;
    while (tau + 1 < tauMax && d[tau + 1] < d[tau]) tau++;
    const a = d[tau - 1], b = d[tau], c = d[tau + 1], bend = a - 2 * b + c;
    return rate / (tau + (bend ? (a - c) / (2 * bend) : 0));
  }
  return null;
}

// Index (0 = 5th string) of the target closest in pitch
function nearestString(f, targets) {
  let best = 0;
  targets.forEach((t, i) => { if (Math.abs(centsBetween(f, t)) < Math.abs(centsBetween(f, targets[best]))) best = i; });
  return best;
}
if (typeof module !== "undefined") module.exports = { TUNINGS, freqOf, noteOf, centsBetween, detectPitch, nearestString };
