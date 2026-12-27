// The recordings, kept in the browser's private folder on this computer. Nothing is uploaded.
//   recordings/<id>/info.json   name, length, look...
//   recordings/<id>/screen, camera           finished files that can be searched through
//   recordings/<id>/screen.part, camera.part files still being recorded, or left behind by a crash
import { Input, Output, BlobSource, StreamTarget, Conversion, ALL_FORMATS, MP4, QTFF, Mp4OutputFormat, WebMOutputFormat } from "../vendor/mediabunny.js";

const LOCK = "recordillo-";

async function recordings() {
  return (await navigator.storage.getDirectory()).getDirectoryHandle("recordings", { create: true });
}
const folderOf = async (id) => (await recordings()).getDirectoryHandle(id);

async function read(folder, name) {
  try { return await (await folder.getFileHandle(name)).getFile(); } catch { return null; }
}
async function write(folder, name, content) {
  const stream = await (await folder.getFileHandle(name, { create: true })).createWritable();
  await stream.write(content);
  await stream.close();
}
const remove = (folder, name) => folder.removeEntry(name).catch(() => {});

export async function create(info) {
  const folder = await (await recordings()).getDirectoryHandle(info.id, { create: true });
  await write(folder, "info.json", JSON.stringify(info));
  navigator.storage.persist?.().catch(() => {}); // asks the browser not to clean up by itself
}

/** Opens a file for recording. Returns { add(blob), close() }. */
export function openWriter(id, name, { onWritten, onError }) {
  const worker = new Worker(new URL("./writer.js", import.meta.url), { type: "module" });
  let finished;
  const closed = new Promise((resolve) => { finished = resolve; });
  worker.onmessage = ({ data }) => {
    if (data.written) onWritten(data.written);
    if (data.error) onError(data.error);
    if (data.closed || data.error) finished();
  };
  worker.onerror = () => { onError("WorkerError"); finished(); };
  worker.postMessage({ id, name: `${name}.part` });
  return {
    add: (piece) => worker.postMessage({ piece }),
    close: async () => { worker.postMessage({ close: true }); await closed; worker.terminate(); },
  };
}

/** Marks a recording as being made in this tab, until the returned function is called. */
export function claim(id) {
  let release;
  navigator.locks.request(LOCK + id, () => new Promise((resolve) => { release = resolve; }));
  return () => release?.();
}

/**
 * Rewrites a raw recording with its length and an index, so it can be played from any point. The pictures and the
 * sound are copied as they are. The raw file is deleted only once the new one is complete.
 */
async function tidy(folder, name) {
  const raw = await read(folder, `${name}.part`);
  if (!raw) return;
  if (raw.size) {
    const input = new Input({ source: new BlobSource(raw), formats: ALL_FORMATS });
    try {
      const mp4 = [MP4, QTFF].includes(await input.getFormat());
      const stream = await (await folder.getFileHandle(`${name}.new`, { create: true })).createWritable();
      const output = new Output({ format: mp4 ? new Mp4OutputFormat({ fastStart: false }) : new WebMOutputFormat(), target: new StreamTarget(stream, { chunked: true }) });
      const conversion = await Conversion.init({ input, output, showWarnings: false });
      if (!conversion.isValid) throw new Error("Nothing usable was recorded");
      await conversion.execute();
      await remove(folder, name);
      await (await folder.getFileHandle(`${name}.new`)).move(name);
    } finally {
      input.dispose();
    }
  }
  await remove(folder, `${name}.part`);
}

/** Finishes a recording, whether it ended normally or was cut off. */
export async function finish(id, changes = {}) {
  const folder = await folderOf(id);
  await tidy(folder, "screen");
  // A camera file that cannot be saved should not cost you the screen.
  await tidy(folder, "camera").catch(() => remove(folder, "camera.part"));
  const screen = await read(folder, "screen");
  if (!screen) {
    await erase(id);
    return null;
  }
  const input = new Input({ source: new BlobSource(screen), formats: ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack();
  const info = {
    ...JSON.parse(await (await read(folder, "info.json")).text()),
    ...changes,
    state: "done",
    length: await input.computeDuration(),
    width: await track.getDisplayWidth(),
    height: await track.getDisplayHeight(),
    camera: Boolean(await read(folder, "camera")),
  };
  input.dispose();
  await write(folder, "info.json", JSON.stringify(info));
  return info;
}

/** Every recording, newest first. Ones that were cut off are repaired on the way and marked `rescued`. */
export async function list() {
  const { held } = await navigator.locks.query();
  const busy = new Set(held.map((lock) => lock.name));
  const found = [];
  for await (const [id, folder] of (await recordings()).entries()) {
    if (folder.kind !== "directory" || busy.has(LOCK + id)) continue;
    try {
      const info = JSON.parse(await (await read(folder, "info.json")).text());
      const done = info.state === "done" ? info : await finish(id, { rescued: true });
      if (done) found.push({ ...done, size: await sizeOf(folder) });
    } catch (error) {
      // Left alone on purpose: a folder that cannot be read now is never deleted.
      console.warn(`Recording ${id} cannot be opened`, error);
    }
  }
  return found.sort((a, b) => b.created - a.created);
}

async function sizeOf(folder) {
  let size = 0;
  for await (const entry of folder.values()) if (entry.kind === "file") size += (await entry.getFile()).size;
  return size;
}

export async function open(id) {
  const folder = await folderOf(id);
  return { screen: await read(folder, "screen"), camera: await read(folder, "camera") };
}

export async function change(id, changes) {
  const folder = await folderOf(id);
  const info = { ...JSON.parse(await (await read(folder, "info.json")).text()), ...changes };
  await write(folder, "info.json", JSON.stringify(info));
}

export async function erase(id) {
  await (await recordings()).removeEntry(id, { recursive: true });
}

/** A file on disk for an export, so that long videos do not have to fit in memory. */
export async function exportFile() {
  const root = await navigator.storage.getDirectory();
  const handle = await root.getFileHandle("export", { create: true });
  return { stream: await handle.createWritable(), file: () => handle.getFile() };
}
