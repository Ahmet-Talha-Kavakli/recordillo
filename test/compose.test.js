import test from "node:test";
import assert from "node:assert/strict";
import { FORMATS, SHAPES, BACKGROUNDS, DEFAULT_LOOK, frameSize, screenBox, cameraBox, moveCamera } from "../js/compose.js";
import { TEXT } from "../js/text.js";

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);
const inside = (box, frame) => box.x >= -1e-6 && box.y >= -1e-6 && box.x + box.width <= frame.width + 1e-6 && box.y + box.height <= frame.height + 1e-6;

test("a recording keeps its size, in even numbers", () => {
  assert.deepEqual(frameSize(DEFAULT_LOOK, 1441, 901), { width: 1442, height: 902 });
});
test("very large screens are made smaller without changing shape", () => {
  assert.deepEqual(frameSize(DEFAULT_LOOK, 3840, 2160), { width: 1920, height: 1080 });
});
test("the screen fits every format, keeps its shape and stays in the middle", () => {
  for (const format of Object.keys(FORMATS)) for (const background of Object.keys(BACKGROUNDS)) for (const [w, h] of [[1920, 1080], [800, 1400], [3000, 200]]) {
    const look = { ...DEFAULT_LOOK, format, background };
    const frame = frameSize(look, w, h);
    const box = screenBox(look, frame, w, h);
    assert.ok(inside(box, frame));
    near(box.width / box.height, w / h);
    near(box.x * 2 + box.width, frame.width);
  }
});
test("the camera never leaves the picture", () => {
  for (const format of Object.keys(FORMATS)) for (const shape of SHAPES) for (const size of [0.12, 0.6]) {
    let look = { ...DEFAULT_LOOK, format, shape, size };
    const frame = frameSize(look, 1920, 1080);
    for (const [x, y] of [[-500, -500], [9999, 9999], [300, 9999]]) {
      look = moveCamera(look, frame, x, y);
      assert.ok(inside(cameraBox(look, frame), frame), `${format} ${shape} ${size}`);
    }
  }
});
test("the camera goes where it is dragged", () => {
  const frame = { width: 1920, height: 1080 };
  const box = cameraBox(moveCamera(DEFAULT_LOOK, frame, 700, 400), frame);
  near(box.x + box.width / 2, 700);
  near(box.y + box.height / 2, 400);
});
test("both languages say the same things", () => {
  const shape = (value) => (typeof value === "object" ? Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, shape(inner)])) : typeof value);
  assert.deepEqual(shape(TEXT.tr), shape(TEXT.en));
});
