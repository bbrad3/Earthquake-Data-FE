const panel = document.querySelector('#settings')
const toggle = document.querySelector('#settings-toggle')
const replay = document.querySelector('#replay')
const overview = document.querySelector('#overview')
const mode = document.querySelector('#mode')
const speed = document.querySelector('#speed')
const plates = document.querySelector('#plates')
const terrain = document.querySelector('#terrain')
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
const storageKey = 'earthquake-globe-settings'
const playback = document.querySelector('#playback')
const progress = playback.querySelector('progress')
const inspection = document.querySelector('#inspection')
const section = document.querySelector('#section')
const source = document.querySelector('#source')
const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 })

export function formatNumber(value) {
    return Number.isFinite(value) ? number.format(value) : '—'
}

export function readSettings() {
    try {
        const saved = JSON.parse(localStorage.getItem(storageKey))
        if (saved) {
            if (['cinematic', 'markers', 'off'].includes(saved.mode)) mode.value = saved.mode
            if ([0.5, 1, 1.5, 2].includes(saved.speed)) speed.value = saved.speed
            if (typeof saved.plates === 'boolean') plates.checked = saved.plates
            if (typeof saved.terrain === 'boolean') terrain.checked = saved.terrain
        }
    } catch {
        // Private browsing can restrict storage. The form defaults still work.
    }
    return currentSettings()
}

function currentSettings() {
    return { mode: mode.value, speed: Number(speed.value), plates: plates.checked, terrain: terrain.checked }
}

let hasEvents = false
let hasDepth = false

function updateControls() {
    const disabled = reducedMotion.matches || mode.value === 'off'
    document.querySelector('#motion-note').hidden = !reducedMotion.matches
    speed.disabled = disabled
    replay.disabled = disabled || !hasEvents
}

export function feedReady(count) {
    hasEvents = count > 0
    updateControls()
}

export function connectTools(globe, clearSelection) {
    document.querySelector('.globe-tools').hidden = false
    function showSettings(open) {
        panel.hidden = !open
        toggle.setAttribute('aria-expanded', String(open))
        if (open) mode.focus()
        else toggle.focus()
    }
    toggle.addEventListener('click', () => showSettings(panel.hidden))
    document.querySelector('#close-settings').addEventListener('click', () => showSettings(false))
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !panel.hidden) showSettings(false)
    })
    document.addEventListener('pointerdown', event => {
        if (!panel.hidden && !panel.contains(event.target) && event.target !== toggle) {
            panel.hidden = true
            toggle.setAttribute('aria-expanded', 'false')
        }
    })
    function applySettings() {
        const settings = currentSettings()
        globe.setSettings(settings)
        updateControls()
        try {
            localStorage.setItem(storageKey, JSON.stringify(settings))
        } catch {
            // Changes still apply for this session.
        }
    }
    panel.addEventListener('change', applySettings)
    document.querySelector('#reset-settings').addEventListener('click', () => {
        panel.reset()
        applySettings()
    })
    reducedMotion.addEventListener('change', updateControls)
    replay.addEventListener('click', () => {
        clearSelection()
        globe.replay()
    })
    overview.addEventListener('click', () => {
        clearSelection()
        globe.overview()
        toggle.focus()
    })
    updateControls()
}

export function showProgress(count, total, event) {
    playback.hidden = !count
    if (!count) return
    progress.max = total
    progress.value = count
    const label = document.querySelector('#play-event')
    document.querySelector('#play-count').textContent =
        count.toLocaleString() + ' / ' + total.toLocaleString() + ' earthquakes'
    if (count <= 3) {
        const magnitude = Number.isFinite(event.magnitude) ? 'M ' + formatNumber(event.magnitude) + '  ·  ' : ''
        label.textContent = magnitude + event.place
    } else if (Number.isFinite(new Date(event.time).getTime())) {
        label.textContent = new Date(event.time).toISOString().slice(0, 16).replace('T', '  ') + ' UTC'
    } else {
        label.textContent = ''
    }
}

export function showSelection(event) {
    inspection.hidden = !event
    section.hidden = true
    if (!event) return
    const { latitude, longitude, place, depth } = event
    document.querySelector('#location').textContent = place
    document.querySelector('#coordinates').textContent =
        Math.abs(latitude).toFixed(3) + '° ' + (latitude < 0 ? 'S' : 'N') + '  ·  ' +
        Math.abs(longitude).toFixed(3) + '° ' + (longitude < 0 ? 'W' : 'E')
    hasDepth = Number.isFinite(depth)
    if (!hasDepth) return
    // Discrete scales keep similar events comparable and shallow sources legible.
    const range = Math.abs(depth)
    const limit = [10, 50, 100, 300, 700].find(km => km >= range) ?? Math.ceil(range / 100) * 100
    section.classList.toggle('above-surface', depth < 0)
    document.querySelector('#scale-limit').textContent = (depth < 0 ? -limit : limit) + ' km'
    source.style.top = (depth < 0 ? 1 - range / limit : range / limit) * 100 + '%'
    source.textContent = formatNumber(depth) + ' km'
    section.setAttribute('aria-label', 'Earthquake source depth ' + source.textContent)
}

export function updateView(closeUp, flying) {
    const hideProfile = flying || inspection.hidden || !hasDepth
    const hideOverview = inspection.hidden && !closeUp
    if (section.hidden !== hideProfile) section.hidden = hideProfile
    if (overview.hidden !== hideOverview) overview.hidden = hideOverview
}
