# Earthquake-Data-FE

## Live demo

[Open Earthquake Visualizer](https://earthquake-visualizer-sand-two.vercel.app/)

Select **Past Day** or **Past Week** to plot earthquakes reported by the USGS
in the last 24 hours or seven days. The table shows location, magnitude,
coordinates, and depth. Drag the globe to explore the markers. The browser
fetches the live GeoJSON feed directly, so the demo runs without an account
or backend.

Serve the `public` directory with any static HTTP server. For example, run
`python -m http.server 8000 --directory public` from the repository root.
Open `http://localhost:8000` and select a time range. The globe requires
WebGL. The table also works in browsers without WebGL.

With WebGL, the first successful nonempty load of each range in a page session
plays the events from the top of the table down. Replay uses the current
visible rows in table order. Cinematic playback starts from the current view,
frames the first three quakes, and eases to rest after the final arrival.
Drag or zoom to finish playback. Settings saves the playback mode, speed,
plate boundaries and terrain detail on this device when storage is available.

Select a row to stop playback and fly to the epicenter. The side profile shows
the reported source depth on a labeled scale. Use Overview to pull back, or
select the same row to clear the highlight. With a keyboard, Tab into the
table, move with Up and Down or Home and End, and select or clear with Enter or
Space. Tab leaves the table. Reduced motion skips playback and centers selections immediately.

Run the tests with Node 24. They use a fixed feed in Chromium.

    npm ci
    npx playwright install chromium
    npm test

## Atlas

The globe uses [GMT Earth Relief](https://www.generic-mapping-tools.org/remote-datasets/earth-relief.html)
(SRTM15+ v2.7, Tozer et al., 2019, six arc minutes, pixel registration).
The local relief texture packs elevation, directional hillshade and a sea-level
mask. The shoreline mask uses [Natural Earth 1:10m land](https://www.naturalearthdata.com/downloads/10m-physical-vectors/10m-land/)
from the [full-latitude land polygons](https://github.com/nvkelso/natural-earth-vector/blob/master/geojson/ne_10m_land.geojson).
Contours and exaggerated relief illustrate terrain.

The muted red glow traces Peter Bird's [PB2002 plate boundaries](https://doi.org/10.1029/2001GC000252),
converted by Hugo Ahlenius, Nordpil, and contributors. The local coordinate
arrays were extracted from the [tectonicplates GeoJSON](https://github.com/fraxen/tectonicplates/blob/master/GeoJSON/PB2002_boundaries.json)
under the [Open Data Commons Attribution License](https://opendatacommons.org/licenses/by/1.0/).
Playback compresses time. The short pulses mark event arrivals and carry no shaking-distance scale.

## Original project

I started this project to practice full-stack development, user authentication,
third-party APIs, and Three.js. The original interface was designed around an
animated globe, a search page with time and location filters, and a profile
with saved places. The [backend README](https://github.com/bbrad3/Earthquake-Data-BE#readme)
covers the Express API, PostgreSQL models, and original backend goals.

### Original wireframes

- [Home](public/assets/Home-Page.png) shows a rotating globe with example earthquakes.
- [Search](public/assets/Search-Page.png) shows search results in a table and on the globe.
- [Profile](public/assets/Profile-Page.png) shows saved locations in a table and on the globe.

### Three.js references

- https://jsfiddle.net/neeh/4n9ymu2c/63/
- https://blog.mastermaps.com/2013/09/creating-webgl-earth-with-threejs.html
- https://timcchang.com/threejs-globe#drawing-a-mercator-projection-using-dots
- https://github.com/mrdoob/three.js/blob/master/examples/webgl_buffergeometry_points.html
