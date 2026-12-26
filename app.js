const $ = id => document.getElementById(id);
const saved = JSON.parse(localStorage.getItem("banjo") || "{}");
let tuning = TUNINGS[saved.tuning] ? saved.tuning : 0;
let capo = saved.capo >= 0 && saved.capo <= 7 ? saved.capo : 0;
let locked = null;           // string index held by the player, or null for auto
let audio, stream, source, analyser, frame, starting = false, started = 0, peak = 0;
let tone, mutedUntil = 0, recent = [], lastHeard = 0, lastRun = 0;
let target = -50, angle = -50, speed = 0, inTune = false, shown = null, smooth = 0;

const midiOf = i => TUNINGS[tuning].midi[i] + capo;
const targets = () => [0,1,2,3,4].map(i => freqOf(midiOf(i)));

/* ---------- The banjo: pegs play strings, the head changes tuning ---------- */
const PEGS = [[92,176],[78,104],[78,40],[282,40],[282,104]];   // strings 5, 4, 3, 2, 1
const NUTS = [[165,176],[164,138],[172,138],[188,138],[196,138]];
function button(label, onTap, inner, id) {
  return `<g role="button" tabindex="0" aria-label="${label}" data-tap="${onTap}" ${id ? `id="${id}"` : ""}>${inner}</g>`;
}
function drawBanjo() {
  const u = TUNINGS[tuning];
  const hooks = Array.from({ length: 24 }, (_, i) => {
    const a = i * Math.PI / 12;
    return `<circle cx="${180 + 101 * Math.cos(a)}" cy="${304 + 101 * Math.sin(a)}" r="4" fill="#d7d9da"/>`;
  }).join("");
  const posts = PEGS.map(([x, y], i) => `<path d="M${x} ${y}L${NUTS[i][0]} ${y}" stroke="#c9cbcc" stroke-width="7"/>`).join("");
  const strings = NUTS.map(([x, y], i) => `<path fill="none" d="M${x} ${i === 0 ? y : PEGS[i][1]}L${x} ${y}L${i === 0 ? 165 : 180 + (i - 2.5) * 11} 340" stroke="#fdf6e3" stroke-width="${i === 1 ? 2 : 1.2}"/>`).join("");
  const pegs = PEGS.map(([x, y], i) => button(`String ${5 - i}, ${noteOf(midiOf(i))}. Play`, `peg:${i}`,
    `<circle cx="${x}" cy="${y}" r="27" fill="${i === locked ? "#9c3b2e" : "#f3e6c4"}" stroke="#d9b77a" stroke-width="4"/>
     <text x="${x}" y="${y + 6}" font-size="21" font-weight="700" fill="${i === locked ? "#f3e6c4" : "#33210f"}" text-anchor="middle">${noteOf(midiOf(i))}</text>
     <text x="${x}" y="${y + 19}" font-size="10" fill="${i === locked ? "#f3e6c4" : "#33210f"}" text-anchor="middle">${5 - i}</text>`, `peg${i}`)).join("");
  const dots = TUNINGS.map((_, i) => `<circle cx="${180 + (i - 2) * 14}" cy="327" r="4" fill="${i === tuning ? "#9c3b2e" : "#c4ae84"}"/>`).join("");
  const arrow = (x, by, label, mark) => button(label, `step:${by}`,
    `<circle cx="${x}" cy="292" r="25" fill="#5a3720" stroke="#d9b77a" stroke-width="3"/><text x="${x}" y="302" font-size="32" fill="#f3e6c4" text-anchor="middle">${mark}</text>`);
  $("banjo").innerHTML = `
    <path d="M125 8Q180 -6 235 8Q222 45 232 80Q238 120 212 150H148Q122 120 128 80Q138 45 125 8Z" fill="#2a1a10" stroke="#d9b77a" stroke-width="2"/>
    <path d="M180 20l9 14-9 14-9-14z" fill="#e8f0ee"/>
    <rect x="156" y="142" width="48" height="100" fill="#8a5a32"/>
    ${[170, 196, 222].map(y => `<path d="M156 ${y}h48" stroke="#d7d9da" stroke-width="3"/>`).join("")}
    <rect x="156" y="136" width="48" height="6" fill="#f3e6c4"/>
    ${posts}
    ${button(`Tuning ${u.name}. Next tuning`, "step:1", `<circle cx="180" cy="304" r="105" fill="#8a5a32"/><circle cx="180" cy="304" r="93" fill="#f7eed5" stroke="#b9bcbd" stroke-width="6"/>${hooks}`, "head")}
    <g pointer-events="none">${strings}
      <rect x="112" y="248" width="136" height="36" rx="8" fill="#f7eed5"/>
      <text x="180" y="274" font-size="${u.name.length > 8 ? 22 : 26}" font-weight="700" fill="#33210f" text-anchor="middle" id="tuningName">${u.name}</text>
      <rect x="128" y="290" width="104" height="22" rx="6" fill="#f7eed5"/>
      <text x="180" y="306" font-size="13" fill="#6b5232" text-anchor="middle">tap to change</text>
      ${dots}</g>
    ${arrow(48, -1, "Previous tuning", "‹")}${arrow(312, 1, "Next tuning", "›")}
    ${pegs}`;
}
function tap(el) {
  const [kind, value] = el.dataset.tap.split(":");
  if (kind === "peg") { locked = +value; clearMeter(idleText()); draw(); play(targets()[locked]); }
  else { tuning = (tuning + +value + TUNINGS.length) % TUNINGS.length; clearMeter(idleText()); draw(); }
}

function draw() {
  localStorage.setItem("banjo", JSON.stringify({ tuning, capo }));
  drawBanjo();
  $("auto").setAttribute("aria-pressed", locked === null);
  $("capoText").textContent = capo ? `Capo ${capo}` : "No capo";
  $("fifth").textContent = capo ? `Spike the 5th string at fret ${5 + capo}` : "";
}

/* ---------- The dial ---------- */
const point = (deg, r) => [180 + r * Math.sin(deg * Math.PI / 180), 168 - r * Math.cos(deg * Math.PI / 180)];
function drawDial() {
  const ticks = Array.from({ length: 21 }, (_, i) => {
    const d = -50 + i * 5, [x1, y1] = point(d, 142), [x2, y2] = point(d, d % 25 === 0 ? 124 : 133);
    return `<path d="M${x1} ${y1}L${x2} ${y2}" stroke="#33210f" stroke-width="${d % 25 === 0 ? 3 : 1.5}"/>`;
  }).join("");
  const [a, b] = point(-6, 150), [c, d] = point(6, 150);
  $("dial").innerHTML = `${ticks}
    <path d="M${a} ${b}A150 150 0 0 1 ${c} ${d}" fill="none" stroke="#2f6b3f" stroke-width="9"/>
    <text x="40" y="160" font-size="17" fill="#9c3b2e">♭ flat</text><text x="320" y="160" font-size="17" fill="#9c3b2e" text-anchor="end">sharp ♯</text>
    <g id="needle"><path d="M177 168L180 36L183 168Z" fill="#9c3b2e"/></g>
    <circle cx="180" cy="168" r="11" fill="#5a3720" stroke="#d9b77a" stroke-width="3"/>`;
}
// A weighted needle: it swings toward the reading and settles, like an analog tuner
function swing(now) {
  const dt = Math.min(0.05, (now - (swing.last || now)) / 1000);
  swing.last = now;
  speed += ((target - angle) * 45 - speed * 9) * dt;
  angle = Math.max(-58, Math.min(58, angle + speed * dt));
  $("needle").setAttribute("transform", `rotate(${angle.toFixed(2)} 180 168)`);
  requestAnimationFrame(swing);
}

function clearMeter(text) {
  recent = [];
  shown = null;
  inTune = false;
  target = -50;            // the needle rests at the left
  $("note").textContent = "–";
  $("meter").classList.remove("in");
  $("status").textContent = text;
}
const idleText = () => stream ? "Pluck a string" : "Tap Start tuner, then pluck a string";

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
  if (now < mutedUntil) return;
  const buf = new Float32Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(buf);
  for (const v of buf) peak = Math.max(peak, Math.abs(v));
  if (now - started > 4000 && peak < 0.0005) return clearMeter("No sound from the mic. Stop, then start again.");
  const f = detectPitch(buf, audio.sampleRate);
  if (!f) { if (now - lastHeard > 2500 && shown !== null) clearMeter(idleText()); return; }
  // wait for 3 readings that agree, so noise and the pluck itself do not move the needle
  if (recent.length && (now - lastHeard > 400 || Math.abs(centsBetween(f, recent.at(-1))) > 60)) recent = [];
  lastHeard = now;
  recent = [...recent, f].slice(-9);
  if (recent.length < 3) return;
  show([...recent].sort((a, b) => a - b)[recent.length >> 1]);
}

function show(f) {
  const t = targets(), i = locked ?? nearestString(f, t), raw = centsBetween(f, t[i]);
  smooth = shown === i ? smooth + (raw - smooth) * 0.25 : raw;
  shown = i;
  inTune = Math.abs(smooth) <= (inTune ? 9 : 6);   // stays green through a small wobble
  target = Math.max(-50, Math.min(50, smooth));
  $("note").textContent = noteOf(midiOf(i));
  $("meter").classList.toggle("in", inTune);
  const off = Math.abs(smooth) > 99 ? "far" : Math.round(Math.abs(smooth)) + " cents";
  $("status").textContent = `String ${5 - i}: ` + (inTune ? "in tune" : smooth < 0 ? `${off} flat, tighten` : `${off} sharp, loosen`);
}

function stop() {
  cancelAnimationFrame(frame);
  source?.disconnect();
  stream?.getTracks().forEach(t => t.stop());
  stream = null;
  $("mic").textContent = "Start tuner";
  clearMeter(idleText());
}

async function start() {
  if (starting) return;
  starting = true;
  try {
    session("play-and-record");
    const ctx = context();
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    await ctx.resume();   // the iPhone can pause audio while it asks for the mic
    source = ctx.createMediaStreamSource(stream);
    analyser = ctx.createAnalyser();
    analyser.fftSize = 4096;
    source.connect(analyser);
    $("mic").textContent = "Stop tuner";
    clearMeter("Pluck a string");
    started = performance.now();
    peak = 0;
    mutedUntil = 0;
    frame = requestAnimationFrame(listen);
  } catch (e) {
    stop();
    clearMeter(e.name === "NotAllowedError"
      ? "Microphone is blocked. Allow it in your browser settings, then try again. String tones still work."
      : "Could not start the microphone. String tones still work.");
  }
  starting = false;
}

$("banjo").onclick = e => { const el = e.target.closest("[data-tap]"); if (el) tap(el); };
$("banjo").onkeydown = e => { if ((e.key === "Enter" || e.key === " ") && e.target.dataset.tap) { e.preventDefault(); const label = e.target.getAttribute("aria-label"); tap(e.target); $("banjo").querySelector(`[aria-label="${label}"]`)?.focus(); } };
$("auto").onclick = () => { locked = null; clearMeter(idleText()); draw(); };
$("down").onclick = () => { capo = Math.max(0, capo - 1); clearMeter(idleText()); draw(); };
$("up").onclick = () => { capo = Math.min(7, capo + 1); clearMeter(idleText()); draw(); };
$("mic").onclick = () => stream ? stop() : start();
document.addEventListener("visibilitychange", () => { if (document.hidden && stream) stop(); });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
drawDial();
draw();
requestAnimationFrame(swing);
