# banjo-tuner

A tuner for a 5-string banjo that runs in the browser, styled on a vintage Vega open-back.

- Tap the round tuner to start or stop listening.
- Tap a string button to choose and hear that string; tap it again to return to auto-detect.
- Tap the tuning name or arrows to change tuning; − and + set the capo.
- Swipe, or use the tabs, between the pegs, the whole banjo and a view you can spin.

## On an iPhone

Open the GitHub Pages address in Safari, then tap Share → Add to Home Screen.

## Code

`tracker.js` picks the string and measures its pitch (helped by `pitch.js`), `app.js` the tuner and controls, `scene.js` the 3D banjo (three.js, MIT licence, in `vendor/`). When changing code, raise the `?v=` number in `index.html`, `app.js` and `sw.js` so phones load the new files together.
