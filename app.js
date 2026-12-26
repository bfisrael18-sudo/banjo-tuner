const $ = id => document.getElementById(id);
let saved = {};
try { saved = JSON.parse(localStorage.getItem("banjo") || "{}") || {}; } catch {}
let tuning = TUNINGS[saved.tuning] ? saved.tuning : 0;
let capo = saved.capo >= 0 && saved.capo <= 7 ? saved.capo : 0;
let locked = null;            // string index held by the player, or null for auto
let audio, stream, source, analyser, frame, starting = false, started = 0, peak = 0;
let tone, mutedUntil = 0, recent = [], lastHeard = 0, lastRun = 0;
let target = 0, shownCents = 0, speed = 0, inTune = false, shown = null, smooth = 0, hearing = false;
let banjo = null, view = "pegs";
let lastSignal = 0, retries = 0, reviving = false;   // for a mic that goes silent
let held = null, votes = [], others = 0, level = 0;   // the string this pluck belongs to

const midiOf = i => TUNINGS[tuning].midi[i] + capo;
const targets = () => [0,1,2,3,4].map(i => freqOf(midiOf(i)));
const label = i => i === 0 ? noteOf(midiOf(i)).toLowerCase() : noteOf(midiOf(i));
const ORD = ["5th", "4th", "3rd", "2nd", "1st"];

/* ---------- string buttons over the banjo ---------- */
const pegs = ORD.map((ord, i) => {
  const b = document.createElement("button");
  b.className = "peg"; b.id = `peg${i}`; b.innerHTML = `<b></b><small>${ord}</small><i></i>`;
  b.onclick = () => {
    locked = locked === i ? null : i;
    clearMeter(idleText()); draw();
    if (locked !== null) play(targets()[i]); else { tone?.stop(); mutedUntil = 0; }
  };
  $("pegs").append(b);
  return b;
});
// lights the chosen (or heard) string on the screen and on the banjo
function lightUp() {
  const i = locked ?? shown;
  const off = shown !== null && !inTune;
  pegs.forEach((b, n) => {
    b.classList.toggle("on", n === i);
    b.classList.toggle("good", n === i && shown !== null && inTune);
    b.querySelector("i").textContent = n === shown && off ? (smooth < 0 ? "▲" : "▼") : "";
  });
  banjo?.light(i ?? -1, shown !== null && inTune ? "#1fbf5a" : "#d67800");
}

function draw() {
  localStorage.setItem("banjo", JSON.stringify({ tuning, capo }));
  $("tuningName").textContent = TUNINGS[tuning].name;
  pegs.forEach((b, i) => {
    b.querySelector("b").textContent = label(i);
    b.setAttribute("aria-label", `${ORD[i]} string, ${noteOf(midiOf(i))}. ${i === locked ? "Chosen. Tap for auto" : "Choose and play"}`);
  });
  $("auto").setAttribute("aria-pressed", locked === null);
  $("auto").textContent = locked === null ? "Auto" : `${ORD[locked]} chosen`;
  $("capoText").textContent = capo ? `Capo ${capo}` : "No capo";
  $("fifth").textContent = capo ? `Spike 5th string at fret ${5 + capo}` : "";
  $("foot").textContent = `${TUNINGS[tuning].name.toUpperCase()} · 440`;
  lightUp();
}

/* ---------- the round tuner ---------- */
const point = (a, r) => [195 + r * Math.sin(a * Math.PI / 180), 190 - r * Math.cos(a * Math.PI / 180)];
const SEGS = [];
function buildTuner() {
  for (let i = -10; i <= 10; i++) {
    const a = i * 8.4, r0 = 108 - (i ? 0 : 6), r1 = 138 + (i ? 0 : 8);
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", `M${point(a - 2.7, r0)}L${point(a - 3.1, r1)}L${point(a + 3.1, r1)}L${point(a + 2.7, r0)}Z`);
    $("segs").append(p);
    SEGS.push(p);
  }
}
let lastLit = "";
// the lights sweep toward the reading like a weighted needle, then settle
function swing(now) {
  const dt = Math.min(0.05, (now - (swing.last || now)) / 1000);
  swing.last = now;
  speed += ((target - shownCents) * 60 - speed * 13) * dt;
  shownCents += speed * dt;
  const at = hearing ? Math.round(Math.max(-50, Math.min(50, shownCents)) / 5) : null;
  const key = `${at}|${inTune}`;
  if (key !== lastLit) {
    lastLit = key;
    SEGS.forEach((p, n) => {
      const i = n - 10, color = Math.abs(i) <= 1 ? "#39ff7a" : Math.abs(i) <= 5 ? "#ffd83a" : "#ff5238";
      const lit = at !== null && (inTune ? Math.abs(i) <= 1 : i === at || (at < 0 ? i < 0 && i > at : i > 0 && i < at));
      p.setAttribute("fill", lit ? color : "#ffffff14");
      p.classList.toggle("lit", lit);
    });
  }
  requestAnimationFrame(swing);
}
function face(note, status) {
  $("note").textContent = note;
  $("status").textContent = status;
}
function clearMeter(text) {
  recent = [];
  held = null; votes = []; others = 0;
  shown = null;
  inTune = false;
  hearing = false;
  target = shownCents = speed = 0;
  face(locked === null ? "–" : noteOf(midiOf(locked)), text);
  $("cents").textContent = "";
  $("tuner").classList.remove("in");
  $("flatArrow").classList.remove("on"); $("sharpArrow").classList.remove("on");
  lightUp();
}
const idleText = () => stream ? "PLUCK A STRING" : "TAP TO LISTEN";

function context() {
  audio ||= new (window.AudioContext || window.webkitAudioContext)();
  if (audio.state !== "running") audio.resume();
  return audio;
}
// iPhone: "playback" sounds even with the ring switch off; the mic needs "play-and-record"
const session = type => { if (navigator.audioSession) navigator.audioSession.type = type; };

// A plucked-string tone built from exact harmonics, so it is in tune
function play(freq) {
  if (!stream) session("playback");
  const ctx = context(), rate = ctx.sampleRate, seconds = 2.2;
  const buffer = ctx.createBuffer(1, rate * seconds, rate), data = buffer.getChannelData(0);
  for (let h = 1; h <= 10 && h * freq < rate / 2; h++) {
    const amp = Math.sin(h * Math.PI / 5) / h || 0.02, decay = 1.6 + 0.7 * h;
    for (let i = 0; i < data.length; i++) {
      const t = i / rate;
      data[i] += amp * Math.exp(-decay * t) * Math.sin(2 * Math.PI * h * freq * t);
    }
  }
  const peak = data.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  for (let i = 0; i < data.length; i++) data[i] *= 0.8 / peak * Math.min(1, i / (rate * 0.004), (data.length - i) / (rate * 0.05));
  tone?.stop();
  tone = ctx.createBufferSource();
  tone.buffer = buffer;
  tone.connect(ctx.destination);
  tone.start();
  mutedUntil = performance.now() + seconds * 1000;   // do not let the tuner hear its own tone
}

function listen(now) {
  frame = requestAnimationFrame(listen);
  if (now - lastRun < 60) return;
  lastRun = now;
  if (audio.state !== "running") audio.resume();   // a call or an alert can pause it
  if (now < mutedUntil) { lastSignal = now; return; }
  if (reviving) return;
  const buf = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(buf);
  // a working mic always carries a little room noise; dead silence means the iPhone has lost it
  peak = 0;
  for (const v of buf) peak = Math.max(peak, Math.abs(v));
  if (peak > 0.00005) { lastSignal = now; if (retries) { retries = 0; clearMeter(idleText()); } }
  else if (now - lastSignal > 1500) return revive(now);
  // a jump in loudness is a new pluck, which may be a different string
  const loud = Math.sqrt(buf.reduce((s, v) => s + v * v, 0) / buf.length);
  if (loud > 0.004 && loud > level * 1.5) { held = null; votes = []; others = 0; }
  level = loud;
  let f = detectPitch(buf, audio.sampleRate);
  if (!f) { if (now - lastHeard > 2500 && shown !== null) clearMeter(idleText()); return; }
  const t = targets();
  // stay on one string for the whole pluck; let go only if something clearly different keeps sounding
  if (held !== null && locked === null) {
    others = Math.abs(centsBetween(fold(f, t[held]), t[held])) > 150 ? others + 1 : 0;
    if (others >= 6) { held = null; votes = []; recent = []; others = 0; }
  }
  const string = locked ?? held ?? whichString(buf, audio.sampleRate, f, t);
  f = pitchNear(buf, audio.sampleRate, f, t[string]);
  if (locked === null && held === null) {
    votes.push(string);
    if (votes.length >= 3) held = [...votes].sort((a, b) => votes.filter(v => v === b).length - votes.filter(v => v === a).length)[0];
  }
  // wait for 3 readings that agree, so noise and the pluck itself do not move the needle
  if (recent.length && (now - lastHeard > 400 || Math.abs(centsBetween(f, recent.at(-1))) > 60)) recent = [];
  lastHeard = now;
  recent = [...recent, f].slice(-9);
  if (recent.length < 3 || (locked === null && held === null)) return;
  show([...recent].sort((a, b) => a - b)[recent.length >> 1], locked ?? held);
}

function show(f, i) {
  const t = targets(), raw = centsBetween(f, t[i]);
  // small changes are damped hard (ringing strings beat against each other); real peg turns come through quickly
  smooth = shown === i ? smooth + (raw - smooth) * (Math.abs(raw - smooth) < 8 ? 0.12 : 0.3) : raw;
  shown = i;
  hearing = true;
  inTune = Math.abs(smooth) <= (inTune ? 7 : 5);   // stays green through a small wobble
  target = Math.max(-50, Math.min(50, smooth));
  const far = Math.abs(smooth) > 99;
  face(noteOf(midiOf(i)), `${ORD[i].toUpperCase()} · ${inTune ? "IN TUNE" : smooth < 0 ? "TIGHTEN" : "LOOSEN"}`);
  $("cents").textContent = inTune ? "" : far ? "FAR OFF" : `${Math.round(Math.abs(smooth))} CENTS ${smooth < 0 ? "FLAT" : "SHARP"}`;
  $("tuner").classList.toggle("in", inTune);
  $("flatArrow").classList.toggle("on", !inTune && smooth < 0);
  $("sharpArrow").classList.toggle("on", !inTune && smooth > 0);
  lightUp();
}

function stop() {
  cancelAnimationFrame(frame);
  source?.disconnect();
  stream?.getTracks().forEach(t => t.stop());
  stream = null;
  $("tuner").setAttribute("aria-label", "Start tuner");
  clearMeter(idleText());
}

const MIC = { audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } };
// a new audio engine every time: one left over from playing a tone can hear only silence on an iPhone
function freshAudio() {
  tone?.stop();
  audio?.close().catch(() => {});
  audio = null;
  return context();
}
function connect() {
  source?.disconnect();
  source = audio.createMediaStreamSource(stream);
  analyser = audio.createAnalyser();
  analyser.fftSize = 4096;
  source.connect(analyser);
}
// silent mic: rebuild the audio engine, then ask for the mic again, then tell the player
async function revive(now) {
  lastSignal = now;
  if (++retries > 2) { retries = 3; return clearMeter("NO SOUND · TAP TWICE"); }
  reviving = true;
  try {
    if (retries === 2) {
      stream.getTracks().forEach(t => t.stop());
      const next = await navigator.mediaDevices.getUserMedia(MIC);
      if (!stream) next.getTracks().forEach(t => t.stop());   // stopped while we waited
      else stream = next;
    }
    if (stream) { freshAudio(); connect(); await audio.resume(); }
  } catch (e) { console.warn(e); }
  reviving = false;
  lastSignal = performance.now();
}

async function start() {
  if (starting) return;
  starting = true;
  try {
    session("play-and-record");
    const ctx = freshAudio();
    stream = await navigator.mediaDevices.getUserMedia(MIC);
    await ctx.resume();   // the iPhone can pause audio while it asks for the mic
    connect();
    $("tuner").setAttribute("aria-label", "Stop tuner");
    clearMeter("PLUCK A STRING");
    started = lastSignal = performance.now();
    retries = 0;
    mutedUntil = 0;
    frame = requestAnimationFrame(listen);
  } catch (e) {
    stop();
    clearMeter(e.name === "NotAllowedError" ? "MIC IS BLOCKED" : "MIC DID NOT START");
  }
  starting = false;
}

/* ---------- controls ---------- */
const retune = by => { tuning = (tuning + by + TUNINGS.length) % TUNINGS.length; clearMeter(idleText()); draw(); };
$("prev").onclick = () => retune(-1);
$("next").onclick = () => retune(1);
$("tuningName").onclick = () => retune(1);
$("auto").onclick = () => { locked = null; tone?.stop(); mutedUntil = 0; clearMeter(idleText()); draw(); };
$("down").onclick = () => { capo = Math.max(0, capo - 1); clearMeter(idleText()); draw(); };
$("up").onclick = () => { capo = Math.min(7, capo + 1); clearMeter(idleText()); draw(); };
$("tuner").onclick = () => stream ? stop() : start();
$("tuner").onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); $("tuner").onclick(); } };

/* ---------- views: swipe or tap the tabs; drag to spin ---------- */
const VIEWS = ["pegs", "full", "spin"];
function setView(name) {
  view = name;
  document.body.dataset.view = name;
  VIEWS.forEach(v => $(`tab-${v}`).setAttribute("aria-pressed", v === name));
  banjo?.setView(name);
}
VIEWS.forEach(v => { $(`tab-${v}`).onclick = () => setView(v); });
let drag = null;
$("stage").addEventListener("pointerdown", e => { if (!e.target.closest("button")) drag = { x: e.clientX, y: e.clientY, px: e.clientX, py: e.clientY }; });
addEventListener("pointermove", e => {
  if (!drag || view !== "spin") return;
  banjo?.orbit(e.clientX - drag.px, e.clientY - drag.py);
  drag.px = e.clientX; drag.py = e.clientY;
});
addEventListener("pointerup", e => {
  if (drag && view !== "spin") {
    const dx = e.clientX - drag.x, n = VIEWS.indexOf(view);
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(e.clientY - drag.y)) setView(VIEWS[Math.max(0, Math.min(2, n + (dx < 0 ? 1 : -1)))]);
  }
  drag = null;
});
addEventListener("pointercancel", () => { drag = null; });

// each string button sits beside its peg
function place(points) {
  const width = $("stage").clientWidth;
  pegs.forEach((b, i) => {
    const [x, y] = points[i], side = x < width / 2 ? -36 : 36;
    b.style.left = `${Math.max(28, Math.min(width - 28, x + side))}px`;
    b.style.top = `${y + [0, 7, -9, -9, 7][i]}px`;
  });
}
// A still picture of the pegs shows at once while the 3D banjo is being built.
// Where each peg is in it, as fractions of its height, from the middle:
const POSTER = [[-0.1176, 0.8580], [-0.1286, 0.3496], [-0.1381, 0.2134], [0.1261, 0.2038], [0.1259, 0.3417]];
let live = false;
function placeOnPoster() {
  const w = $("stage").clientWidth, h = $("stage").clientHeight;
  if (live || !h) return;
  place(POSTER.map(([x, y]) => [w / 2 + x * h, y * h]));
  $("pegs").classList.add("ready");
}
new ResizeObserver(placeOnPoster).observe($("stage"));

// without 3D the string buttons still work, in a plain row
async function load3d() {
  try {
    const { createBanjo } = await import("./scene.js?v=8");
    banjo = createBanjo($("banjo"));
    banjo.onDraw((points, settled) => {
      place(points);
      $("pegs").classList.toggle("ready", settled);
      if (!live) { live = true; $("poster").remove(); $("loading").remove(); }
    });
    new ResizeObserver(() => banjo.resize($("stage").clientWidth, $("stage").clientHeight)).observe($("stage"));
    setView(view);
    lightUp();
  } catch (e) {
    console.warn(e);
    document.body.classList.add("flat");
    $("poster")?.remove();
    live = true;
    $("loading").hidden = false;
    $("loading").textContent = "The 3D banjo could not load. The tuner still works.";
  }
}

document.addEventListener("visibilitychange", () => { if (document.hidden && stream) stop(); });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
buildTuner();
clearMeter(idleText());
draw();
requestAnimationFrame(swing);
load3d();
