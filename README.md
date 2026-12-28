# Great Circle

Turns a year of travel into a vertical film: a satellite globe, a glowing line for every trip, a running total in gold. Export is a 1080 × 1920 MP4 at 30 or 60 fps with no watermark. Everything about your trips stays in your browser.

```bash
npm install
npm run build
npm start          # http://127.0.0.1:4600
```

Needs Node 22 or newer. Export needs a browser that can encode H.264 (current Chrome, Edge or Safari). `npm run dev` runs the same server with hot reload.

The first time a place is viewed, its close-up imagery is built from the original Sentinel-2 files and saved in `.cache/`, which needs an internet connection and takes a few seconds. After that it is instant. The sample year's imagery comes ready made.

## Using it

1. Type your home city, then each destination in order. Towns, airport codes (`DEL`) and `lat, lon` pairs all work.
2. Set how you travelled. Distances and routes fill in by themselves. Drag to reorder; click a place to change it.
3. **Linger** holds the camera closer and longer on the places that mattered.
4. Adjust the grade, colours, length and camera under Style, then **Export video**.

**Save** writes your trips to a file and **Open** reads one back.

### Command line

```bash
npm run render -- --trips my-trips.json --out film.mp4 --fps 60 --jobs 2
```

Same page, same frames, encoded with x264 instead of the browser's encoder. Needs `ffmpeg` and Chrome (set `CHROME_PATH` if it isn't in the usual place). Add `--gpu` on a machine with a graphics card.

## Why this stack

| | Verdict | Reason |
|---|---|---|
| **MapLibre GL JS** | Map engine | True globe, 3D terrain, tile streaming and a public hook for custom WebGL. BSD licensed, no key, no terms on what you do with the pixels. |
| Mapbox GL JS | No | Comparable renderer, but proprietary: needs a token, bills per load, and its terms restrict caching and exporting imagery. |
| CesiumJS | No | The most exact globe, built for geospatial analysis. Heavier, its good imagery needs a Cesium ion account, and grading or typography would fight the engine. |
| Remotion | Idea kept, library not | "A frame is a pure function of time" is the right model and is how the renderer here works. The library itself needs a server or cloud for video, and a paid licence for larger companies. |
| **WebCodecs + Mediabunny** | Export | Encodes in the browser, frame by frame. A slow computer takes longer but never drops a frame. |

## How a frame is made

`Director.renderAt(t)` is the whole film. Preview, scrubbing, browser export and the command line all call it.

1. `timeline.ts` turns trips into a camera path, then runs a zero-lag Gaussian filter over it, so motion is continuous even through a chain of stops.
2. MapLibre draws the satellite globe and terrain for that instant.
3. `scene.ts`, a custom layer in the same WebGL context, grades the picture, adds atmosphere and lights the routes.
4. `overlay.ts` sets the type.

For export, frames where the camera moves fast are averaged over a 180-degree shutter, and `yuv.ts` converts each one to standard BT.709 video range so every player shows the same blacks.

Export also calls `settle(t)`, which waits until every tile that frame needs has arrived.

## Where the picture comes from

| Data | Source | Licence |
|---|---|---|
| Satellite imagery, 10 m, cloud-free | [ESA WorldCover 2021](https://esa-worldcover.org) Sentinel-2 composite. Contains modified Copernicus Sentinel data (2021) | CC BY 4.0 |
| Elevation and sea depth | [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (SRTM, GMTED, ETOPO1 and [others](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)) | Open, see link |
| Roads, railways, ferries | [Overture Maps](https://overturemaps.org), © OpenStreetMap contributors | ODbL |
| Coastline for sea routes | Natural Earth | Public domain |
| Places | [GeoNames](https://www.geonames.org) | CC BY 4.0 |
| Airports | [OurAirports](https://ourairports.com/data/) | Public domain |
| Type | Libre Caslon Display, Instrument Sans, B612 | OFL |

**When you post a film, keep the credit.** It is on the last frame by default. If you turn that off, the export screen has a line to copy into your caption.

What is measured and what is styled:

- Flight distance is the great-circle length between the two cities. The arc's height and slight sideways bow are for the eye and don't change the number. Flights repeated in the same direction fan out side by side.
- Road and rail distance is the length of the shortest route on major roads or main lines, usually 0 to 10% under what a route planner quotes, because it prefers distance over speed. A `≈` means no mapped route was found and a straight line was used.
- Permanent snow and ice is missing from the Sentinel composite, so it is filled with a snow tone lit by the real elevation. Mountains are raised 1.35 times.
- Open sea is tinted by real depth, because the composite only covers coasts.

## Hosting it

The site is static files plus one small function that builds a close-up map tile the first time anyone looks at that spot. The host's edge cache and the visitor's browser keep it after that. Trips never leave the visitor's browser; the host only sees which tiles are viewed. The world to zoom 6 and the sample year's close-ups are files in `public/tiles`, so they cost nothing to serve.

Deploy by importing this repository. At about 230 MB it is more than Vercel's command line accepts on the free plan.

**Vercel.** Add New Project, pick the repository, Deploy. `vercel.json` sets everything, including the Frankfurt region, which is next to the imagery.

**AWS Amplify.** Create the app in the Frankfurt region (`eu-central-1`), pick the repository, Deploy. `amplify.yml` sets everything.

**Your own server.** `HOST=0.0.0.0 npm start`. `PORT`, `TILE_CACHE` and `TILE_WORKERS` are read from the environment. Place it behind HTTPS (export needs it) and a rate limit.

What it costs to run: a new tile takes about 1 second of CPU, and a new year of trips can need several hundred. Repeat views come from the cache. Set a spending or usage alert before sharing the link widely.

| Command | Makes |
|---|---|
| `npm run build` | the local app |
| `npm run build:web` | the complete static site in `dist/`, with elevation loaded straight from the public bucket |
| `npm run build:amplify` | the same, laid out for Amplify in `.amplify-hosting/` |

## Rebuilding the bundled data

Only needed to refresh it. The base map and road graph are already in `public/`.

```bash
node tools/bake_base.mjs                                   # world base, zoom 0-6, about 20 min
pip install pyarrow shapely numba numpy rasterio pyshp
python tools/extract_network.py raw/                       # streams about 35 GB from Overture
python tools/build_graph.py raw/ public/graph
```
