# Recordillo

**[Open it](https://ahmet-talha-kavakli.github.io/recordillo/)**

A screen recorder that runs in your browser and does not lose your recording. Armadillos keep the important things under a shell; so does this one.

![The editor: a recorded slide on a clay background with the camera in a circle, and a timeline below](docs/cover.png)

- **Nothing to install, nothing uploaded.** Recordings are kept on your computer, in the browser's own storage.
- **A crash does not cost you the recording.** Every second is written to disk as it happens. If the browser dies, open the page again and the recording is there.
- **Your face stays movable.** Screen and camera are recorded as two files, so you can move, resize, reshape or remove yourself afterwards.
- Trim the ends, choose a format (original, wide, tall, square) and a background, then save an MP4 or a GIF of up to 60 seconds.
- English and Turkish.

## Run it yourself

```
npm start
```

Then open http://localhost:3000. You need Node 20 or newer. There is nothing to install and no build step.

## How it works

| File | What it does |
| --- | --- |
| `js/recorder.js` | Records the screen (with sound) and the camera with two `MediaRecorder`s |
| `js/writer.js` | A worker that writes each second straight to disk and flushes it |
| `js/store.js` | The list of recordings. Finds the ones that were cut off and repairs them |
| `js/compose.js` | Decides where everything goes. The preview and the export share it, so they match |
| `js/export.js` | Decodes, draws and encodes the finished video or GIF |
| `js/editor.js`, `js/app.js` | The pages |

A recording that was cut off has no length and no index, so most players cannot seek in it. On the next visit it is rewritten with both; the picture and sound are copied as they are.

A web page can tell which recordings were abandoned and which are still running in another tab because each running one holds a [web lock](https://developer.mozilla.org/docs/Web/API/Web_Locks_API). The browser lets go of the lock when the tab dies.

## Tests

`npm test` covers the layout. The rest was tried by hand and by script in Chrome on Windows: recording a tab with sound, pausing, closing the recorded tab, killing the browser in the middle of a recording, and measuring the saved video. Picture, camera and sound were within a tenth of a second of each other, also after a pause.

## Good to know

- Only Chrome on Windows has been tested, with simulated camera and microphone input. Edge should behave the same. Firefox and Safari have not been tried.
- Recording a screen needs a computer. Phone browsers do not offer it.
- The computer's sound is only recorded if the browser offers it. In Chrome that is a tick box in the window where you choose what to share.
- Clearing the browser's site data also clears your recordings. Save the ones you want to keep.
- Exported video is 30 frames per second and at most 1920 pixels on its longest side.

## Thanks

[Mediabunny](https://mediabunny.dev) (MPL-2.0) reads and writes the video files and [gifenc](https://github.com/mattdesl/gifenc) (MIT) makes the GIFs. Both are included unchanged in `vendor/`, apart from a removed source map link, with their licences.

Made by [Ahmet Talha Kavaklı](https://github.com/Ahmet-Talha-Kavakli), founder of [Cantelia](https://cantelia.ai). MIT licence.
