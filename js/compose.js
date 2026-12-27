// Where everything goes in the picture. The preview and the exported video use the same code, so they always match.
export const FORMATS = { original: null, wide: [1920, 1080], tall: [1080, 1920], square: [1080, 1080] };
export const SHAPES = ["circle", "square", "wide"];
export const BACKGROUNDS = { none: null, clay: ["#e2886b", "#c9604d"], sand: ["#e9cf9f", "#d9b27a"], moss: ["#7fae8c", "#4f8a72"], sea: ["#6fa8bd", "#417f9d"], ink: ["#38423f", "#1c2422"] };
export const DEFAULT_LOOK = { format: "original", background: "none", camera: true, shape: "circle", size: 0.26, x: 0.97, y: 0.96, mirror: false };

const LONGEST = 1920;
const even = (value) => Math.max(2, Math.round(value / 2) * 2);

/** Size of the finished picture. Video encoders want even numbers. */
export function frameSize(look, width, height) {
  if (FORMATS[look.format]) return { width: FORMATS[look.format][0], height: FORMATS[look.format][1] };
  const scale = Math.min(1, LONGEST / Math.max(width, height));
  return { width: even(width * scale), height: even(height * scale) };
}

/** The screen, as large as it fits, in the middle. */
export function screenBox(look, frame, width, height) {
  const edge = look.background === "none" ? 0 : Math.min(frame.width, frame.height) * 0.06;
  const scale = Math.min((frame.width - 2 * edge) / width, (frame.height - 2 * edge) / height);
  const box = { width: width * scale, height: height * scale };
  return { x: (frame.width - box.width) / 2, y: (frame.height - box.height) / 2, ...box };
}

/** The camera. x and y run from 0 to 1 and can never push it out of the picture. */
export function cameraBox(look, frame) {
  const height = Math.min(frame.width, frame.height) * look.size;
  const width = look.shape === "wide" ? Math.min(height * (16 / 9), frame.width) : height;
  return { x: look.x * (frame.width - width), y: look.y * (frame.height - height), width, height };
}

/** Puts the middle of the camera at a point of the picture, as far as the edges allow. */
export function moveCamera(look, frame, x, y) {
  const box = cameraBox(look, frame);
  const share = (value, room) => (room > 0 ? Math.min(1, Math.max(0, value / room)) : 0.5);
  return { ...look, x: share(x - box.width / 2, frame.width - box.width), y: share(y - box.height / 2, frame.height - box.height) };
}

/** screen and camera: { image, width, height } with anything a canvas can draw. camera may be null. */
export function draw(context, frame, look, screen, camera) {
  const colors = BACKGROUNDS[look.background];
  if (colors) {
    const gradient = context.createLinearGradient(0, 0, frame.width, frame.height);
    gradient.addColorStop(0, colors[0]);
    gradient.addColorStop(1, colors[1]);
    context.fillStyle = gradient;
  } else context.fillStyle = "#111614";
  context.fillRect(0, 0, frame.width, frame.height);

  if (screen) {
    const box = screenBox(look, frame, screen.width, screen.height);
    context.save();
    if (colors) {
      context.beginPath();
      context.roundRect(box.x, box.y, box.width, box.height, Math.min(frame.width, frame.height) * 0.018);
      context.clip();
    }
    context.drawImage(screen.image, box.x, box.y, box.width, box.height);
    context.restore();
  }

  if (camera && look.camera) {
    const box = cameraBox(look, frame);
    // Fill the shape and cut off what sticks out.
    const scale = Math.max(box.width / camera.width, box.height / camera.height);
    const from = { width: box.width / scale, height: box.height / scale };
    context.save();
    context.beginPath();
    context.roundRect(box.x, box.y, box.width, box.height, look.shape === "circle" ? box.width / 2 : box.height * 0.12);
    context.clip();
    context.translate(box.x + box.width / 2, box.y + box.height / 2);
    if (look.mirror) context.scale(-1, 1);
    context.drawImage(camera.image, (camera.width - from.width) / 2, (camera.height - from.height) / 2, from.width, from.height,
      -box.width / 2, -box.height / 2, box.width, box.height);
    context.restore();
  }
}
