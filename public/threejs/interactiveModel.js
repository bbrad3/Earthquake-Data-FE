import * as THREE from './three.module.js'
import { OrbitControls } from './OrbitControls.js'
import { createAtlas, loadBoundaries, surfacePoint } from './atlas.js'
import { createMarkers, markerSize } from './markers.js'
import {
    arrivalTimes, cameraArc, createPulses, focusDistance, overviewDistance, smooth, startPlayback,
} from './playback.js'

const globeFieldOfView = 41

export function createGlobe(container, settings, onProgress, onFocus) {
    const canvas = document.createElement('canvas')
    const contextOptions = { antialias: true, alpha: true, stencil: true }
    const context = canvas.getContext('webgl2', contextOptions) ||
        canvas.getContext('webgl', contextOptions) ||
        canvas.getContext('experimental-webgl', contextOptions)
    if (!context) throw new Error('WebGL is unavailable')
    const renderer = new THREE.WebGLRenderer({ canvas, context, ...contextOptions })
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2)
    renderer.setPixelRatio(pixelRatio)

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(globeFieldOfView, 1, 0.01, 20)
    camera.position.set(-1.6, 1.1, 2.5).setLength(overviewDistance)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enablePan = false
    controls.enableDamping = true
    controls.minDistance = 1.05
    controls.maxDistance = 6

    const earth = createAtlas(renderer.capabilities.vertexTextures)
    scene.add(earth)
    let boundaries
    loadBoundaries().then(lines => {
        boundaries = lines
        lines.visible = settings.plates
        scene.add(lines)
    }).catch(() => {
        document.querySelector('#plates').disabled = true
        document.querySelector('#plate-error').hidden = false
    })

    const markers = createMarkers(0xffad42, pixelRatio)
    const pulses = createPulses(pixelRatio)
    const selectedMarker = createMarkers(0xff4fa3, pixelRatio)
    const selectedPosition = new THREE.Float32BufferAttribute([0, 0, 0], 3)
    const selectedSize = new THREE.Float32BufferAttribute([0], 1)
    selectedMarker.geometry.setAttribute('position', selectedPosition)
    selectedMarker.geometry.setAttribute('diameter', selectedSize)
    selectedMarker.renderOrder = 1
    selectedMarker.frustumCulled = false
    selectedMarker.visible = false
    scene.add(markers, selectedMarker, pulses)
    container.append(canvas)

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const motionEnabled = () => !reducedMotion.matches && settings.mode !== 'off'
    let chronological = []
    let selectedDirection
    let playback
    let flight
    let lastFrame

    function finishPlayback() {
        playback = undefined
        pulses.visible = false
        markers.geometry.setDrawRange(0, chronological.length)
        onProgress(0)
    }

    function interrupt() {
        flight = undefined
        if (playback) finishPlayback()
    }
    controls.addEventListener('start', interrupt)

    function clearInertia() {
        const position = camera.position.clone()
        controls.enableDamping = false
        controls.update()
        controls.enableDamping = true
        camera.position.copy(position)
    }

    function selectEarthquake(earthquake) {
        interrupt()
        onFocus(false)
        selectedDirection = earthquake && surfacePoint(earthquake)
        if (!selectedDirection) return
        selectedSize.setX(0, markerSize(earthquake.magnitude))
        selectedSize.needsUpdate = true
        selectedPosition.setXYZ(0, selectedDirection.x, selectedDirection.y, selectedDirection.z)
        selectedPosition.needsUpdate = true
        clearInertia()

        const start = camera.position.length()
        const target = Math.min(start, focusDistance)
        const arc = cameraArc(camera.position, selectedDirection)
        const separation = camera.position.angleTo(selectedDirection)
        // Pull back between distant close-ups so the trip stays geographically legible.
        const lift = Math.min(1.95, separation * 1.5) * Math.max(0, (overviewDistance - start) / 2)
        let elapsed = 0
        flight = seconds => {
            elapsed += seconds
            const progress = motionEnabled() ? smooth(Math.min(elapsed / 1.12, 1)) : 1
            const distance = THREE.MathUtils.lerp(start, target, progress) + lift * Math.sin(Math.PI * progress)
            arc(camera, progress, distance)
            if (progress === 1) {
                flight = undefined
                onFocus(true)
            }
        }
        flight(0)
        controls.update()
    }

    function replay() {
        selectEarthquake()
        if (!chronological.length || !motionEnabled()) return
        clearInertia()
        pulses.visible = true
        const times = pulses.geometry.attributes.arrival.array
        playback = startPlayback(chronological, times, camera, markers, pulses, onProgress, settings.mode === 'cinematic')
        playback(0)
        controls.update()
    }

    function setSettings(next) {
        const modeChanged = next.mode !== settings.mode
        settings = next
        earth.material.uniforms.terrain.value = settings.terrain ? 1 : 0
        if (boundaries) boundaries.visible = settings.plates
        if (playback && (modeChanged || !motionEnabled())) finishPlayback()
        if (!motionEnabled()) flight?.(0)
    }
    setSettings(settings)
    reducedMotion.addEventListener('change', () => setSettings(settings))

    function render() {
        const distance = camera.position.length()
        controls.rotateSpeed = Math.min(1, (distance - 1) * 0.24)
        controls.zoomSpeed = Math.min(1.4, (distance - 1) * 2.6)
        selectedMarker.visible = Boolean(selectedDirection) && camera.position.dot(selectedDirection) > 1
        renderer.render(scene, camera)
    }

    function resize() {
        const { clientWidth: width, clientHeight: height } = container
        if (!width || !height) return
        camera.aspect = width / height
        const halfAngle = THREE.MathUtils.degToRad(globeFieldOfView / 2)
        camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(
            Math.tan(halfAngle) / Math.min(1, camera.aspect),
        ))
        camera.updateProjectionMatrix()
        renderer.setSize(width, height, false)
        render()
    }

    resize()
    new ResizeObserver(resize).observe(container)
    renderer.setAnimationLoop(timestamp => {
        const seconds = lastFrame === undefined ? 0 : Math.min(0.15, (timestamp - lastFrame) / 1000)
        lastFrame = timestamp
        if (playback?.(seconds * settings.speed)) finishPlayback()
        flight?.(seconds)
        const moved = controls.update()
        if (moved && selectedDirection && !flight) {
            onFocus(camera.position.angleTo(selectedDirection) < 0.00001 && camera.position.length() <= 1.4)
        }
        render()
    })

    return {
        selectEarthquake,
        replay,
        setSettings,
        finishPlayback,
        overview() {
            selectEarthquake()
            clearInertia()
            camera.position.setLength(overviewDistance)
            controls.update()
        },
        setEarthquakes(earthquakes, autoplay) {
            selectEarthquake()
            chronological = [...earthquakes].sort((a, b) => a.time - b.time)
            const positions = chronological.flatMap(event => surfacePoint(event).toArray())
            const diameters = chronological.map(event => markerSize(event.magnitude))
            const geometry = new THREE.BufferGeometry()
            geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
            geometry.setAttribute('diameter', new THREE.Float32BufferAttribute(diameters, 1))
            markers.geometry.dispose()
            pulses.geometry.dispose()
            markers.geometry = geometry
            pulses.geometry = new THREE.BufferGeometry()
            pulses.geometry.setAttribute('position', geometry.attributes.position)
            pulses.geometry.setAttribute('diameter', geometry.attributes.diameter)
            pulses.geometry.setAttribute('arrival', new THREE.BufferAttribute(arrivalTimes(chronological.length), 1))
            camera.position.setLength(overviewDistance)
            finishPlayback()
            if (autoplay) replay()
        },
    }
}
