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

With WebGL, select an earthquake row to center and highlight it at the current
zoom. Select the same row to clear the highlight. With a keyboard, Tab into the
table, move with Up and Down or Home and End, and select or clear with Enter or
Space. Tab leaves the table. Reduced motion centers the globe immediately.

Run the tests with Node 24. They use a fixed feed in Chromium.

    npm ci
    npx playwright install chromium
    npm test

## Atlas

The globe uses [GMT Earth Relief](https://www.generic-mapping-tools.org/remote-datasets/earth-relief.html)
(SRTM15+ v2.7, Tozer et al., 2019, six arc minutes, pixel registration).
The local relief texture packs elevation, directional hillshade and a sea-level
mask. Contours and exaggerated relief illustrate the terrain. Selecting a row
plays illustrative waves whose timing and extent are independent of the event's
physical propagation. Reduced motion skips the effect.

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
