/**
 * The animation used by the graphics test: a lion that pops in, a title that slides up, a pill that slides in, all fading out.
 * Written as a HyperFrames composition (a web page with timing data attributes and a GSAP timeline).
 * `background` is any CSS background: a gradient (normal video), pure green (for chroma key) or `transparent` (WebM with alpha).
 * No outside addresses: the animation library is the local copy installed by npm, so rendering needs no internet.
 */

export const SIZE = { width: 1080, height: 1920 }
export const SECONDS = 3

export function buildComposition({ background = 'transparent', title = 'Vibe Edit works!', pill = 'Made on my laptop' } = {}) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
  return `<!doctype html>
<html lang="en" data-resolution="portrait">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=${SIZE.width}, height=${SIZE.height}" />
    <script src="node_modules/gsap/dist/gsap.min.js"></script>
    <style>
      :root { --ground: ${background}; --ink: #ffffff; --accent: #ff8a3d; }
      * { margin: 0; padding: 0; box-sizing: border-box; }
      html, body { width: ${SIZE.width}px; height: ${SIZE.height}px; overflow: hidden; background: var(--ground); }
      #root { width: 100%; height: 100%; position: relative; font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif; }
      .clip { position: absolute; left: 0; right: 0; text-align: center; }
      #lion { top: 560px; font-size: 280px; line-height: 1; font-family: "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif; }
      #title { top: 900px; color: var(--ink); font-size: 110px; font-weight: 800; letter-spacing: -0.02em; text-shadow: 0 6px 24px rgba(0, 0, 0, 0.45); }
      #pill { top: 1100px; display: flex; justify-content: center; }
      #pill span { background: var(--accent); color: #1a0e04; font-size: 56px; font-weight: 700; padding: 22px 54px; border-radius: 999px; }
    </style>
  </head>
  <body>
    <div id="root" data-composition-id="main" data-start="0" data-duration="${SECONDS}" data-width="${SIZE.width}" data-height="${SIZE.height}">
      <div id="lion" class="clip" data-start="0" data-duration="${SECONDS}" data-track-index="0">\u{1F981}</div>
      <h1 id="title" class="clip" data-start="0" data-duration="${SECONDS}" data-track-index="1">${esc(title)}</h1>
      <div id="pill" class="clip" data-start="0" data-duration="${SECONDS}" data-track-index="2"><span>${esc(pill)}</span></div>
    </div>
    <script>
      const tl = gsap.timeline({ paused: true });
      tl.fromTo("#lion", { scale: 0, rotation: -25, opacity: 0 }, { scale: 1, rotation: 0, opacity: 1, duration: 0.7, ease: "back.out(2.2)" }, 0.15);
      tl.fromTo("#title", { y: 140, opacity: 0 }, { y: 0, opacity: 1, duration: 0.6, ease: "power3.out" }, 0.5);
      tl.fromTo("#pill span", { x: -700, opacity: 0 }, { x: 0, opacity: 1, duration: 0.6, ease: "power3.out" }, 1.0);
      tl.to("#lion", { y: -24, duration: 0.35, yoyo: true, repeat: 1, ease: "sine.inOut" }, 1.3);
      tl.to(["#lion", "#title", "#pill"], { opacity: 0, duration: 0.35 }, ${SECONDS - 0.4});
      window.__timelines = window.__timelines || {};
      window.__timelines["main"] = tl;
      tl.seek(0);
    </script>
  </body>
</html>
`
}

/** The three versions the test renders. `file` is the output name; `format` is mp4 (opaque) or webm (can be transparent). */
export const VARIANTS = [
  { key: 'dark', background: 'linear-gradient(160deg, #1f2a3d, #0b0e13)', format: 'mp4', file: 'graphics-test-dark.mp4', label: 'normal video, dark background' },
  { key: 'green', background: '#00ff00', format: 'mp4', file: 'graphics-test-green.mp4', label: 'graphic on pure green (for CapCut chroma key)' },
  { key: 'transparent', background: 'transparent', format: 'webm', file: 'graphics-test-transparent.webm', label: 'transparent background' },
]
