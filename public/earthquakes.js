import { createGlobe } from './threejs/interactiveModel.js'

const feedRoot = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/'
const feedButtons = document.querySelectorAll('[data-period]')
const status = document.querySelector('#feed-status')
const table = document.querySelector('#results-table')
const rows = table.querySelector('tbody')
const tableScroll = document.querySelector('.table-scroll')
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })

let pendingRequest
let displayedPeriod
let globe
try {
    globe = createGlobe(document.querySelector('#globe'))
} catch {
    document.querySelector('#globe').hidden = true
    document.querySelector('#globe-status').textContent =
        'The globe needs WebGL. Earthquake results are available in the table.'
}

function readEarthquakes(feed) {
    if (!Array.isArray(feed.features)) throw new Error('Expected a USGS feature collection')

    return feed.features.flatMap(({ geometry, properties }) => {
        if (geometry?.type !== 'Point' || !properties) return []

        // USGS GeoJSON places longitude before latitude.
        const [longitude, latitude, depth] = geometry.coordinates ?? []
        if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 ||
            !Number.isFinite(longitude) || Math.abs(longitude) > 180) return []

        return [{
            latitude, longitude, depth,
            place: properties.place || 'Unknown location',
            magnitude: properties.mag,
            time: Number.isFinite(properties.time) ? properties.time : Infinity,
        }]
    })
}

function formatNumber(value) {
    return Number.isFinite(value) ? number.format(value) : '—'
}

function renderRows(earthquakes) {
    const fragment = document.createDocumentFragment()
    for (const { place, magnitude, depth, latitude, longitude } of earthquakes) {
        const row = document.createElement('tr')
        for (const value of [place, formatNumber(magnitude), formatNumber(depth),
            `${formatNumber(latitude)}, ${formatNumber(longitude)}`]) {
            const cell = document.createElement('td')
            cell.textContent = value
            row.append(cell)
        }
        fragment.append(row)
    }
    rows.replaceChildren(fragment)
    table.hidden = earthquakes.length === 0
    tableScroll.scrollTop = 0
}

async function showEarthquakes(period) {
    pendingRequest?.abort()
    const request = new AbortController()
    pendingRequest = request
    status.textContent = `Fetching earthquakes for the past ${period}…`
    try {
        const response = await fetch(`${feedRoot}all_${period}.geojson`, { signal: request.signal })
        if (!response.ok) throw new Error(`USGS returned HTTP ${response.status}`)
        const earthquakes = readEarthquakes(await response.json())
        if (request.signal.aborted) return

        globe?.setEarthquakes(earthquakes)
        renderRows(earthquakes)
        displayedPeriod = period
        for (const button of feedButtons) {
            button.setAttribute('aria-pressed', String(button.dataset.period === period))
        }
        status.textContent = earthquakes.length === 0
            ? `No earthquakes were reported in the past ${period}.`
            : `${number.format(earthquakes.length)} ${earthquakes.length === 1 ? 'earthquake' : 'earthquakes'} in the past ${period}.`
    } catch {
        if (request.signal.aborted) return
        status.textContent = displayedPeriod
            ? `Could not fetch the past ${period}. Still showing the past ${displayedPeriod} results.`
            : 'Could not fetch earthquakes from USGS. Try again.'
    } finally {
        if (pendingRequest === request) pendingRequest = undefined
    }
}

for (const button of feedButtons) {
    button.addEventListener('click', () => showEarthquakes(button.dataset.period))
}
