# Export: stills, contact sheets and video

`rasm` below stands for `node "<this skill folder>/scripts/rasm.mjs"` (SKILL.md shows how to make it a command in
bash and zsh). `<dir>` is the folder that holds `figure.js`.
Every command here was run on the project's retro-terminal example; the output lines are copied from those runs
(macOS, Chrome, ffmpeg 9.0). `rasm help <command>` prints every option.

Export a figure only after `rasm verify <dir>` passes. A still of a broken figure is a broken still.

Exit codes: 0 the file was written and is a true picture; 1 the figure's `update()` threw while a frame was drawn;
2 the tool could not run (bad arguments, no browser, no ffmpeg, a figure that does not load). In the second case
the error is printed with its line in `figure.js`. `rasm shot` still writes its one picture, so you can see where
the parts were left, and says that it is not a true picture; `rasm sheet` and `rasm video` stop at the first
frame that fails and write nothing.

## Stills

```bash
rasm shot <dir> -o out/terminal.png
# Wrote out/terminal.png (2400 x 1800 px)
```

| Option | Meaning | Default |
| --- | --- | --- |
| `--size WxH` | The layout size in CSS pixels | `1200x900`, or the figure's own `aspect` at about as many pixels |
| `--dpr n` | Device pixels per CSS pixel, 1 to 4. The image is size x dpr pixels | `2` |
| `--t seconds` | The moment to show | the rest pose (1.5 s after the intro lands) |
| `--part name` | A close look: only the named part and a little around it, enlarged (dpr 4 unless you give one) | the whole frame |
| `--azimuth deg`, `--elevation deg`, `--zoom n` | Another point of view for this picture only (-90 is the front, 0 the right side; 0 is eye level, 90 straight down). The figure's own camera is not changed | the figure's camera |
| `--style`, `--theme`, `--accent` | Override the figure's look. Write the colour without `#`: `--accent 2f6bff` | the figure's own; a figure with `theme: 'auto'` is drawn light here (there is no visitor whose setting to follow): ask for `--theme dark` to see the other |
| `--demo` | Run the scripted pointer, so `--t 3.2` can show a click in progress | off |
| `--stage 0` | Hide the floor grid and the footprint | shown |
| `--transparent` | No background plate; the PNG gets an alpha channel | off |

`--size` decides how the drawing is laid out; `--dpr` only adds pixels. So `--size 600x450 --dpr 4` and
`--size 1200x900 --dpr 2` are both 2400 x 1800 px, but the first has lines twice as heavy.

For a cut-out to place on your own background:

```bash
rasm shot <dir> -o out/terminal-clear.png --transparent --stage 0 --size 600x600 --dpr 3
# Wrote out/terminal-clear.png (1800 x 1800 px, transparent background)
```

The corners of that file have alpha 0 and the drawing is opaque. Faces keep their fill (that is what hides
the lines behind them), so on a dark style the object is a dark shape with light lines. Judge a transparent
PNG over a background: the soft glow around the hero is made of nearly transparent pixels, and some image
viewers show those as a hard coloured fringe that is not really there.

## Contact sheets

```bash
rasm sheet <dir> -o out/styles.png
# Wrote out/styles.png (18 frames: 9 styles x light and dark; 1824 x 2742 px)

rasm sheet <dir> -o out/four.png --styles ink,bits,dots,sketch --size 400x300 --accent 2f6bff
# Wrote out/four.png (8 frames: 4 styles x light and dark; 1630 x 618 px)
```

Each theme starts a new row. `--size` is the size of one cell (default `600x450`); cells are drawn at twice
that and reduced, so the sheet is smooth. `--themes dark` gives one theme, `--cols` sets cells per row, and
`--t` and `--demo` work as in `shot`. Use a sheet to choose a style, or to show a client the range.

## Video

The video is the figure's scripted loop: the intro, then the `demo` steps (a pointer that hovers and clicks
the hero), for `duration` seconds. A figure without a `demo` gives a video where nothing happens after the
intro, and `rasm verify` warns about that.

```bash
rasm video <dir> -o out/reel.mp4 --size 1080x1920
# Wrote out/reel.mp4: 1080 x 1920 px (layout 540 x 960 at 2x), 30 fps, 9.00 s, 270 frames, H.264, yuv420p, 1.5 MB, 22.5 s
```

Encoding needs ffmpeg on the PATH, or `RASM_FFMPEG=/path/to/ffmpeg`. `rasm doctor` says whether it was found
and which formats it can write.

### Sizes

`--size` is the size of the video in pixels. Default `1080x1080`.

| Use | `--size` |
| --- | --- |
| Reels, Shorts, TikTok, Stories (9:16) | `1080x1920` |
| Feed portrait (4:5) | `1080x1350` |
| Square (1:1) | `1080x1080` |
| Landscape, YouTube, slides (16:9) | `1920x1080` |
| 4K landscape | `3840x2160` |

The figure is fitted to the frame and centred. A wide object in a tall frame is fitted to the width, so it
sits in the middle with empty plate above and below; that space is where captions go. If the object should
be larger in a tall frame, change the figure (its camera or its proportions), not the export.

Before a video in another shape than the figure was made in, verify it in that shape:
`rasm verify <dir> --size 540x960` for a 1080 x 1920 video (the layout size of that video). Whatever moved
into the empty sides of a wide frame has no room in a tall one, and only that run will say so.

### Line weight: `--scale`

Lines, the pointer and the grid are sized in layout pixels, so the drawing is laid out smaller than the
video and each layout pixel covers several video pixels. `--scale` is that number (1 to 4).

- Default: chosen so the short side of the layout is near 540 px. That is `2` for a 1080 px video and `4`
  for 4K, which looks like the figure does on a phone-width page and reads well on a phone screen.
- `--scale 1` at 1080 px gives hairlines and a tiny pointer: fine on a large monitor, lost on a phone.
- The size must divide evenly: for `1080x1920` the scales 1, 1.5, 2, 3 and 4 work.

The output line names the layout it used: `(layout 540 x 960 at 2x)`.

### Formats

The extension of `-o` picks the format (or pass `--format`).

| Format | Codec | Use it for | Transparency |
| --- | --- | --- | --- |
| `mp4` | H.264, yuv420p, `+faststart` | Everything: social platforms, slides, players | no |
| `webm` | VP9 | Web pages; the smallest files | yes |
| `mov` | ProRes 4444 | Video editors (Resolve, Final Cut, Premiere); very large files | yes |
| `gif` | 256-colour palette built from the frames | Only where a video cannot go | no |

All four were encoded here with ffmpeg 9.0 (`libx264`, `libvpx-vp9`, `prores_ks`, `gif`) and checked with
ffprobe: size, frame count, frame rate and pixel format. They were not uploaded to any platform, and the
`mov` files were not opened in an editor. The 9-second loop of the example came out as:

| Command | Result |
| --- | --- |
| `-o a.mp4 --size 1080x1920` | 270 frames, 1.5 MB |
| `-o a.mp4 --size 1920x1080` | 270 frames, 1.6 MB |
| `-o a.mp4` (1080x1080) | 270 frames, 1.2 MB |
| `-o a.webm --size 720x720` | 270 frames, 0.7 MB |
| `-o a.gif` (540x540, 25 fps) | 225 frames, 2.0 MB |
| `-o a.mov --size 720x720 --duration 2` | 60 frames, 27 MB |

That example uses the `bits` style, whose film grain costs bytes. With a flat plate (`--style ink`, `spot`
or `duo`) the same 1080x1080 mp4 was about 0.55 MB instead of 1.2 MB.

Details worth knowing:

- **mp4** sides must be even. An odd size is cropped by one pixel, and the output says so.
- **Colour**: frames are converted with the BT.709 matrix, limited range, and tagged BT.709. A frame decoded
  from the mp4 matched the source PNG to within a level or two per channel.
- **Quality**: `--crf` (default 18 for mp4, 28 for webm). Lower is better and larger.
- **gif**: default size `540x540` at 25 fps (a whole number of GIF time units per frame). Large GIFs are
  refused with advice, because the encoder would need gigabytes of memory. Prefer mp4 or webm.

### Length: `--duration`, `--loops`, `--hold`, `--fps`

```bash
rasm video <dir> -o out/loop.mp4 --size 540x540 --fps 20 --duration 3 --loops 3 --hold 1.5
# Wrote out/loop.mp4: 540 x 540 px (layout 540 x 540 at 1x), 20 fps, 10.50 s, 210 frames (3 loops of 60) (last frame held 30 frames), H.264, yuv420p, 691 kB, 3.3 s
```

- `--duration` seconds per loop. Default: the figure's `duration`.
- `--loops n` repeats the loop. Each loop starts from the empty stage again, as the live figure does.
- `--hold s` stays on the last frame at the end, so the final state can be read before a player loops.
- `--fps` default 30 (25 for gif).
- `--no-demo` leaves the pointer out: the intro and the rest pose only.

### Transparent video

```bash
rasm video <dir> -o out/clear.webm --size 720x720 --transparent --stage 0   # VP9 with alpha, for web pages
rasm video <dir> -o out/clear.mov  --size 720x720 --transparent --stage 0   # ProRes 4444 with alpha, for editors
```

Both were decoded again with ffmpeg and checked: the corners have alpha 0 and the drawing is opaque. To see
the alpha of a webm with ffmpeg you must ask for the libvpx decoder (`ffmpeg -c:v libvpx-vp9 -i clear.webm
...`); its built-in VP9 decoder ignores alpha. Neither file was played in a browser or an editor here.
Chrome and Firefox are known to play VP9 with alpha; Safari has historically needed HEVC with alpha instead,
which this tool does not write, so test in Safari before relying on a transparent webm. mp4 and gif cannot
hold soft transparency, and the command says so instead of writing an opaque file.

### PNG sequence, with or without ffmpeg

```bash
rasm video <dir> --frames out/frames --size 1080x1920
# Wrote 270 PNG frames to out/frames (frame-00000.png to frame-00269.png, 1080 x 1920 px (layout 540 x 960 at 2x), 30 fps)
```

Leave out `-o` and no ffmpeg is needed. Add `--transparent` for frames with alpha. Give both `-o` and
`--frames` to get the video and its frames. The folder holds one loop; `--loops` and `--hold` shape the
encoded file only. Import the sequence into an editor at the same frame rate, or encode it yourself:

```bash
ffmpeg -framerate 30 -i out/frames/frame-%05d.png -c:v libx264 -crf 18 -pix_fmt yuv420p out/reel.mp4
```

### The same command gives the same frames

Frames are not recorded from a running animation. The clock is frozen, each frame time `i / fps` is drawn
with `seek`, and a screenshot is taken. Rendering the 1080 x 1920 example twice gave 270 PNG files that were
byte-for-byte identical between the runs, and two identical mp4 files. A frame from the sequence is also
pixel-identical to `rasm shot --t <same time>` with the same layout.

Capture is the slow part: about 12 frames a second at 1080 x 1920 on the Mac used here (a 9-second video in
23 seconds), slower for bigger frames. A progress line with the time left is printed while it runs.

## On a page

A figure on a web page is not an export: it is the figure itself, live. `rasm new` writes a working
`index.html`; copy its three lines. The custom element form is:

```html
<script type="module" src="./rasm/rasm.js"></script>
<rasm-figure src="./figure.js" look="bits" theme="dark" accent="#2f6bff" demo
             style="width: 100%; aspect-ratio: 4 / 3"></rasm-figure>
```

The page needs the engine folder next to it (the `rasm/` copy that `rasm new` makes, or one shared folder
made with `rasm new <dir> --engine ../rasm`) and must be served over http. The element fires `rasm:hover`,
`rasm:click` and `rasm:leave` events with the hero's id in `event.detail.id`. The options a page can pass
and the URL parameters (`?style=`, `?theme=`, `?accent=`, `?t=`, `?demo=1`, `?stage=0`, `?transparent=1`)
are listed in the comment at the top of [`../engine/rasm.js`](../engine/rasm.js).

When a live figure is not possible (email, a README, a slide), use a still or a short mp4 or gif instead.
