const $ = id => document.getElementById(id);
const saved = JSON.parse(localStorage.getItem("banjo") || "{}");
let tuning = TUNINGS[saved.tuning] ? saved.tuning : 0;
let capo = saved.capo >= 0 && saved.capo <= 7 ? saved.capo : 0;
let locked = null;           // string index held by the player, or null for auto
let audio, stream, source, analyser, frame, starting = false, started = 0, peak = 0;
let tone, mutedUntil = 0, recent = [], lastHeard = 0, lastRun = 0;

const midiOf = i => TUNINGS[tuning].midi[i] + capo;
const targets = () => [0,1,2,3,4].map(i => freqOf(midiOf(i)));

function draw() {
  localStorage.setItem("banjo", JSON.stringify({ tuning, capo }));
  [...$("tunings").children].forEach((b, i) => b.setAttribute("aria-pressed", i === tuning));
  [...$("strings").children].forEach((b, i) => {
    b.innerHTML = `<small>${5 - i}</small>${noteOf(midiOf(i))}`;
    b.setAttribute("aria-label", `String ${5 - i}, ${noteOf(midiOf(i))}`);
    b.setAttribute("aria-pressed", i === locked);
  });
  $("auto").setAttribute("aria-pressed", locked === null);
  $("capoText").textContent = capo ? `Capo ${capo}` : "No capo";
  $("fifth").textContent = capo ? `Spike the 5th string at fret ${5 + capo}` : "";
}

function clearMeter(text) {
  recent = [];
  $("note").textContent = "–";
  $("needle").style.display = "none";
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
  meter(buf, now);
  const f = detectPitch(buf, audio.sampleRate);
  if (!f) { if (now - lastHeard > 1500 && recent.length) clearMeter(idleText()); return; }
  if (recent.length && (now - lastHeard > 500 || Math.abs(centsBetween(f, recent.at(-1))) > 80)) recent = [];
  lastHeard = now;
  recent = [...recent, f].slice(-5);
  const mid = [...recent].sort((a, b) => a - b)[recent.length >> 1];
  show(mid);
}

// Shows what reaches the app, to tell a silent mic from an unclear note
function meter(buf, now) {
  const rms = Math.sqrt(buf.reduce((s, v) => s + v * v, 0) / buf.length);
  const db = 20 * Math.log10(rms || 1e-6);          // about -80 (silence) to 0 (full)
  peak = Math.max(peak, rms);
  $("level").firstChild.style.width = Math.max(0, Math.min(100, (db + 70) * 2)) + "%";
  const silent = now - started > 3000 && peak < 0.0002;
  $("heard").textContent = silent
    ? `Version 2 · No sound from the mic (audio ${audio.state}). Stop, then start again.`
    : `Version 2 · Mic level ${Math.round(db)} dB`;
}

function show(f) {
  const t = targets(), i = locked ?? nearestString(f, t), cents = centsBetween(f, t[i]);
  const good = Math.abs(cents) <= 5;
  $("note").textContent = noteOf(midiOf(i));
  $("needle").style.display = "block";
  $("needle").style.left = 50 + Math.max(-50, Math.min(50, cents)) + "%";
  $("meter").classList.toggle("in", good);
  const off = Math.abs(cents) > 99 ? "far" : Math.round(Math.abs(cents)) + " cents";
  $("status").textContent = `String ${5 - i}: ` + (good ? "in tune" : cents < 0 ? `${off} flat, tighten` : `${off} sharp, loosen`);
}

function stop() {
  cancelAnimationFrame(frame);
  source?.disconnect();
  stream?.getTracks().forEach(t => t.stop());
  stream = null;
  $("mic").textContent = "Start tuner";
  $("level").firstChild.style.width = "0";
  $("heard").textContent = "Version 2";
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

TUNINGS.forEach((u, i) => {
  const b = document.createElement("button");
  b.textContent = u.name;
  b.onclick = () => { tuning = i; clearMeter(idleText()); draw(); };
  $("tunings").append(b);
});
for (let i = 0; i < 5; i++) {
  const b = document.createElement("button");
  b.onclick = () => { locked = i; clearMeter(idleText()); draw(); play(targets()[i]); };
  $("strings").append(b);
}
$("auto").onclick = () => { locked = null; clearMeter(idleText()); draw(); };
$("down").onclick = () => { capo = Math.max(0, capo - 1); clearMeter(idleText()); draw(); };
$("up").onclick = () => { capo = Math.min(7, capo + 1); clearMeter(idleText()); draw(); };
$("mic").onclick = () => stream ? stop() : start();
document.addEventListener("visibilitychange", () => { if (document.hidden && stream) stop(); });
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
draw();
