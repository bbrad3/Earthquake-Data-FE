const { test, expect } = require('@playwright/test')

function quake(place, latitude, longitude, time) {
    return {
        type: 'Feature',
        properties: { place, mag: 2.4, time },
        geometry: { type: 'Point', coordinates: [longitude, latitude, 12] },
    }
}

// Keep newest first to catch a second, independent timestamp sort on the globe.
const sample = [
    quake('Kodiak, Alaska', 57.79, -152.4, 100),
    quake('North of Fiji', 14, 179.8, 90),
    quake('South of Fiji', -19, 179.9, 80),
    quake('Tonga', -21, -179.9, 70),
    quake('South Sandwich Islands', -57, -27, 60),
    quake('Svalbard', 82, 20, 50),
]
const cluster = Array.from({ length: 30 }, (_, index) => quake(
    `Kodiak cluster ${index + 1}`,
    57.79 + (index % 5 - 2) * 0.25,
    -152.4 + (Math.floor(index / 5) - 3) * 0.4,
    49 - index,
))
const week = [...sample, ...cluster]
const day = sample.slice(0, 2)

async function openApp(page, { failWeek = false, weekFeatures = week } = {}) {
    const feed = 'https://earthquake.usgs.gov'
    await page.route(`${feed}/**`, route => route.abort())
    await page.route(`${feed}/earthquakes/feed/v1.0/summary/all_*.geojson`, route => {
        const isWeek = route.request().url().endsWith('all_week.geojson')
        return route.fulfill({
            status: isWeek && failWeek ? 503 : 200,
            json: { type: 'FeatureCollection', features: isWeek ? weekFeatures : day },
        })
    })

    // Observe the objects drawn by the real renderer without adding app test hooks.
    await page.route(/\/three\.module\.js$/, route => route.fulfill({
        contentType: 'text/javascript',
        body: `
            import { WebGLRenderer as Renderer } from './three.module.js?original'
            export * from './three.module.js?original'
            export class WebGLRenderer extends Renderer {
                constructor(options) {
                    super(options)
                    const render = this.render.bind(this)
                    this.render = (scene, camera) => {
                        window.renderedGlobe = {
                            camera,
                            atlas: scene.children.find(object => object.isMesh).material.uniforms,
                            plates: scene.getObjectByName('plate-boundaries'),
                            pulses: scene.children.find(object => object.isPoints && object.renderOrder === -1),
                            markers: scene.children.find(object => object.isPoints),
                            position: camera.position.clone(),
                            width: this.domElement.width,
                            height: this.domElement.height,
                            textured: Boolean(scene.children.find(object => object.isMesh).material.uniforms.relief.value.image),
                        }
                        render(scene, camera)
                        window.onFrame?.(this.getContext())
                        window.onFrame = undefined
                    }
                }
            }
        `,
    }))
    await page.goto('/')
}

function selectControl(page, feature) {
    return page.getByRole('button', { name: new RegExp(`^${feature.properties.place},`) })
}

function coordinates(feature) {
    return feature.geometry.coordinates.slice(0, 2)
}

async function angleFrom(page, feature) {
    return page.evaluate(async ([longitude, latitude]) => {
        const { Vector3 } = await import('/threejs/three.module.js?original')
        const lon = longitude * Math.PI / 180
        const lat = latitude * Math.PI / 180
        const direction = new Vector3(Math.cos(lat) * Math.cos(lon), Math.sin(lat),
            -Math.cos(lat) * Math.sin(lon))
        return window.renderedGlobe.camera.getWorldDirection(new Vector3()).negate()
            .angleTo(direction) * 180 / Math.PI
    }, coordinates(feature))
}

// Measure marker colors in one rendered frame, with the camera and reveal state that drew it.
async function drawnMarkers(page, feature = sample[0]) {
    return page.evaluate(async ([longitude, latitude]) => {
        const { Vector3 } = await import('/threejs/three.module.js?original')
        return new Promise(resolve => {
            window.onFrame = gl => {
                const { drawingBufferWidth: width, drawingBufferHeight: height } = gl
                const data = new Uint8Array(width * height * 4)
                gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, data)
                const measure = (red, green, blue) => {
                    let count = 0
                    let [left, right, top, bottom] = [width, -1, height, -1]
                    for (let index = 0; index < width * height; index++) {
                        const offset = index * 4
                        if (data[offset] !== red || data[offset + 1] !== green || data[offset + 2] !== blue) continue
                        const x = index % width
                        const y = height - 1 - Math.floor(index / width)
                        count++
                        left = Math.min(left, x)
                        right = Math.max(right, x)
                        top = Math.min(top, y)
                        bottom = Math.max(bottom, y)
                    }
                    return count ? { count, left, top, width: right - left + 1, height: bottom - top + 1 } : { count }
                }
                const { camera, markers } = window.renderedGlobe
                const lon = longitude * Math.PI / 180
                const lat = latitude * Math.PI / 180
                const point = new Vector3(Math.cos(lat) * Math.cos(lon), Math.sin(lat),
                    -Math.cos(lat) * Math.sin(lon)).project(camera)
                resolve({
                    pink: measure(0xff, 0x4f, 0xa3),
                    orange: measure(0xff, 0xad, 0x42),
                    expected: { x: (point.x + 1) / 2 * width, y: (1 - point.y) / 2 * height },
                    revealed: markers.geometry.drawRange.count,
                })
            }
        })
    }, coordinates(feature))
}

function expectPinkAtQuake({ pink, expected }) {
    expect(pink.count).toBeGreaterThan(0)
    // Check that the circular core is intact when markers overlap.
    expect(pink.count).toBeGreaterThanOrEqual(0.55 * pink.width * pink.height)
    expect(Math.abs(pink.left + pink.width / 2 - expected.x)).toBeLessThanOrEqual(1)
    expect(Math.abs(pink.top + pink.height / 2 - expected.y)).toBeLessThanOrEqual(1)
}

async function expectSelection(page, feature) {
    const selectedRow = page.locator('tbody tr').filter({ has: page.locator('[aria-pressed="true"]') })
    await expect(selectedRow).toHaveCount(feature ? 1 : 0)
    if (feature) {
        await expect(selectedRow).toContainText(feature.properties.place)
        await expect(selectedRow).toHaveCSS('background-color', 'rgb(255, 214, 232)')
        for (const cell of await selectedRow.locator('td, button').all()) {
            await expect(cell).toHaveCSS('color', 'rgb(50, 20, 38)')
        }
        expectPinkAtQuake(await drawnMarkers(page, feature))
    } else {
        expect((await drawnMarkers(page)).pink.count).toBe(0)
    }
    expect(await page.locator('tbody tr').evaluateAll(rows =>
        rows.filter(row => getComputedStyle(row).backgroundColor === 'rgb(255, 214, 232)').length,
    )).toBe(feature ? 1 : 0)
}

const cameraPosition = page => page.evaluate(() => window.renderedGlobe.camera.position.toArray())
const distance = page => page.evaluate(() => window.renderedGlobe.camera.position.length())
const drawCount = page => page.evaluate(() => window.renderedGlobe.markers.geometry.drawRange.count)

async function load(page, period, count) {
    await page.getByRole('button', { name: `Past ${period}` }).click()
    await expect(page.locator('tbody tr')).toHaveCount(count)
}

test('flies close in all quadrants and across the date line, preserving tighter zoom', async ({ page }) => {
    await openApp(page)
    await load(page, 'Week', week.length)
    for (const feature of sample) {
        const control = selectControl(page, feature)
        await control.evaluate(button => {
            window.turnStart = performance.now()
            button.click()
        })
        await expect(page.locator('#section')).toBeVisible({ timeout: 2600 })
        expect(await angleFrom(page, feature)).toBeLessThan(0.01)
        expect(await page.evaluate(() => performance.now() - window.turnStart)).toBeLessThanOrEqual(2600)
        expect(await distance(page)).toBeCloseTo(1.16, 6)
    }
    await page.locator('#globe canvas').hover()
    await page.mouse.wheel(0, -380)
    await expect.poll(() => distance(page)).toBeLessThan(1.16)
    const zoomed = await distance(page)
    await selectControl(page, sample[1]).evaluate(button => button.click())
    await expect(page.locator('#section')).toBeVisible()
    expect(await angleFrom(page, sample[1])).toBeLessThan(0.01)
    expect(await distance(page)).toBeCloseTo(zoomed, 8)
})

test('a flight between distant close-ups shows the whole globe without rushing the zoom', async ({ page }) => {
    await openApp(page)
    const flight = await page.evaluate(async () => {
        const { Vector3 } = await import('/threejs/three.module.js?original')
        const { flightPath } = await import('/threejs/playback.js')
        const to = new Vector3(-0.5, 0, Math.sqrt(0.75))
        const { duration, move } = flightPath(new Vector3(1.16, 0, 0), to)
        const camera = { position: new Vector3() }
        const steps = 400
        const distances = Array.from({ length: steps + 1 }, (_, i) => {
            move(camera, i / steps)
            return camera.position.length()
        })
        // Relative altitude change per second is what the viewer perceives as zoom speed.
        const zoomRates = distances.slice(1).map((distance, i) =>
            Math.abs(Math.log((distance - 1) / (distances[i] - 1))) * steps / duration)
        return { duration, distances, fastest: Math.max(...zoomRates), miss: camera.position.angleTo(to) }
    })
    expect(flight.duration).toBeLessThanOrEqual(2)
    expect(Math.max(...flight.distances)).toBeGreaterThan(3)
    expect(flight.fastest).toBeLessThan(4.5)
    expect(flight.distances[0]).toBeCloseTo(1.16, 6)
    expect(flight.distances.at(-1)).toBeCloseTo(1.16, 6)
    expect(flight.miss).toBeLessThan(0.0001)
})

test('a second row replaces an in-flight selection and toggling it off leaves the camera still', async ({ page }) => {
    await openApp(page)
    await load(page, 'Week', week.length)
    const destination = sample[1]
    const second = selectControl(page, destination)
    await selectControl(page, sample[0]).click()
    await expect.poll(() => distance(page)).toBeLessThan(2.8)
    expect(await distance(page)).toBeGreaterThan(1.16)
    await second.evaluate(button => button.click())
    await expect(page.locator('tbody [aria-pressed="true"]')).toHaveCount(1)
    await expect(second).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => angleFrom(page, destination)).toBeLessThan(0.01)
    await expectSelection(page, destination)
    const centered = await cameraPosition(page)
    await second.click()
    await expect(second).toHaveAttribute('aria-pressed', 'false')
    await expectSelection(page)
    const afterClear = await cameraPosition(page)
    afterClear.forEach((coordinate, index) => expect(coordinate).toBeCloseTo(centered[index], 8))
})

test('a successful load clears selection and a failed load preserves the old table and highlight', async ({ page }) => {
    await openApp(page)
    await load(page, 'Week', week.length)
    await selectControl(page, sample[0]).click()
    await load(page, 'Day', day.length)
    await expectSelection(page)
    await selectControl(page, sample[0]).click()
    await load(page, 'Week', week.length)
    await expectSelection(page)

    await openApp(page, { failWeek: true })
    await load(page, 'Day', day.length)
    const control = selectControl(page, sample[0])
    await control.click()
    await page.getByRole('button', { name: 'Past Week' }).click()
    await expect(page.getByRole('status')).toContainText('Still showing the past day results.')
    await expect(page.locator('tbody tr')).toHaveCount(day.length)
    await expect(control).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => angleFrom(page, sample[0])).toBeLessThan(0.01)
    await expectSelection(page, sample[0])
})

test('selection ends playback and reveals the entire feed in table order', async ({ page }) => {
    await openApp(page)
    await load(page, 'Week', week.length)
    const feature = sample[0]
    await selectControl(page, feature).evaluate(button => button.click())
    await expect(page.locator('#playback')).toBeHidden()
    expect(await drawCount(page)).toBe(week.length)
    await expect(page.locator('#section')).toBeVisible()
    expectPinkAtQuake(await drawnMarkers(page, feature))
    const firstMarker = await page.evaluate(() =>
        Array.from(window.renderedGlobe.markers.geometry.attributes.position.array.slice(0, 3)),
    )
    const [lon, lat] = coordinates(week[0]).map(value => value * Math.PI / 180)
    expect(firstMarker[0]).toBeCloseTo(Math.cos(lat) * Math.cos(lon), 5)
    expect(firstMarker[1]).toBeCloseTo(Math.sin(lat), 5)
    expect(firstMarker[2]).toBeCloseTo(-Math.cos(lat) * Math.sin(lon), 5)
})

test('the selected marker replaces the amber one at the same shape and size', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openApp(page, { weekFeatures: [sample[0]] })
    await load(page, 'Week', 1)
    const control = selectControl(page, sample[0])
    await control.click()
    const selected = await drawnMarkers(page)
    expectPinkAtQuake(selected)
    expect(selected.orange.count).toBe(0)
    await expect(page.locator('#globe > *')).toHaveCount(1)
    await control.click()
    const cleared = await drawnMarkers(page)
    expect(cleared.pink.count).toBe(0)
    expect(cleared.orange).toEqual(selected.pink)
})

test('the selected marker stays above overlapping markers that are closer to the camera', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openApp(page)
    await load(page, 'Week', week.length)
    await selectControl(page, sample[0]).click()
    const centered = await drawnMarkers(page)
    expectPinkAtQuake(centered)
    const canvas = await page.locator('#globe canvas').boundingBox()
    const x = canvas.x + canvas.width / 2
    const y = canvas.y + canvas.height / 2
    // Turn both ways so that neighbors on each side of the selection come closer than it.
    for (const offset of [60, -120]) {
        const before = await cameraPosition(page)
        await page.mouse.move(x, y)
        await page.mouse.down()
        await page.mouse.move(x + offset, y + offset / 2, { steps: 4 })
        await page.mouse.up()
        // Opposite sides of the epicenter can have the same angle to it.
        await expect.poll(async () => {
            const after = await cameraPosition(page)
            return Math.hypot(...after.map((value, i) => value - before[i]))
        }).toBeGreaterThan(0.01)
        await expect(page.locator('#section')).toBeVisible()
        const turned = await drawnMarkers(page)
        expectPinkAtQuake(turned)
        expect(Math.abs(turned.pink.width - centered.pink.width)).toBeLessThanOrEqual(1)
    }
})

test('reduced motion centers the globe in the click handler', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openApp(page)
    await load(page, 'Week', week.length)
    const feature = sample[3]
    const previousDistance = await distance(page)
    const immediateAngle = await selectControl(page, feature).evaluate(async (button, [longitude, latitude]) => {
        const { Vector3 } = await import('/threejs/three.module.js?original')
        const lon = longitude * Math.PI / 180
        const lat = latitude * Math.PI / 180
        button.click()
        return window.renderedGlobe.camera.position.angleTo(new Vector3(
            Math.cos(lat) * Math.cos(lon), Math.sin(lat), -Math.cos(lat) * Math.sin(lon),
        )) * 180 / Math.PI
    }, coordinates(feature))
    expect(immediateAngle).toBeLessThan(0.01)
    expect(await distance(page)).toBeLessThan(previousDistance)
    expect(await drawCount(page)).toBe(week.length)
    await expectSelection(page, feature)
})

test('dragging interrupts a turn, follows the pointer and hides a quake on the far side', async ({ page }) => {
    await openApp(page)
    await load(page, 'Week', week.length)
    const feature = sample[0]
    await selectControl(page, feature).click()
    const canvas = await page.locator('#globe canvas').boundingBox()
    const x = canvas.x + canvas.width * 0.4
    const y = canvas.y + canvas.height * 0.5
    await page.mouse.move(x, y)
    await page.mouse.down()
    const beforeDrag = await angleFrom(page, feature)
    expect(await distance(page)).toBeGreaterThan(1.16)
    await page.mouse.move(x + canvas.height * 0.76, y - canvas.height * 0.12, { steps: 8 })
    await page.mouse.up()
    await expect.poll(() => angleFrom(page, feature)).toBeGreaterThan(75)
    expect((await drawnMarkers(page, feature)).pink.count).toBe(0)
    await expect(selectControl(page, feature)).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('tbody tr').first()).toHaveCSS('background-color', 'rgb(255, 214, 232)')
    await expect.poll(async () => {
        const start = await cameraPosition(page)
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)))
        const end = await cameraPosition(page)
        return Math.hypot(...start.map((value, index) => value - end[index]))
    }).toBeLessThan(0.002)
    expect(await angleFrom(page, feature)).toBeGreaterThan(75)
})

test('a large selected marker stays whole until it crosses the horizon at far zoom', async ({ page }) => {
    await page.setViewportSize({ width: 1200, height: 1200 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const feature = quake('Gulf of Guinea', 0, 0, 100)
    feature.properties.mag = 6
    await openApp(page, { weekFeatures: [feature] })
    await load(page, 'Week', 1)
    await selectControl(page, feature).click()
    const canvas = await page.locator('#globe canvas').boundingBox()
    const x = canvas.x + canvas.width / 2
    const y = canvas.y + canvas.height / 2
    await page.mouse.move(x, y)
    for (let tick = 0; tick < 32; tick++) await page.mouse.wheel(0, 100)
    await expect.poll(() => distance(page)).toBeCloseTo(6, 8)

    // At this distance, the quake's surface location passes out of view at 80.4 degrees.
    let angle = 0
    const centered = await drawnMarkers(page, feature)
    expectPinkAtQuake(centered)
    for (const [target, visible] of [[60, true], [78, true], [85, false]]) {
        await page.mouse.move(x, y)
        await page.mouse.down()
        await page.mouse.move(x + (target - angle) / 360 * canvas.height, y, { steps: 4 })
        await page.mouse.up()
        await expect.poll(async () => Math.abs(await angleFrom(page, feature) - target)).toBeLessThan(0.5)
        const { pink } = await drawnMarkers(page, feature)
        // Allow subpixel rasterization differences as the disc moves.
        if (visible) expect(pink.count).toBeGreaterThanOrEqual(centered.pink.count * 0.9)
        else expect(pink.count).toBe(0)
        await expect(page.locator('tbody tr')).toHaveCSS('background-color', 'rgb(255, 214, 232)')
        angle = target
    }
})

test('the accessibility tree exposes each toggle and keyboard focus can leave the table', async ({ page }) => {
    await openApp(page)
    await load(page, 'Week', week.length)
    const tree = await page.locator('tbody').ariaSnapshot()
    for (const feature of week) {
        expect(tree).toContain(`button "${feature.properties.place},`)
    }
    await page.getByRole('button', { name: 'Past Week' }).focus()
    await page.keyboard.press('Tab')
    await expect(selectControl(page, week[0])).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(selectControl(page, week[1])).toBeFocused()
    await page.keyboard.press('End')
    const last = selectControl(page, week.at(-1))
    await expect(last).toBeFocused()
    expect(await last.evaluate(button => button.matches(':focus-visible'))).toBe(true)
    await expect(last).toHaveCSS('outline-style', 'solid')
    await page.keyboard.press('Space')
    await expect(last).toMatchAriaSnapshot(`- button /${week.at(-1).properties.place},/ [pressed]`)
    await page.keyboard.press('Enter')
    await expect(last).toHaveAttribute('aria-pressed', 'false')
    await page.keyboard.press('Home')
    await expect(selectControl(page, week[0])).toBeFocused()
    await page.keyboard.press('Tab')
    expect(await page.locator('tbody').evaluate(body => body.contains(document.activeElement))).toBe(false)
})

test('co-located earthquakes have distinct accessible names, including missing times', async ({ page }) => {
    const place = 'Near San Ramon, California'
    const sameLocation = [
        quake(place, 37.79, -121.95, Date.UTC(2026, 11, 27, 20, 15)),
        quake(place, 37.79, -121.95, Date.UTC(2026, 11, 27, 20, 5)),
        quake(place, 37.79, -121.95, null),
        quake(place, 37.79, -121.95, null),
    ]
    await openApp(page, { weekFeatures: sameLocation })
    await load(page, 'Week', sameLocation.length)
    const controls = page.getByRole('button', { name: new RegExp(`^${place},`) })
    const tree = await page.locator('tbody').ariaSnapshot()
    const names = [...tree.matchAll(/button "([^"]+)"/g)].map(match => match[1])
    expect(new Set(names).size).toBe(sameLocation.length)
    await expect(controls.nth(0)).toHaveAccessibleName(/magnitude 2\.4.*20:15:00.*UTC, depth 12 km/)
    await expect(controls.nth(1)).toHaveAccessibleName(/magnitude 2\.4.*20:05:00.*UTC/)
    await expect(controls.nth(2)).toHaveAccessibleName(/magnitude 2\.4.*time unavailable/)
    await expect(controls.nth(3)).toHaveAccessibleName(/magnitude 2\.4.*time unavailable/)
})

test('dragging to copy coordinates preserves the selection and highlight', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await openApp(page)
    await load(page, 'Week', week.length)
    const control = selectControl(page, week[0])
    const cell = page.locator('tbody tr').first().getByRole('cell').last()
    await cell.click()
    await expect(control).toHaveAttribute('aria-pressed', 'true')
    const textBounds = await cell.evaluate(element => {
        const range = document.createRange()
        range.selectNodeContents(element)
        const { left, right, top, height } = range.getBoundingClientRect()
        return { left, right, y: top + height / 2 }
    })
    await page.mouse.move(textBounds.left + 1, textBounds.y)
    await page.mouse.down()
    await page.mouse.move(textBounds.right - 1, textBounds.y, { steps: 8 })
    await page.mouse.up()
    expect(await page.evaluate(() => getSelection().toString())).toContain('57.79')
    await expect(control).toHaveAttribute('aria-pressed', 'true', { timeout: 1000 })
    await expectSelection(page, week[0])

    // A stationary click still clears selection, and both keyboard activations still toggle.
    await cell.click()
    await expect(control).toHaveAttribute('aria-pressed', 'false')
    await expectSelection(page)
    await control.press('Space')
    await expect(control).toHaveAttribute('aria-pressed', 'true')
    await control.press('Enter')
    await expect(control).toHaveAttribute('aria-pressed', 'false')
})

test('magnitude bins follow table order and details track the selected event', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const features = [5, 3, 2.9, null].map((mag, index) => {
        const feature = quake('Event ' + index, 40, index * 10, 100 - index)
        feature.properties.mag = mag
        return feature
    })
    await openApp(page, { weekFeatures: features })
    await load(page, 'Week', features.length)
    expect(await page.evaluate(() => Array.from(
        window.renderedGlobe.markers.geometry.attributes.diameter.array,
    ))).toEqual([16, 11, 7, 7])
    await selectControl(page, features[0]).click()
    await expect(page.locator('#quake-details')).toContainText('UTC · M 5 · Depth 12 km')
    await expect(page.locator('#source')).toHaveText('12 km')
    await expect(page.locator('#replay')).toBeDisabled()
    await selectControl(page, features[0]).click()
    await expect(page.locator('#quake-details')).toBeHidden()
})

test('each range plays once, replay restarts it, and selection cancels pulses', async ({ page }) => {
    await openApp(page)
    await load(page, 'Day', day.length)
    await expect(page.locator('#playback')).toBeVisible()
    await load(page, 'Week', week.length)
    await expect(page.locator('#playback')).toBeVisible()
    await expect.poll(() => drawCount(page)).toBe(1)
    await expect(page.locator('#play-event')).toContainText(week[0].properties.place)
    await load(page, 'Day', day.length)
    await expect(page.locator('#playback')).toBeHidden()
    expect(await drawCount(page)).toBe(day.length)
    await page.locator('#replay').click()
    await expect(page.locator('#playback')).toBeVisible()
    expect(await page.evaluate(() => window.renderedGlobe.pulses.visible)).toBe(true)
    await selectControl(page, day[1]).press('Enter')
    expect(await page.evaluate(() => window.renderedGlobe.pulses.visible)).toBe(false)
    await expect(page.locator('#section')).toBeVisible()
    await page.locator('#replay').click()
    await expect(page.locator('#inspection')).toBeHidden()
    await expect(page.locator('#playback')).toBeHidden()
    expect(await drawCount(page)).toBe(day.length)
})

test('loading and replay approach the first visible row from the current view', async ({ page }) => {
    await openApp(page)
    await page.locator('#globe canvas').hover()
    await page.mouse.wheel(0, -300)
    await expect.poll(() => distance(page)).toBeLessThan(3.1)
    const start = await cameraPosition(page)
    // Read the camera as playback starts, before the approach moves it.
    await page.evaluate(() => {
        const playback = document.querySelector('#playback')
        new MutationObserver((_, observer) => {
            if (playback.hidden) return
            observer.disconnect()
            const { camera, markers } = window.renderedGlobe
            window.playbackStart = {
                position: camera.position.toArray(),
                revealed: markers.geometry.drawRange.count,
            }
        }).observe(playback, { attributes: true, attributeFilter: ['hidden'] })
    })
    await load(page, 'Week', week.length)
    const opening = await page.evaluate(() => window.playbackStart)
    expect(opening.revealed).toBe(0)
    opening.position.forEach((v, i) => expect(v).toBeCloseTo(start[i], 6))
    await selectControl(page, week[0]).click()
    await expect(page.locator('#section')).toBeVisible()
    // Simulate a table sort and a hidden row without adding filter UI.
    await page.locator('tbody').evaluate(body => {
        body.rows[0].hidden = true
        body.prepend(body.rows[3])
    })
    const close = await cameraPosition(page)
    const firstFrame = await page.evaluate(() => {
        document.querySelector('#replay').click()
        // Keep the frame that reveals the first event, before the camera moves on.
        window.firstArrival = new Promise(resolve => {
            const check = () => {
                const { camera, markers } = window.renderedGlobe
                if (markers.geometry.drawRange.count > 0) resolve(camera.position.toArray())
                else requestAnimationFrame(check)
            }
            requestAnimationFrame(check)
        })
        return window.renderedGlobe.camera.position.toArray()
    })
    firstFrame.forEach((v, i) => expect(v).toBeCloseTo(close[i], 7))
    await expect(page.locator('#play-event')).toContainText(week[3].properties.place)
    await expect(page.locator('#play-count')).toContainText(' / ' + (week.length - 1))
    const arrival = await page.evaluate(() => window.firstArrival)
    const [longitude, latitude] = coordinates(week[3]).map(value => value * Math.PI / 180)
    const target = [Math.cos(latitude) * Math.cos(longitude), Math.sin(latitude),
        -Math.cos(latitude) * Math.sin(longitude)]
    arrival.forEach((v, i) => expect(v / Math.hypot(...arrival)).toBeCloseTo(target[i], 2))
})

test('the shoreline mask covers Antarctica and preserves Arctic land and sea', async ({ page }) => {
    await openApp(page)
    await expect.poll(() => page.evaluate(() => {
        const image = window.renderedGlobe?.atlas.coast.value.image
        if (!image?.src.endsWith('/land.png')) return []
        const context = document.createElement('canvas').getContext('2d')
        return [[0, -89], [100, 67], [0, 67]].map(([lon, lat]) => {
            const x = Math.floor((lon + 180) / 360 * image.width)
            const y = Math.floor((90 - lat) / 180 * image.height)
            context.drawImage(image, x, y, 1, 1, 0, 0, 1, 1)
            return context.getImageData(0, 0, 1, 1).data[0]
        })
    })).toEqual([255, 255, 0])
})

test('large feeds keep rotating through the final arrivals and a failed load can autoplay on retry', async ({ page }) => {
    const large = Array.from({ length: 2000 }, (_, i) => quake('Event ' + i, 10, i % 160, i))
    await openApp(page, { weekFeatures: large })
    await page.route('**/all_week.geojson', route => route.fulfill({ status: 503 }), { times: 1 })
    await page.locator('[data-period=week]').click()
    await expect(page.locator('#feed-status')).toContainText('Could not fetch')
    await load(page, 'Week', large.length)
    await expect(page.locator('#playback')).toBeVisible()
    const times = await page.evaluate(() => Array.from(window.renderedGlobe.pulses.geometry.attributes.arrival.array))
    const gaps = times.slice(1).map((time, i) => time - times[i])
    expect(gaps.slice(0, 5)).toEqual([...gaps.slice(0, 5)].sort((a, b) => b - a))
    expect(gaps[2]).toBeGreaterThan(0.8)
    expect(gaps[100]).toBeGreaterThan(gaps[1000])
    await expect.poll(() => drawCount(page), { timeout: 17000, intervals: [150] }).toBeGreaterThan(900)
    const turning = await cameraPosition(page)
    expect(await drawCount(page)).toBeLessThan(large.length)
    await expect(page.locator('#playback')).toBeHidden()
    expect(await drawCount(page)).toBe(large.length)
    const final = await cameraPosition(page)
    expect(Math.hypot(...final.map((coordinate, i) => coordinate - turning[i]))).toBeGreaterThan(0.25)
})

test('globe preferences persist, update the layers and reset on mobile', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    await openApp(page)
    const settings = page.locator('#settings-toggle')
    await settings.press('Enter')
    await expect(page.locator('#mode')).toBeFocused()
    await page.locator('#speed').selectOption('2')
    await page.locator('#mode').selectOption('off')
    await page.locator('#plates').uncheck()
    await page.locator('#terrain').uncheck()
    await page.keyboard.press('Escape')
    await expect(settings).toBeFocused()
    await page.reload()
    await load(page, 'Day', day.length)
    await expect(page.locator('#replay')).toBeDisabled()
    await expect.poll(() => page.evaluate(() => window.renderedGlobe.plates?.visible)).toBe(false)
    expect(await page.evaluate(() => window.renderedGlobe.atlas.terrain.value)).toBe(0)
    await settings.click()
    await expect(page.locator('#speed')).toHaveValue('2')
    await page.locator('#reset-settings').click()
    await expect(page.locator('#speed')).toHaveValue('1')
    await expect(page.locator('#mode')).toHaveValue('cinematic')
    await expect.poll(() => page.evaluate(() => window.renderedGlobe.plates.visible)).toBe(true)
    await expect(page.locator('#replay')).toBeEnabled()
})

test('mobile depth and playback labels match the table and Overview survives deselection', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    const event = quake('The Geysers', 38.8, -122.8, 10)
    event.geometry.coordinates[2] = 1.44000005722046
    event.properties.mag = 0.72000002861023
    await openApp(page, { weekFeatures: [event, ...day] })
    await load(page, 'Week', 3)
    await expect(page.locator('#play-event')).toHaveText('M 0.72 · The Geysers')
    const control = selectControl(page, event)
    await control.click()
    const section = page.locator('#section')
    await expect(section).toBeVisible()
    await expect(page.locator('#source')).toHaveText('1.44 km')
    await expect(section).toHaveAccessibleName(/1\.44 km/)
    await expect(page.locator('#quake-details')).toContainText('Depth 1.44 km')
    const panel = await page.locator('#inspection').boundingBox()
    const label = await page.locator('#source').boundingBox()
    expect(label.x + label.width).toBeLessThanOrEqual(panel.x + panel.width)
    await control.click()
    await expect(section).toBeHidden()
    await page.locator('#overview').click({ timeout: 2000 })
    await expect.poll(() => distance(page)).toBeGreaterThan(3)
    await expect(page.locator('#overview')).toBeHidden()
})

test('depth scale reflects shallow and deep events and hides when depth is unavailable', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const features = [5, 560, null].map((depth, i) => {
        const event = quake('Depth ' + i, 12, 120, i)
        event.geometry.coordinates[2] = depth
        return event
    })
    await openApp(page, { weekFeatures: features })
    await load(page, 'Week', features.length)
    for (const [index, percent] of [[0, '50%'], [1, '80%']]) {
        await selectControl(page, features[index]).click()
        await expect(page.locator('#section')).toBeVisible()
        expect(await page.locator('#source').evaluate(source => source.style.top)).toBe(percent)
    }
    await selectControl(page, features[2]).click()
    await expect(page.locator('#section')).toBeHidden()
    await expect(page.locator('#quake-details')).toContainText('Depth unavailable')
})

test('without WebGL the fixed feed loads as a plain table without errors', async ({ page }) => {
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => {
        if (message.type() === 'error') errors.push(message.text())
    })
    await page.addInitScript(() => {
        const getContext = HTMLCanvasElement.prototype.getContext
        HTMLCanvasElement.prototype.getContext = function (type, ...options) {
            return type.includes('webgl') ? null : getContext.call(this, type, ...options)
        }
    })
    await openApp(page)
    await load(page, 'Day', day.length)
    await expect(page.getByText('The globe needs WebGL.', { exact: false })).toBeVisible()
    await expect(page.locator('tbody').getByRole('button')).toHaveCount(0)
    await expect(page.locator('tbody')).toContainText(day[0].properties.place)
    expect(errors).toEqual([])
})

for (const [width, height] of [[1440, 900], [390, 844]]) {
    test(`dense Past Week cluster is visible with the drawer open and closed at ${width} × ${height}`, async ({ page }, testInfo) => {
        await page.setViewportSize({ width, height })
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await openApp(page)
        await load(page, 'Week', week.length)
        await selectControl(page, sample[0]).click()
        for (const drawer of ['open', 'closed']) {
            if (drawer === 'closed') await page.locator('summary').click()
            expect(await page.evaluate(() =>
                document.documentElement.scrollWidth <= innerWidth &&
                document.documentElement.scrollHeight <= innerHeight,
            )).toBe(true)
            await expect.poll(() => page.evaluate(() => {
                const canvas = document.querySelector('#globe canvas')
                const { position, camera, width, height, textured } = window.renderedGlobe
                return textured && position.equals(camera.position) &&
                    width === canvas.clientWidth && height === canvas.clientHeight
            })).toBe(true)
            await expectSelection(page, sample[0])
            await page.screenshot({
                path: testInfo.outputPath(`globe-${width}x${height}-${drawer}.jpg`),
                quality: 90,
            })
        }
    })
}
