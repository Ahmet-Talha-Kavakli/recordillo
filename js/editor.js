// The editor: playback, trimming, moving the camera, and saving.
import { el, button, iconButton, icon, clock } from "./dom.js";
import { FORMATS, SHAPES, BACKGROUNDS, DEFAULT_LOOK, frameSize, cameraBox, moveCamera, draw } from "./compose.js";
import { exportVideo, exportGif, GIF_LIMIT } from "./export.js";
import * as store from "./store.js";

const SHORTEST = 0.2; // seconds that must stay between the two handles

function loadVideo(blob) {
  const video = el("video", { src: URL.createObjectURL(blob), playsInline: true, preload: "auto" });
  return new Promise((resolve, reject) => {
    video.onloadeddata = () => resolve(video);
    video.onerror = () => reject(new Error("cannot play"));
  });
}

/** Shows a recording in `main`. Returns a function that closes the editor. */
export async function openEditor({ main, info, t, onBack, onNotice }) {
  const files = await store.open(info.id);
  const screen = await loadVideo(files.screen);
  const face = files.camera ? await loadVideo(files.camera).catch(() => null) : null;
  if (face) face.muted = true;
  let look = { ...DEFAULT_LOOK, ...info.look };
  let from = info.from ?? 0;
  let to = Math.min(info.to ?? info.length, info.length);
  let saving = null;
  let open = true;

  // Changes are kept with the recording, a moment after the last one.
  let timer;
  const flush = () => { clearTimeout(timer); timer = null; return store.change(info.id, { look, from, to, name: info.name }).catch(() => {}); };
  const keep = () => { clearTimeout(timer); timer = setTimeout(flush, 400); };

  // Picture
  const canvas = el("canvas", { className: "picture", tabIndex: 0, ariaLabel: t.drag });
  const context = canvas.getContext("2d", { alpha: false });
  let frame;
  const fit = () => {
    const full = frameSize(look, info.width, info.height);
    const scale = Math.min(1, 1280 / Math.max(full.width, full.height));
    frame = { width: Math.round(full.width * scale), height: Math.round(full.height * scale) };
    if (canvas.width !== frame.width || canvas.height !== frame.height) [canvas.width, canvas.height] = [frame.width, frame.height];
    canvas.style.aspectRatio = `${frame.width} / ${frame.height}`;
    canvas.style.setProperty("--ratio", frame.width / frame.height);
  };
  const paint = () => draw(context, frame, look,
    { image: screen, width: info.width, height: info.height },
    face && face.readyState >= 2 && { image: face, width: face.videoWidth, height: face.videoHeight });

  const faceTime = () => Math.min(Math.max(0, screen.currentTime - (info.offset ?? 0)), face.duration || Infinity);
  const seek = (time) => {
    screen.currentTime = Math.min(Math.max(from, time), to);
    if (face) face.currentTime = faceTime();
    update();
  };
  const play = async () => {
    if (screen.currentTime >= to - 0.05 || screen.currentTime < from) seek(from);
    await Promise.all([screen.play(), face?.play()]).catch(() => {});
  };
  const pause = () => { screen.pause(); face?.pause(); };
  const toggle = () => (screen.paused ? play() : pause());

  function tick() {
    if (!open) return;
    if (!screen.paused) {
      if (screen.currentTime >= to || screen.ended) { pause(); screen.currentTime = to; }
      else if (face && Math.abs(face.currentTime - faceTime()) > 0.12) face.currentTime = faceTime();
      update();
    }
    paint();
    requestAnimationFrame(tick);
  }

  // Dragging the face
  const pointOf = (event) => {
    const box = canvas.getBoundingClientRect();
    return { x: ((event.clientX - box.left) / box.width) * frame.width, y: ((event.clientY - box.top) / box.height) * frame.height };
  };
  const onFace = ({ x, y }) => {
    if (!face || !look.camera) return false;
    const box = cameraBox(look, frame);
    return x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
  };
  let grip = null;
  canvas.addEventListener("pointerdown", (event) => {
    const point = pointOf(event);
    if (!onFace(point)) { toggle(); return; }
    const box = cameraBox(look, frame);
    grip = { x: point.x - box.x - box.width / 2, y: point.y - box.y - box.height / 2 };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener("pointermove", (event) => {
    const point = pointOf(event);
    canvas.style.cursor = grip ? "grabbing" : onFace(point) ? "grab" : "pointer";
    if (grip) look = moveCamera(look, frame, point.x - grip.x, point.y - grip.y);
  });
  for (const type of ["pointerup", "pointercancel"]) canvas.addEventListener(type, () => { if (grip) { grip = null; keep(); } });
  canvas.addEventListener("keydown", (event) => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!step || !face) return;
    event.preventDefault();
    look = { ...look, x: Math.min(1, Math.max(0, look.x + step[0] * 0.03)), y: Math.min(1, Math.max(0, look.y + step[1] * 0.03)) };
    keep();
  });

  // Timeline
  const playButton = iconButton(t.play, "play", { onclick: toggle });
  const time = el("span", { className: "time" });
  const cuts = [el("div", { className: "cut" }), el("div", { className: "cut" })];
  const strip = el("canvas", { className: "strip", width: 1200, height: 72 });
  const kept = el("div", { className: "kept" });
  const head = el("div", { className: "head" });
  const handle = (which, label) => {
    const node = el("div", { className: `handle ${which}`, tabIndex: 0, role: "slider", ariaLabel: label });
    const set = (value) => {
      pause();
      if (which === "start") from = Math.min(Math.max(0, value), to - SHORTEST);
      else to = Math.max(Math.min(info.length, value), from + SHORTEST);
      seek(which === "start" ? from : to);
      keep();
    };
    node.addEventListener("pointerdown", (event) => { event.stopPropagation(); node.setPointerCapture(event.pointerId); });
    node.addEventListener("pointermove", (event) => { if (node.hasPointerCapture(event.pointerId)) set(timeAt(event)); });
    node.addEventListener("keydown", (event) => {
      const step = { ArrowLeft: -0.1, ArrowRight: 0.1, PageDown: -1, PageUp: 1 }[event.key];
      if (!step) return;
      event.preventDefault();
      set((which === "start" ? from : to) + step);
    });
    return node;
  };
  const start = handle("start", t.start);
  const end = handle("end", t.end);
  const bar = el("div", { className: "bar" }, strip, cuts, kept, start, end, head);
  const timeAt = (event) => {
    const box = bar.getBoundingClientRect();
    return ((event.clientX - box.left) / box.width) * info.length;
  };
  bar.addEventListener("pointerdown", (event) => { bar.setPointerCapture(event.pointerId); seek(timeAt(event)); });
  bar.addEventListener("pointermove", (event) => { if (bar.hasPointerCapture(event.pointerId)) seek(timeAt(event)); });

  function update() {
    const share = (value) => `${(value / info.length) * 100}%`;
    start.style.left = share(from);
    end.style.left = share(to);
    cuts[0].style.right = share(info.length - from);
    cuts[1].style.left = share(to);
    kept.style.left = share(from);
    kept.style.right = share(info.length - to);
    head.style.left = share(Math.min(screen.currentTime, info.length));
    time.textContent = `${clock(screen.currentTime - from, true)} / ${clock(to - from, true)}`;
    for (const [node, value] of [[start, from], [end, to]]) {
      node.ariaValueMin = "0";
      node.ariaValueMax = info.length.toFixed(1);
      node.ariaValueNow = value.toFixed(1);
      node.ariaValueText = clock(value, true);
    }
    const label = screen.paused ? t.play : t.halt;
    if (playButton.title !== label) {
      playButton.title = playButton.ariaLabel = label;
      playButton.replaceChildren(icon(screen.paused ? "play" : "pause"));
    }
  }
  for (const type of ["play", "pause", "seeked"]) screen.addEventListener(type, update);

  /** Small pictures along the timeline. */
  async function fillStrip() {
    const reader = await loadVideo(files.screen);
    reader.muted = true;
    const brush = strip.getContext("2d");
    const width = strip.height * (info.width / info.height);
    const count = Math.max(1, Math.ceil(strip.width / width));
    for (let i = 0; i < count && open; i++) {
      await new Promise((resolve) => {
        reader.onseeked = resolve;
        reader.currentTime = Math.min(info.length - 0.05, ((i + 0.5) / count) * info.length);
      });
      brush.drawImage(reader, i * width, 0, width, strip.height);
    }
    URL.revokeObjectURL(reader.src);
  }

  // Panel
  const choices = (values, names, key, paintChoice) => {
    const nodes = values.map((value) => el("button", {
      type: "button", className: "choice", title: names[value], ariaLabel: names[value], ariaPressed: String(look[key] === value),
      onclick: () => {
        look = { ...look, [key]: value };
        nodes.forEach((node, i) => { node.ariaPressed = String(values[i] === value); });
        fit();
        keep();
      },
    }, paintChoice(value), key !== "background" && names[value]));
    return el("div", { className: `choices ${key}` }, nodes);
  };
  const tickBox = (label, key, onchange) => el("label", { className: "switch" }, label,
    el("input", { type: "checkbox", role: "switch", checked: look[key], onchange: (event) => { look = { ...look, [key]: event.target.checked }; onchange?.(); keep(); } }));
  const faceOptions = el("div", { className: "stack" },
    choices(SHAPES, t.shapes, "shape", (shape) => el("i", { className: `mark ${shape}` })),
    el("label", { className: "range" }, t.size, el("input", { type: "range", min: 0.12, max: 0.6, step: 0.01, value: look.size, oninput: (event) => { look = { ...look, size: Number(event.target.value) }; keep(); } })),
    tickBox(t.mirror, "mirror"));
  faceOptions.hidden = !look.camera;

  // Saving
  const status = el("div", { className: "saving", role: "status" });
  const save = async (make) => {
    if (saving) return;
    pause();
    if (make === exportGif && to - from > GIF_LIMIT) { onNotice(t.gifLimit(GIF_LIMIT)); return; }
    saving = new AbortController();
    const meter = el("progress", { max: 1, value: 0 });
    const words = el("span", {}, t.making(0));
    status.replaceChildren(words, meter, button(t.cancel, { onclick: () => saving.abort() }));
    tools.hidden = true;
    try {
      const { file, extension } = await make({
        info, look, screen: files.screen, camera: files.camera, from, to, signal: saving.signal,
        onProgress: (done) => { meter.value = done; words.textContent = t.making(Math.floor(done * 100)); },
      });
      const link = el("a", { href: URL.createObjectURL(file), download: `${info.name.replace(/[\\/:*?"<>|]+/g, "-").trim() || "Recordillo"}.${extension}` });
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      onNotice(t.done);
    } catch (error) {
      if (!saving.signal.aborted) {
        console.error(error);
        onNotice(error?.name === "QuotaExceededError" ? t.full : t.failed);
      }
    }
    saving = null;
    status.replaceChildren();
    tools.hidden = false;
  };
  const tools = el("div", { className: "tools" },
    button(t.gif, { onclick: () => save(exportGif) }, "image"),
    button(t.video, { className: "main", onclick: () => save(exportVideo) }, "video"));

  fit();
  main.replaceChildren(el("section", { className: "editor" },
    el("div", { className: "row" },
      iconButton(t.back, "back", { onclick: onBack }),
      el("input", { className: "name", value: info.name, ariaLabel: t.name, maxLength: 80, oninput: (event) => { info.name = event.target.value; keep(); } }),
      tools, status),
    el("div", { className: "work" },
      el("div", { className: "view" },
        el("div", { className: "stage" }, canvas),
        el("div", { className: "timeline" }, playButton, bar, time)),
      el("aside", {},
        face && el("section", {}, el("h2", {}, t.face), tickBox(t.show, "camera", () => { faceOptions.hidden = !look.camera; }), faceOptions),
        el("section", {}, el("h2", {}, t.format), choices(Object.keys(FORMATS), t.formats, "format", (format) => el("i", { className: `mark ${format}` }))),
        el("section", {}, el("h2", {}, t.background), choices(Object.keys(BACKGROUNDS), t.backgrounds, "background", (name) => {
          const colors = BACKGROUNDS[name];
          return el("i", { className: "swatch", style: colors ? `background: linear-gradient(135deg, ${colors})` : "" });
        }))))));

  const keys = (event) => {
    if (event.code !== "Space" || event.target.closest("input, button, dialog")) return;
    event.preventDefault();
    toggle();
  };
  document.addEventListener("keydown", keys);
  seek(from);
  requestAnimationFrame(tick);
  fillStrip().catch(() => {});

  return async () => {
    open = false;
    saving?.abort();
    document.removeEventListener("keydown", keys);
    pause();
    for (const video of [screen, face]) if (video) URL.revokeObjectURL(video.src);
    if (timer) await flush();
  };
}
