import { createGlobe } from './threejs/interactiveModel.js'
import { connectTools, feedReady, formatNumber, readSettings, showProgress, showSelection, updateView } from './globeTools.js'

const feedRoot = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/'
const feedButtons = document.querySelectorAll('[data-period]')
const status = document.querySelector('#feed-status')
const table = document.querySelector('#results-table')
const rows = table.querySelector('tbody')
const tableScroll = document.querySelector('.table-scroll')
const details = document.querySelector('#quake-details')
const dateTime = new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium', timeStyle: 'medium', hourCycle: 'h23', timeZone: 'UTC',
})

let pendingRequest
let displayedPeriod
const playedPeriods = new Set()
let selectedControl
let tabbableControl
let earthquakeByRow
let globe
try {
    globe = createGlobe(document.querySelector('#globe'), readSettings(), showProgress, updateView)
    connectTools(globe, clearSelection, replayTable)
    tableScroll.removeAttribute('tabindex')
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

function clearSelection() {
    details.hidden = true
    selectedControl?.setAttribute('aria-pressed', 'false')
    selectedControl = undefined
    showSelection()
}

function replayTable() {
    clearSelection()
    const ordered = Array.from(rows.querySelectorAll('tr:not([hidden])'), row => earthquakeByRow.get(row))
    globe.setEarthquakes(ordered, true)
}

function renderRows(earthquakes) {
    clearSelection()
    tabbableControl = undefined
    earthquakeByRow = new WeakMap()
    const nameCounts = new Map()
    const fragment = document.createDocumentFragment()
    for (const earthquake of earthquakes) {
        const { place, magnitude, depth, latitude, longitude, time } = earthquake
        const row = document.createElement('tr')
        const coordinates = `${formatNumber(latitude)}, ${formatNumber(longitude)}`
        const location = document.createElement('td')
        row.append(location)
        if (globe) {
            const date = new Date(time)
            const timeLabel = Number.isFinite(date.getTime()) ? `${dateTime.format(date)} UTC` : 'time unavailable'
            const magnitudeLabel = Number.isFinite(magnitude) ? `magnitude ${formatNumber(magnitude)}` : 'magnitude unavailable'
            const depthLabel = Number.isFinite(depth) ? `depth ${formatNumber(depth)} km` : 'depth unavailable'
            const name = `${place}, ${coordinates}, ${magnitudeLabel}, ${timeLabel}, ${depthLabel}`
            const occurrence = (nameCounts.get(name) ?? 0) + 1
            nameCounts.set(name, occurrence)
            const control = document.createElement('button')
            control.type = 'button'
            control.className = 'earthquake-control'
            control.textContent = place
            control.setAttribute('aria-label', occurrence === 1 ? name : `${name}, event ${occurrence}`)
            control.setAttribute('aria-pressed', 'false')
            control.tabIndex = tabbableControl ? -1 : 0
            tabbableControl ??= control
            location.append(control)
            earthquakeByRow.set(row, earthquake)
        } else {
            location.textContent = place
        }
        for (const value of [formatNumber(magnitude), formatNumber(depth), coordinates]) {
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

if (globe) {
    let pointerStart
    let pointerMoved = false
    rows.addEventListener('pointerdown', ({ clientX, clientY }) => {
        pointerStart = { clientX, clientY }
        pointerMoved = false
    })
    rows.addEventListener('pointerup', ({ clientX, clientY }) => {
        pointerMoved = pointerStart &&
            (clientX !== pointerStart.clientX || clientY !== pointerStart.clientY)
        pointerStart = undefined
    })

    rows.addEventListener('focusin', ({ target }) => {
        if (tabbableControl === target) return
        tabbableControl.tabIndex = -1
        target.tabIndex = 0
        tabbableControl = target
    })

    rows.addEventListener('click', ({ target, detail }) => {
        const row = target.closest('tr')
        const dragged = detail > 0 && pointerMoved
        pointerMoved = false
        if (!row) return
        if (dragged) {
            const selection = document.getSelection()
            if (selection && !selection.isCollapsed && selection.containsNode(row, true)) return
        }
        const control = row.querySelector('.earthquake-control')
        control.focus({ preventScroll: true })
        selectedControl?.setAttribute('aria-pressed', 'false')
        selectedControl = control === selectedControl ? undefined : control
        selectedControl?.setAttribute('aria-pressed', 'true')
        const event = selectedControl && earthquakeByRow.get(row)
        showSelection(event)
        globe.selectEarthquake(event)
        details.hidden = !event
        if (event) {
            const date = new Date(event.time)
            const timestamp = Number.isFinite(date.getTime()) ? dateTime.format(date) + ' UTC' : 'Time unavailable'
            const depth = Number.isFinite(event.depth) ? 'Depth ' + formatNumber(event.depth) + ' km' : 'Depth unavailable'
            details.textContent = [timestamp, 'M ' + formatNumber(event.magnitude), depth].join(' · ')
        }
    })

    rows.addEventListener('keydown', event => {
        const row = event.target.closest('tr')
        let nextRow
        switch (event.key) {
            case 'ArrowDown': nextRow = row.nextElementSibling; break
            case 'ArrowUp': nextRow = row.previousElementSibling; break
            case 'Home': nextRow = rows.firstElementChild; break
            case 'End': nextRow = rows.lastElementChild; break
            default: return
        }
        event.preventDefault()
        if (!nextRow) return
        nextRow.querySelector('button').focus()
        const overlap = table.tHead.getBoundingClientRect().bottom - nextRow.getBoundingClientRect().top
        if (overlap > 0) tableScroll.scrollTop -= overlap
    })
}

async function showEarthquakes(period) {
    pendingRequest?.abort()
    globe?.finishPlayback()
    const request = new AbortController()
    pendingRequest = request
    status.textContent = `Fetching earthquakes for the past ${period}…`
    try {
        const response = await fetch(`${feedRoot}all_${period}.geojson`, { signal: request.signal })
        if (!response.ok) throw new Error(`USGS returned HTTP ${response.status}`)
        const earthquakes = readEarthquakes(await response.json())
        if (request.signal.aborted) return

        renderRows(earthquakes)
        if (globe) {
            globe.setEarthquakes(earthquakes, !playedPeriods.has(period))
            feedReady(earthquakes.length)
            if (earthquakes.length) playedPeriods.add(period)
        }
        displayedPeriod = period
        for (const button of feedButtons) {
            button.setAttribute('aria-pressed', String(button.dataset.period === period))
        }
        status.textContent = earthquakes.length === 0
            ? `No earthquakes were reported in the past ${period}.`
            : `${formatNumber(earthquakes.length)} ${earthquakes.length === 1 ? 'earthquake' : 'earthquakes'} in the past ${period}.`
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
