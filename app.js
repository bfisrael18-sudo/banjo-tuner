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
const PEGS = [[112,188],[106,108],[106,50],[254,50],[254,108]];   // tuner buttons for strings 5, 4, 3, 2, 1
function button(label, onTap, inner, id) {
  return `<g role="button" tabindex="0" aria-label="${label}" data-tap="${onTap}" ${id ? `id="${id}"` : ""}>${inner}</g>`;
}
const grad = (id, stops, attrs = 'x1="0" y1="0" x2="1" y2="1"') =>
  `<linearGradient id="${id}" ${attrs}>${stops.map(([o, c]) => `<stop offset="${o}" stop-color="${c}"/>`).join("")}</linearGradient>`;
const DEFS = `<defs>
  ${grad("wood", [[0, "#2a160c"], [.35, "#5b3319"], [.55, "#3d2010"], [.8, "#633a1d"], [1, "#2a160c"]], 'x1="0" y1="0" x2="1" y2=".15"')}
  ${grad("ebony", [[0, "#0d0a08"], [.5, "#2a211b"], [1, "#0d0a08"]], 'x1="0" y1="0" x2="1" y2="0"')}
  ${grad("nickel", [[0, "#f4f4f0"], [.3, "#8d918f"], [.5, "#e6e7e3"], [.75, "#6d7270"], [1, "#c9ccc8"]])}
  ${grad("pearl", [[0, "#fbf8ef"], [.4, "#d8dcd6"], [.65, "#efe6e2"], [1, "#b9bfb8"]])}
  <radialGradient id="skin" cx=".45" cy=".35" r=".75"><stop offset="0" stop-color="#f3eddc"/><stop offset=".8" stop-color="#ded3b8"/><stop offset="1" stop-color="#c2b494"/></radialGradient>
</defs>`;
function drawBanjo() {
  const u = TUNINGS[tuning];
  const hooks = Array.from({ length: 24 }, (_, i) => `<g transform="rotate(${i * 15 + 7.5} 180 318)">
    <rect x="178" y="209" width="4" height="17" rx="1" fill="url(#nickel)"/><circle cx="180" cy="209" r="3.2" fill="url(#nickel)" stroke="#3c403f" stroke-width=".6"/></g>`).join("");
  const stringX = i => (i === 0 ? 167 : 180 + (i - 2.5) * 8);
  const posts = PEGS.map(([x, y], i) => {
    const end = i === 0 ? 167 : x < 180 ? 164 : 196, side = x < 180 ? 1 : -1;
    return `<rect x="${Math.min(x, end)}" y="${y - 2.5}" width="${Math.abs(end - x)}" height="5" fill="url(#nickel)"/>
      <rect x="${x + side * 7 - 3}" y="${y - 5}" width="6" height="10" rx="1.5" fill="url(#nickel)"/>
      <circle cx="${end}" cy="${y}" r="4" fill="url(#nickel)" stroke="#2b2d2c" stroke-width=".8"/>`;
  }).join("");
  const strings = PEGS.map(([, y], i) => {
    const post = i === 0 ? 167 : i < 3 ? 164 : 196, nut = i === 0 ? "" : `L${stringX(i)} 137`;
    return `<path fill="none" d="M${post} ${y}${nut}L${stringX(i)} 344" stroke="${i === 1 ? "#cdb98a" : "#d9dcd8"}" stroke-width="${[.7, 1.5, 1.1, .8, .7][i]}"/>`;
  }).join("");
  const pegs = PEGS.map(([x, y], i) => {
    const left = x < 180, on = i === locked, tx = left ? x - 40 : x + 40;
    return button(`String ${5 - i}, ${noteOf(midiOf(i))}. ${i === locked ? "Chosen. Tap for auto" : "Choose and play"}`, `peg:${i}`,
      `<rect x="${left ? x - 66 : x - 16}" y="${y - 24}" width="82" height="48" fill="transparent"/>
       <ellipse cx="${x}" cy="${y}" rx="9" ry="17" fill="url(#pearl)" stroke="${on ? "#d8b36a" : "#5d625f"}" stroke-width="${on ? 3 : 1}"/>
       <text x="${tx}" y="${y + 8}" font-size="26" fill="${on ? "#e7c67f" : "#f1ead7"}" text-anchor="middle">${noteOf(midiOf(i))}</text>
       <text x="${tx}" y="${y + 20}" font-size="9" letter-spacing="1" fill="#f1ead7" opacity=".6" text-anchor="middle">${["5TH", "4TH", "3RD", "2ND", "1ST"][i]}</text>`, `peg${i}`);
  }).join("");
  const dots = TUNINGS.map((_, i) => `<circle cx="${180 + (i - 2) * 9}" cy="330" r="2" fill="#4a3b28" opacity="${i === tuning ? 1 : .28}"/>`).join("");
  const arrow = (x, by, label, d) => button(label, `step:${by}`,
    `<rect x="${x - 24}" y="270" width="48" height="60" fill="transparent"/><path d="${d}" fill="none" stroke="#f1ead7" stroke-width="1.5"/>`);
  $("banjo").innerHTML = `${DEFS}
    <path d="M148 14C160 20 170 6 180 3C190 6 200 20 212 14C208 34 200 46 202 66C204 90 214 104 208 122C204 134 198 136 196 146H164C162 136 156 134 152 122C146 104 156 90 158 66C160 46 152 34 148 14Z" fill="url(#wood)" stroke="#e8dfc8" stroke-width="1"/>
    <path d="M180 18l4 9-4 9-4-9zM180 72c9 6 9 14 0 20-9 6-9 14 0 20M180 46l3 5-3 5-3-5z" fill="url(#pearl)" stroke="url(#pearl)" stroke-width="1.2"/>
    <path d="M165 140h30l3 90h-36z" fill="url(#ebony)" stroke="#e8dfc8" stroke-width="1"/>
    ${[158, 176, 193, 209].map(y => `<path d="M164 ${y}h32" stroke="#b9bdb9" stroke-width="1.6"/><path d="M164 ${y + 1.2}h32" stroke="#000" stroke-width=".6" opacity=".5"/>`).join("")}
    ${[167, 201].map(y => `<circle cx="180" cy="${y}" r="3" fill="url(#pearl)"/>`).join("")}
    <rect x="164" y="136" width="32" height="4" fill="#efe8d6"/>
    ${posts}
    ${button(`Tuning ${u.name}. Next tuning`, "step:1", `<circle cx="180" cy="318" r="113" fill="url(#wood)"/><circle cx="180" cy="318" r="102" fill="url(#nickel)"/><circle cx="180" cy="318" r="94" fill="url(#skin)" stroke="#5d625f"/>${hooks}`, "head")}
    <g pointer-events="none">${strings}
      <rect x="112" y="252" width="136" height="34" fill="url(#skin)" opacity=".94"/>
      <text x="180" y="277" font-size="${u.name.length > 8 ? 23 : 27}" font-style="italic" fill="#2b2016" text-anchor="middle" id="tuningName">${u.name}</text>
      <path d="M152 310q28-7 56 0l-3 7h-50z" fill="#8a5c33" stroke="#3d2010" stroke-width=".7"/>
      ${dots}</g>
    ${arrow(36, -1, "Previous tuning", "M42 288l-11 12 11 12")}${arrow(324, 1, "Next tuning", "M318 288l11 12-11 12")}
    ${pegs}`;
}
function tap(el) {
  const [kind, value] = el.dataset.tap.split(":");
  if (kind === "peg") {
    locked = locked === +value ? null : +value;
    clearMeter(idleText()); draw();
    if (locked !== null) play(targets()[locked]);
    else { tone?.stop(); mutedUntil = 0; }
  }
  else { tuning = (tuning + +value + TUNINGS.length) % TUNINGS.length; clearMeter(idleText()); draw(); }
}

function draw() {
  localStorage.setItem("banjo", JSON.stringify({ tuning, capo }));
  drawBanjo();
  $("auto").setAttribute("aria-pressed", locked === null);
  $("auto").textContent = locked === null ? "Auto" : `String ${5 - locked} chosen`;
  $("capoText").textContent = capo ? `Capo ${capo}` : "No capo";
  $("fifth").textContent = capo ? `Spike the 5th string at fret ${5 + capo}` : "";
}

/* ---------- The dial ---------- */
const point = (deg, r) => [180 + r * Math.sin(deg * Math.PI / 180), 168 - r * Math.cos(deg * Math.PI / 180)];
function drawDial() {
  const ticks = Array.from({ length: 41 }, (_, i) => {
    const d = -50 + i * 2.5, major = i % 10 === 0, [x1, y1] = point(d, 142), [x2, y2] = point(d, major ? 128 : i % 2 ? 138 : 134);
    return `<path d="M${x1} ${y1}L${x2} ${y2}" stroke="#221a12" stroke-width="${major ? 1.6 : .7}"/>`;
  }).join("");
  const labels = [-50, -25, 0, 25, 50].map(d => { const [x, y] = point(d, 156); return `<text x="${x}" y="${y + 3}" font-size="11" fill="#221a12" text-anchor="middle">${d > 0 ? "+" + d : d}</text>`; }).join("");
  const arc = (from, to, r, color, width) => { const [a, b] = point(from, r), [c, d] = point(to, r); return `<path d="M${a} ${b}A${r} ${r} 0 0 1 ${c} ${d}" fill="none" stroke="${color}" stroke-width="${width}"/>`; };
  $("dial").innerHTML = `${arc(-50, 50, 142, "#221a12", .8)}${arc(-6, 6, 122, "#3f6045", 5)}${ticks}${labels}
    <text x="62" y="152" font-size="12" letter-spacing="2" fill="#7a3428">FLAT</text><text x="298" y="152" font-size="12" letter-spacing="2" fill="#7a3428" text-anchor="end">SHARP</text>
    <text x="180" y="104" font-size="10" letter-spacing="3" fill="#221a12" opacity=".55" text-anchor="middle">CENTS</text>
    <g id="needle"><path d="M178.6 168L179.6 30h.8l1 138z" fill="#17110c"/></g>
    <path d="M160 180a20 20 0 0 1 40 0z" fill="#1d1712"/><circle cx="180" cy="170" r="4" fill="#a8894f"/>`;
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
$("auto").onclick = () => { locked = null; tone?.stop(); mutedUntil = 0; clearMeter(idleText()); draw(); };
$("down").onclick = () => { capo = Math.max(0, capo - 1); clearMeter(idleText()); draw(); };
$("up").onclick = () => { capo = Math.min(7, capo + 1); clearMeter(idleText()); draw(); };
$("mic").onclick = () => stream ? stop() : start();
document.addEventListener("visibilitychange", () => { if (document.hidden && stream) stop(); });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
drawDial();
draw();
requestAnimationFrame(swing);
