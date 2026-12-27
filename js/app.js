import { canRecord, pickScreen, openCamera, openMicrophone, stopStream, createMeter, startRecording } from "./recorder.js";
import { DEFAULT_LOOK } from "./compose.js";
import { el, icon, button, iconButton, clock } from "./dom.js";
import { openEditor } from "./editor.js";
import * as store from "./store.js";
import { TEXT } from "./text.js";

const main = document.querySelector("#main");
const notices = document.querySelector("#notices");
const dialog = document.querySelector("dialog");

const settings = { lang: navigator.language?.startsWith("tr") ? "tr" : "en", camera: true, microphone: true, countdown: true, cameraId: "", microphoneId: "" };
try { Object.assign(settings, JSON.parse(localStorage.getItem("recordillo"))); } catch { /* first visit */ }
const keepSettings = () => { try { localStorage.setItem("recordillo", JSON.stringify(settings)); } catch { /* private window */ } };
let t = TEXT[settings.lang];

let screen = null; // the stream that was chosen
let closeEditor = null;
let recording = null;
let busy = false; // counting down, or between two screens
const devices = { camera: { stream: null, open: openCamera }, microphone: { stream: null, open: openMicrophone, meter: null } };

function notify(text) {
  const note = el("div", { className: "notice" }, el("span", {}, text), iconButton(t.dismiss, "close", { onclick: () => leave() }));
  const leave = () => { note.classList.add("leaving"); setTimeout(() => note.remove(), 180); };
  notices.append(note);
  setTimeout(leave, 9000);
}
const megabytes = (size) => (size >= 1e9 ? `${(size / 1e9).toFixed(1)} GB` : `${(size / 1e6).toFixed(1)} MB`);
const whenOf = (time) => new Intl.DateTimeFormat(settings.lang, { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }).format(time);

// Camera and microphone
async function openDevice(kind) {
  const device = devices[kind];
  closeDevice(kind);
  if (!settings[kind]) return;
  const id = `${kind}Id`;
  try {
    try {
      device.stream = await device.open(settings[id]);
    } catch (error) {
      if (!settings[id] || error.name !== "OverconstrainedError") throw error;
      settings[id] = ""; // the device used last time is not connected
      device.stream = await device.open("");
    }
    if (kind === "microphone") device.meter = createMeter(device.stream);
  } catch (error) {
    settings[kind] = false;
    notify((error.name === "NotAllowedError" ? t.denied : error.name === "NotFoundError" ? t.missing : t.inUse)(t[kind]));
  }
}
function closeDevice(kind) {
  const device = devices[kind];
  stopStream(device.stream);
  device.meter?.close();
  device.stream = device.meter = null;
}

async function deviceList(kind) {
  const type = kind === "camera" ? "videoinput" : "audioinput";
  return (await navigator.mediaDevices.enumerateDevices()).filter((one) => one.kind === type && one.deviceId);
}

function deviceRow(kind) {
  const list = el("select", { ariaLabel: t[kind], onchange: async (event) => { settings[`${kind}Id`] = event.target.value; keepSettings(); await openDevice(kind); fill(); } });
  const level = kind === "microphone" ? el("meter", { min: 0, max: 1, value: 0, ariaLabel: t.microphone }) : null;
  const box = el("input", { type: "checkbox", role: "switch", checked: settings[kind], onchange: async (event) => {
    settings[kind] = event.target.checked;
    keepSettings();
    await openDevice(kind);
    fill();
  } });
  async function fill() {
    const { stream } = devices[kind];
    box.checked = settings[kind];
    list.hidden = !stream;
    if (level) level.hidden = !stream;
    if (stream) {
      const current = stream.getTracks()[0].getSettings().deviceId;
      list.replaceChildren(...(await deviceList(kind)).map((one, i) => el("option", { value: one.deviceId, selected: one.deviceId === current }, one.label || t.device(i + 1))));
    }
    showFace();
  }
  const row = el("div", { className: "device" }, el("label", { className: "switch" }, icon(kind), t[kind], box), list, level);
  fill();
  if (level) {
    const tick = () => {
      if (!row.isConnected) return;
      level.value = devices.microphone.meter?.read() ?? 0;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  return row;
}

let face; // the camera in the corner of the stage
function showFace() {
  if (!face) return;
  const { stream } = devices.camera;
  face.hidden = !stream;
  if (face.srcObject !== stream) face.srcObject = stream;
}

// Start page
async function home() {
  await closeEditor?.();
  closeEditor = null;
  document.title = "Recordillo";
  busy = false;
  const shelf = el("section", { className: "shelf" });
  if (!canRecord) {
    main.replaceChildren(el("section", { className: "phone" }, mascot(), el("h1", {}, t.tagline), el("p", {}, t.phone)), shelf);
  } else {
    drawStage(shelf);
  }
  await fillShelf(shelf);
}

const mascot = () => el("img", { src: "docs/recordillo.svg", alt: "", width: 180, height: 132 });

function drawStage(shelf) {
  face = el("video", { className: "face", muted: true, autoplay: true, playsInline: true, hidden: true });
  const live = screen && el("video", { className: "live", srcObject: screen, muted: true, autoplay: true, playsInline: true });
  // The stage takes the shape of what is being shown.
  live?.addEventListener("resize", () => { stage.style.setProperty("--ratio", live.videoWidth / live.videoHeight); });
  const stage = el("div", { className: `stage ${screen ? "" : "empty"}` },
    screen ? live : [mascot(), el("h1", {}, t.tagline), button(t.choose, { className: "main", onclick: choose })],
    face);
  const actions = screen
    ? [button(t.another, { onclick: choose }), button(t.record, { className: "main", onclick: begin })]
    : null;
  main.replaceChildren(el("section", { className: "setup" },
    stage,
    el("aside", {}, el("section", {}, deviceRow("camera"), deviceRow("microphone"),
      el("label", { className: "switch" }, icon("timer"), t.countdown, el("input", { type: "checkbox", role: "switch", checked: settings.countdown, onchange: (event) => { settings.countdown = event.target.checked; keepSettings(); } }))),
    actions && el("div", { className: "actions" }, actions))), shelf);
}

async function choose() {
  if (busy) return;
  busy = true;
  try {
    const next = await pickScreen();
    stopStream(screen);
    screen = next;
    // Stopped sharing before recording began: back to the beginning.
    next.getVideoTracks()[0].addEventListener("ended", () => {
      if (screen === next && !recording) { screen = null; if (main.querySelector(".setup")) drawStage(main.querySelector(".shelf")); }
    });
    // Asked for only now, so that the page does not open with three permission questions.
    for (const kind of ["camera", "microphone"]) if (settings[kind] && !devices[kind].stream) await openDevice(kind);
    keepSettings();
    drawStage(main.querySelector(".shelf"));
  } catch (error) {
    if (error.name !== "NotAllowedError") notify(t.noScreen); // closing the window without choosing is not an error
  }
  busy = false;
}

async function begin() {
  if (busy || !screen) return;
  busy = true;
  if (settings.countdown) {
    const number = el("div", { className: "count", role: "status" });
    main.querySelector(".stage").append(number);
    main.querySelector(".actions").replaceChildren(button(t.cancel, { onclick: () => { busy = false; drawStage(main.querySelector(".shelf")); } }));
    for (const left of [3, 2, 1]) {
      number.textContent = left;
      await new Promise((resolve) => { setTimeout(resolve, 1000); });
      if (!number.isConnected || !screen) { busy = false; return; }
    }
  }
  const chosen = screen;
  let size = 0;
  try {
    recording = await startRecording({
      screen: chosen, camera: devices.camera.stream, microphone: devices.microphone.stream, look: DEFAULT_LOOK, name: whenOf(Date.now()),
      onSize: (now) => { size = now; },
      onEnd: ended,
    });
  } catch (error) {
    console.error(error);
    notify(error.name === "QuotaExceededError" ? t.full : t.recorder);
    release();
    return home();
  }
  showRecording(() => size);
}

function showRecording(size) {
  const word = el("h1", {}, t.recording);
  const time = el("div", { className: "big-time" }, "0:00");
  const safe = el("p", { role: "status" });
  const pause = button(t.pause, { onclick: () => { recording.togglePause(); refresh(); } }, "pause");
  const panel = el("section", { className: "running" }, el("i", { className: "dot" }), word, time, safe, el("p", {}, t.keepOpen),
    el("div", { className: "actions" }, pause, button(t.stop, { className: "main", onclick: () => { recording.end(); } })));
  main.replaceChildren(panel);
  function refresh() {
    if (!recording || !panel.isConnected) return;
    time.textContent = clock(recording.seconds);
    safe.textContent = t.saved(megabytes(size()));
    panel.classList.toggle("paused", recording.paused);
    word.textContent = recording.paused ? t.paused : t.recording;
    pause.replaceChildren(icon(recording.paused ? "play" : "pause"), recording.paused ? t.resume : t.pause);
    document.title = `${recording.paused ? "❚❚" : "●"} ${clock(recording.seconds)} Recordillo`;
  }
  const timer = setInterval(() => { if (panel.isConnected) refresh(); else clearInterval(timer); }, 250);
  refresh();
}

function release() {
  recording = null;
  stopStream(screen);
  screen = null;
  closeDevice("camera");
  closeDevice("microphone");
}

async function ended({ info, reason, error }) {
  if (error) console.error(error);
  release();
  if (reason) notify(t[reason]);
  if (!info) {
    if (!reason) notify(t.nothing);
    return home();
  }
  return edit(info);
}

async function edit(info) {
  await closeEditor?.();
  closeEditor = null;
  document.title = `${info.name} - Recordillo`;
  try {
    closeEditor = await openEditor({ main, info, t, onBack: home, onNotice: notify });
  } catch (error) {
    console.error(error);
    notify(t.cannotOpen);
    await home();
  }
}

// Recordings
async function fillShelf(shelf) {
  let all = [];
  try { all = await store.list(); } catch (error) { if (canRecord) console.error(error); return; }
  const rescued = all.filter((info) => info.rescued && !info.rescuedShown);
  if (rescued.length) {
    notify(t.rescuedNote(rescued.length));
    for (const info of rescued) store.change(info.id, { rescuedShown: true });
  }
  shelf.replaceChildren(el("h2", {}, t.list), all.length
    ? el("ul", {}, all.map((info) => card(info)))
    : el("p", {}, t.none));
}

function card(info) {
  const picture = el("video", { muted: true, preload: "metadata", playsInline: true, tabIndex: -1 });
  store.open(info.id).then(({ screen: file }) => {
    picture.src = `${URL.createObjectURL(file)}#t=${Math.min(1, info.length / 2)}`;
    picture.onloadeddata = picture.onerror = () => URL.revokeObjectURL(picture.src.split("#")[0]);
  });
  const item = el("li", {},
    el("button", { type: "button", className: "open", ariaLabel: `${t.open}: ${info.name}`, onclick: () => edit(info) }, picture, el("span", { className: "length" }, clock(info.length)), info.rescued && el("span", { className: "badge" }, t.rescued)),
    el("div", {}, el("b", {}, info.name), iconButton(`${t.remove}: ${info.name}`, "remove", { onclick: () => ask(t.removeAsk, info.name, t.remove, async () => { await store.erase(info.id); await fillShelf(main.querySelector(".shelf")); }) })),
    el("span", {}, info.name === whenOf(info.created) ? megabytes(info.size) : `${whenOf(info.created)}, ${megabytes(info.size)}`));
  return item;
}

function ask(question, about, yes, then) {
  const leave = () => { dialog.classList.add("leaving"); setTimeout(() => { dialog.classList.remove("leaving"); dialog.close(); }, 160); };
  dialog.oncancel = (event) => { event.preventDefault(); leave(); };
  dialog.onclick = (event) => { if (event.target === dialog) leave(); };
  dialog.replaceChildren(el("h2", {}, question), el("p", {}, about), el("div", { className: "actions" }, button(t.cancel, { onclick: leave }), button(yes, { className: "main", onclick: () => { leave(); then(); } })));
  dialog.showModal();
}

// Page
document.querySelector("#home").addEventListener("click", () => { if (!recording && !busy) home(); });
document.querySelector("#language").addEventListener("click", async () => {
  if (recording || busy) return;
  settings.lang = settings.lang === "tr" ? "en" : "tr";
  keepSettings();
  translate();
  await home();
});
function translate() {
  t = TEXT[settings.lang];
  document.documentElement.lang = settings.lang;
  document.querySelector("#language").textContent = t.language;
  document.querySelector("#source").textContent = t.source;
}
addEventListener("beforeunload", (event) => { if (recording) event.preventDefault(); });
navigator.mediaDevices?.addEventListener?.("devicechange", () => { if (main.querySelector(".setup") && !busy) drawStage(main.querySelector(".shelf")); });

translate();
home();
