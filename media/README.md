# Explainer video

`explainer.html` is the 36-second explainer as a web page: `explainer.js` draws every frame for a given time, and
`render.mjs` turns it into a video, frame by frame, with a headless browser and ffmpeg. It uses the website's own
`glass.css`, `styles.css` and fonts, so the video always matches the site. Captions only, no voice.

The rendered files live in `site/media/` (`explainer.mp4` and `explainer-poster.jpg`) so the website can show
them, and `docs/preview.gif` is the short preview at the top of the main README.

## Re-render

You need Node.js 20+, Microsoft Edge or Google Chrome, and [ffmpeg](https://ffmpeg.org/) on your `PATH`.

```bash
# from the repository root
npm i --no-save playwright-core

# 1. the real envkeeper output the video shows (runs the real modules on the website's samples)
node media/build-data.mjs

# 2. a few stills to check first (PNG files in ./stills)
node media/render.mjs media/explainer.html --stills 2,4.6,11,22.8,27.6,35.4 --dir stills --query owner=<username>

# 3. the video, poster and GIF
node media/render.mjs media/explainer.html --out site/media/explainer.mp4 \
  --poster 22.8 --poster-out site/media/explainer-poster.jpg \
  --gif docs/preview.gif --gif-from 15.5 --gif-to 23.3 --gif-width 640 \
  --query owner=<username>
```

`--query owner=<username>` puts your GitHub user name into the end card (`<username>.github.io/envkeeper` and
`npx github:<username>/envkeeper`). `render.mjs` uses Edge by default; to use Chrome instead, change
`channel: 'msedge'` to `channel: 'chrome'` near the top of the file.

After rendering, the script prints the video's format and duration and checks for black or frozen frames.

## What the video shows

Nothing in it is mocked up. `build-data.mjs` runs envkeeper's own `check`, `scan`, `init` and output formatting on
the same sample files the website's playground loads (`site/samples.js`) and saves the results in
`explainer-data.js`:

- **check**: 3 errors and 2 warnings (a missing key, an empty required secret, a real token in the example file,
  an undocumented key and a duplicate key), exit code 1;
- **scan** on a commit of `src/config.js`: 2 possible secrets, so the commit is blocked;
- **init --keep-defaults**: 7 keys written, 3 safe defaults kept.

The secrets in the samples are fake. The website puts them together from pieces when the page runs, and
`explainer-data.js` breaks them up with invisible HTML comments, so neither GitHub nor envkeeper's own CI scan flags
this folder (`build-data.mjs` checks that before it writes the file).

The Liquid Glass badges in the video bend the text behind them for real: it is the same SVG lens filter the website
uses (`site/fx.js`), which Edge and Chrome render.
