// Records the screen and the camera at the same time, into two separate files.
// Separate files are why your face can still be moved, resized or removed afterwards. They also keep recording
// at full speed when this tab is in the background, which drawing both into one picture would not.
import * as store from "./store.js";

const VIDEO_TYPES = ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"];
const PIECE = 1000; // milliseconds between two writes to disk: the most a crash can cost

export const canRecord = Boolean(navigator.mediaDevices?.getDisplayMedia && window.MediaRecorder && navigator.storage?.getDirectory);

export const pickScreen = () => navigator.mediaDevices.getDisplayMedia({
  video: { frameRate: { ideal: 30, max: 60 } },
  audio: true,
  systemAudio: "include",
  selfBrowserSurface: "exclude",
  surfaceSwitching: "include",
});

export const openCamera = (deviceId) => navigator.mediaDevices.getUserMedia({
  video: { deviceId: deviceId ? { exact: deviceId } : undefined, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
});

export const openMicrophone = (deviceId) => navigator.mediaDevices.getUserMedia({
  audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: true, noiseSuppression: true },
});

export const stopStream = (stream) => stream?.getTracks().forEach((track) => track.stop());

/** Reads how loud a stream is, from 0 to 1. */
export function createMeter(stream) {
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  analyser.fftSize = 512;
  context.createMediaStreamSource(stream).connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  return {
    read() {
      analyser.getFloatTimeDomainData(samples);
      const loudness = Math.sqrt(samples.reduce((sum, sample) => sum + sample * sample, 0) / samples.length);
      return Math.min(1, loudness * 5);
    },
    close: () => context.close(),
  };
}

/** screen, camera and microphone are streams; the last two may be null. */
export async function startRecording({ screen, camera, microphone, look, name, onSize, onEnd }) {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const release = store.claim(id);
  await store.create({ id, name, created: Date.now(), state: "recording", look, offset: 0 });

  // The microphone and the computer's sound become one track. It is there even when both are missing, because its
  // steady flow is what gives a recording of a motionless screen the right length.
  const audio = new AudioContext();
  const mixed = audio.createMediaStreamDestination();
  for (const stream of [screen, microphone]) {
    if (stream?.getAudioTracks().length) audio.createMediaStreamSource(stream).connect(mixed);
  }
  const silence = audio.createConstantSource();
  const mute = audio.createGain();
  mute.gain.value = 0;
  silence.connect(mute).connect(mixed);
  silence.start();
  await audio.resume();

  const sizes = {};
  const parts = [];
  let ending = null;
  const fail = (reason) => { if (!ending) end(reason); };

  function record(part, stream, bits) {
    const type = VIDEO_TYPES.find((candidate) => MediaRecorder.isTypeSupported(candidate));
    const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: bits, audioBitsPerSecond: 160_000 });
    const writer = store.openWriter(id, part, {
      onWritten: (size) => {
        sizes[part] = size;
        onSize(Object.values(sizes).reduce((sum, one) => sum + one, 0));
      },
      onError: (error) => fail(error === "QuotaExceededError" ? "full" : "disk"),
    });
    const one = { recorder, writer, startedAt: 0 };
    recorder.onstart = () => { one.startedAt = performance.now(); };
    recorder.ondataavailable = ({ data }) => { if (data.size) writer.add(data); };
    recorder.onerror = () => { if (part === "screen") fail("recorder"); };
    one.stopped = new Promise((resolve) => { recorder.onstop = resolve; });
    parts.push(one);
  }
  record("screen", new MediaStream([...screen.getVideoTracks(), ...mixed.stream.getAudioTracks()]), 8_000_000);
  if (camera) record("camera", new MediaStream(camera.getVideoTracks()), 3_000_000);
  for (const { recorder } of parts) recorder.start(PIECE);

  // The time shown on screen, without the pauses.
  let before = 0;
  let since = performance.now();
  let paused = false;

  function end(reason = null) {
    ending ??= (async () => {
      if (!paused) before += performance.now() - since;
      paused = true;
      for (const { recorder } of parts) if (recorder.state !== "inactive") recorder.stop();
      await Promise.all(parts.map(async ({ stopped, writer }) => { await stopped; await writer.close(); }));
      audio.close();
      const [first, second] = parts;
      const offset = second?.startedAt ? (second.startedAt - first.startedAt) / 1000 : 0;
      try {
        return { info: await store.finish(id, { offset }), reason };
      } finally {
        release();
      }
    })();
    ending.then(onEnd, (error) => onEnd({ info: null, reason: "disk", error }));
    return ending;
  }

  // "Stop sharing" in the browser's own bar, or closing the recorded window, ends the recording too.
  screen.getVideoTracks()[0].addEventListener("ended", () => { if (!ending) end(); });

  return {
    id,
    end,
    get paused() { return paused; },
    get seconds() { return (before + (paused ? 0 : performance.now() - since)) / 1000; },
    togglePause() {
      if (ending) return;
      paused = !paused;
      if (paused) before += performance.now() - since;
      else since = performance.now();
      for (const { recorder } of parts) if (paused) recorder.pause(); else recorder.resume();
    },
  };
}
