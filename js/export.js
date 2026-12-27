// Turns a recording into a finished video or GIF. Faster than playing it, and nothing leaves the computer.
import {
  Input, Output, BlobSource, StreamTarget, ALL_FORMATS, Mp4OutputFormat, WebMOutputFormat, CanvasSink, CanvasSource,
  AudioBufferSink, AudioBufferSource, getFirstEncodableVideoCodec, getFirstEncodableAudioCodec, Quality,
} from "../vendor/mediabunny.js";
import { GIFEncoder, quantize, applyPalette } from "../vendor/gifenc.js";
import { frameSize, draw } from "./compose.js";
import { exportFile } from "./store.js";

const VIDEO_RATE = 30;
const GIF_RATE = 12;
const GIF_LONGEST = 720;
export const GIF_LIMIT = 60; // seconds

const openInput = (blob) => new Input({ source: new BlobSource(blob), formats: ALL_FORMATS });

/** Yields { time } for each picture, after drawing it on the canvas. */
async function* pictures({ screenInput, cameraInput, info, look, from, to, rate, canvas, frame, signal }) {
  const context = canvas.getContext("2d", { alpha: false, willReadFrequently: rate === GIF_RATE });
  const count = Math.max(1, Math.round((to - from) * rate));
  const times = Array.from({ length: count }, (_, i) => from + i / rate);
  const read = async (input, shift, longest) => {
    const track = await input.getPrimaryVideoTrack();
    if (!(await track.canDecode())) throw new Error("This browser cannot read the recording");
    const width = await track.getDisplayWidth();
    const height = await track.getDisplayHeight();
    const first = await track.getFirstTimestamp();
    const scale = Math.min(1, longest / Math.max(width, height));
    const size = { width: Math.round(width * scale), height: Math.round(height * scale) };
    // Before the first picture there is nothing to show, so the first one is used.
    const frames = new CanvasSink(track, { ...size, fit: "contain", poolSize: 2 }).canvasesAtTimestamps(times.map((time) => Math.max(first, time - shift)));
    return { size, frames };
  };
  const longest = Math.max(frame.width, frame.height);
  const screen = await read(screenInput, 0, longest);
  const camera = cameraInput && look.camera ? await read(cameraInput, info.offset, Math.min(1280, longest)) : null;
  try {
    for (let i = 0; i < count; i++) {
      signal.throwIfAborted();
      const [one, two] = await Promise.all([screen.frames.next(), camera?.frames.next()]);
      draw(context, frame, look,
        one.value && { image: one.value.canvas, ...screen.size },
        two?.value && { image: two.value.canvas, ...camera.size });
      yield { time: i / rate, done: (i + 1) / count };
    }
  } finally {
    await screen.frames.return();
    await camera?.frames.return();
  }
}

/** The sound between two moments, cut exactly and without gaps. */
async function* sound(track, from, to) {
  let at = from;
  for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers(from, to)) {
    const rate = buffer.sampleRate;
    const gap = Math.round((timestamp - at) * rate);
    if (gap > rate * 0.02) {
      yield new AudioBuffer({ length: gap, numberOfChannels: buffer.numberOfChannels, sampleRate: rate });
      at += gap / rate;
    }
    const start = Math.max(0, Math.round((at - timestamp) * rate));
    const end = Math.min(buffer.length, Math.round((to - timestamp) * rate));
    if (end <= start) continue;
    let piece = buffer;
    if (start > 0 || end < buffer.length) {
      piece = new AudioBuffer({ length: end - start, numberOfChannels: buffer.numberOfChannels, sampleRate: rate });
      for (let channel = 0; channel < buffer.numberOfChannels; channel++) piece.copyToChannel(buffer.getChannelData(channel).subarray(start, end), channel);
    }
    yield piece;
    at += piece.length / rate;
  }
}

/** job: { info, look, screen, camera, from, to, signal, onProgress }. Resolves to { file, extension }. */
export async function exportVideo(job) {
  const { info, look, screen, camera, from, to, signal, onProgress } = job;
  const frame = frameSize(look, info.width, info.height);
  const quality = new Quality("high");
  const options = { width: frame.width, height: frame.height, quality, frameRate: VIDEO_RATE };
  // H.264 plays everywhere. Browsers without it get a WebM file.
  let codec = await getFirstEncodableVideoCodec(["avc"], options);
  const mp4 = Boolean(codec);
  codec ??= await getFirstEncodableVideoCodec(["vp9", "vp8"], options);
  if (!codec) throw new Error("This browser cannot make videos");
  const audioCodec = await getFirstEncodableAudioCodec(mp4 ? ["aac", "opus"] : ["opus"]);

  const disk = await exportFile();
  const output = new Output({ format: mp4 ? new Mp4OutputFormat({ fastStart: false }) : new WebMOutputFormat(), target: new StreamTarget(disk.stream, { chunked: true }) });
  const canvas = new OffscreenCanvas(frame.width, frame.height);
  const video = new CanvasSource(canvas, { codec, quality, keyFrameInterval: 2 });
  output.addVideoTrack(video, { frameRate: VIDEO_RATE });
  const screenInput = openInput(screen);
  const cameraInput = camera && openInput(camera);
  try {
    const audioTrack = audioCodec && await screenInput.getPrimaryAudioTrack();
    const audio = audioTrack && new AudioBufferSource({ codec: audioCodec, quality });
    if (audio) output.addAudioTrack(audio);
    await output.start();
    await Promise.all([
      (async () => {
        for await (const { time, done } of pictures({ screenInput, cameraInput, info, look, from, to, rate: VIDEO_RATE, canvas, frame, signal })) {
          await video.add(time, 1 / VIDEO_RATE);
          onProgress(done);
        }
        video.close();
      })(),
      (async () => {
        if (!audio) return;
        for await (const piece of sound(audioTrack, from, to)) {
          signal.throwIfAborted();
          await audio.add(piece);
        }
        audio.close();
      })(),
    ]);
    await output.finalize();
    return { file: await disk.file(), extension: mp4 ? "mp4" : "webm", type: mp4 ? "video/mp4" : "video/webm" };
  } catch (error) {
    await output.cancel().catch(() => {});
    throw error;
  } finally {
    screenInput.dispose();
    cameraInput?.dispose();
  }
}

export async function exportGif(job) {
  const { info, look, screen, camera, from, to, signal, onProgress } = job;
  const full = frameSize(look, info.width, info.height);
  const scale = Math.min(1, GIF_LONGEST / Math.max(full.width, full.height));
  const frame = { width: Math.round(full.width * scale), height: Math.round(full.height * scale) };
  const canvas = new OffscreenCanvas(frame.width, frame.height);
  const screenInput = openInput(screen);
  const cameraInput = camera && openInput(camera);
  const gif = GIFEncoder();
  try {
    let shown = 0; // GIF counts in hundredths of a second, so the rounding is evened out over time
    for await (const { time, done } of pictures({ screenInput, cameraInput, info, look, from, to, rate: GIF_RATE, canvas, frame, signal })) {
      const { data } = canvas.getContext("2d").getImageData(0, 0, frame.width, frame.height);
      const palette = quantize(data, 256);
      const until = Math.round((time + 1 / GIF_RATE) * 100);
      gif.writeFrame(applyPalette(data, palette), frame.width, frame.height, { palette, delay: (until - shown) * 10 });
      shown = until;
      onProgress(done);
      await new Promise((resolve) => { setTimeout(resolve); }); // keeps the page alive
    }
    gif.finish();
    return { file: new Blob([gif.bytes()], { type: "image/gif" }), extension: "gif", type: "image/gif" };
  } finally {
    screenInput.dispose();
    cameraInput?.dispose();
  }
}
