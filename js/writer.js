// A worker that writes one file of a recording to disk. Every piece is flushed right away, so whatever was
// recorded until a crash, a closed tab or a power cut is still there afterwards.
let file;
let at = 0;
let queue = Promise.resolve();

async function handle({ id, name, piece, close }) {
  if (id) {
    const root = await navigator.storage.getDirectory();
    const all = await root.getDirectoryHandle("recordings");
    const folder = await all.getDirectoryHandle(id);
    file = await (await folder.getFileHandle(name, { create: true })).createSyncAccessHandle();
    file.truncate(0);
  } else if (piece) {
    const bytes = new Uint8Array(await piece.arrayBuffer());
    if (file.write(bytes, { at }) !== bytes.length) throw new DOMException("The disk is full", "QuotaExceededError");
    file.flush();
    at += bytes.length;
    postMessage({ written: at });
  } else if (close) {
    file.close();
    postMessage({ closed: true });
  }
}

onmessage = ({ data }) => {
  queue = queue.then(() => handle(data)).catch((error) => postMessage({ error: error.name }));
};
