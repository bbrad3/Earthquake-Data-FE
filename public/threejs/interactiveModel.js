import * as THREE from './three.module.js'
import { OrbitControls } from './OrbitControls.js'
import { createAtlas } from './atlas.js'
import { createMarkers, markerSize } from './markers.js'

const markerRadius = 1.012
const globeFieldOfView = 41
const markerInterval = 250
const slowMarkerCount = 4
const maxRevealDuration = 4500
const turnDuration = 800

function earthquakeDirection({ latitude, longitude }) {
    const lat = THREE.MathUtils.degToRad(latitude)
    const lon = THREE.MathUtils.degToRad(longitude)
    return new THREE.Vector3(
        Math.cos(lat) * Math.cos(lon),
        Math.sin(lat),
        -Math.cos(lat) * Math.sin(lon),
    )
}

export function createGlobe(container) {
    const canvas = document.createElement('canvas')
    const contextOptions = { antialias: true, alpha: true, stencil: true }
    const context = canvas.getContext('webgl2', contextOptions) ||
        canvas.getContext('webgl', contextOptions) ||
        canvas.getContext('experimental-webgl', contextOptions)
    if (!context) throw new Error('WebGL is unavailable')
    const renderer = new THREE.WebGLRenderer({ canvas, context, ...contextOptions })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))

    const scene = new THREE.Scene()
    const camera = new THREE.PerspectiveCamera(globeFieldOfView, 1, 0.1, 20)
    camera.position.set(-1.6, 1.1, 2.5)

    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enablePan = false
    controls.enableDamping = true
    controls.minDistance = 2
    controls.maxDistance = 6

    const earth = createAtlas(renderer.capabilities.vertexTextures)
    const { epicenter, waveTime } = earth.material.uniforms
    scene.add(earth)

    const pixelRatio = renderer.getPixelRatio()
    const markers = createMarkers(0xffad42, pixelRatio)
    const selectedMarker = createMarkers(0xff4fa3, pixelRatio)
    const selectedPosition = new THREE.Float32BufferAttribute([0, 0, 0], 3)
    const selectedSize = new THREE.Float32BufferAttribute([0], 1)
    selectedMarker.geometry.setAttribute('position', selectedPosition)
    selectedMarker.geometry.setAttribute('diameter', selectedSize)
    selectedMarker.renderOrder = 1
    selectedMarker.frustumCulled = false
    selectedMarker.visible = false
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let reveal
    let selectedDirection
    let turn
    let waveStart
    scene.add(markers, selectedMarker)
    container.append(canvas)
    canvas.addEventListener('pointerdown', () => { turn = undefined })

    function selectEarthquake(earthquake) {
        turn = undefined
        waveStart = undefined
        waveTime.value = -1
        selectedMarker.material.uniforms.scale.value = pixelRatio
        selectedDirection = earthquake ? earthquakeDirection(earthquake) : undefined
        if (selectedDirection) {
            epicenter.value.copy(selectedDirection)
            selectedSize.setX(0, markerSize(earthquake.magnitude))
            selectedSize.needsUpdate = true
            selectedPosition.copyArray(selectedDirection.clone().multiplyScalar(markerRadius).toArray())
            selectedPosition.needsUpdate = true
            // Discard leftover drag inertia without shifting the visible starting position.
            const start = camera.position.clone()
            controls.enableDamping = false
            controls.update()
            controls.enableDamping = true
            camera.position.copy(start)
            if (reducedMotion.matches) {
                camera.position.copy(selectedDirection).multiplyScalar(start.length())
            } else {
                const from = new THREE.Spherical().setFromVector3(start)
                const to = new THREE.Spherical().setFromVector3(selectedDirection)
                // Use the shorter azimuth change, including when crossing the date line.
                const azimuth = THREE.MathUtils.euclideanModulo(to.theta - from.theta + Math.PI,
                    2 * Math.PI) - Math.PI
                turn = { from, to, azimuth }
            }
            controls.update()
        }
    }

    function render() {
        // The raised marker can show past the globe's edge, so check the quake's surface location.
        selectedMarker.visible = Boolean(selectedDirection) && camera.position.dot(selectedDirection) > 1
        renderer.render(scene, camera)
    }

    function resize() {
        const { clientWidth: width, clientHeight: height } = container
        if (!width || !height) return
        camera.aspect = width / height
        // Fit the initial globe against the shorter edge of the canvas.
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
    renderer.setAnimationLoop((timestamp) => {
        if (reveal) {
            reveal.start ??= timestamp
            const elapsed = timestamp - reveal.start
            const slowSteps = Math.min(slowMarkerCount - 1, reveal.count - 1)
            const slowDuration = slowSteps * markerInterval
            const remaining = reveal.count - slowSteps - 1
            const fastDuration = Math.min(remaining * markerInterval, maxRevealDuration - slowDuration)
            let visible = 1 + Math.min(slowSteps, Math.floor(elapsed / markerInterval))
            if (remaining > 0 && elapsed > slowDuration) {
                visible += Math.min(remaining, Math.floor(remaining * (elapsed - slowDuration) / fastDuration))
            }
            markers.geometry.setDrawRange(0, visible)
            if (visible === reveal.count) reveal = undefined
        }
        if (turn) {
            turn.start ??= timestamp
            const progress = Math.min(1, (timestamp - turn.start) / turnDuration)
            const distance = camera.position.length()
            if (progress === 1 || reducedMotion.matches) {
                camera.position.copy(selectedDirection).multiplyScalar(distance)
                turn = undefined
                if (!reducedMotion.matches) waveStart = timestamp
            } else {
                const eased = progress * progress * (3 - 2 * progress)
                camera.position.setFromSphericalCoords(
                    distance,
                    THREE.MathUtils.lerp(turn.from.phi, turn.to.phi, eased),
                    turn.from.theta + turn.azimuth * eased,
                )
            }
        }
        if (waveStart !== undefined) {
            const seconds = (timestamp - waveStart) / 1000
            if (reducedMotion.matches || seconds >= 2.14) {
                waveStart = undefined
                waveTime.value = -1
                selectedMarker.material.uniforms.scale.value = pixelRatio
            } else {
                waveTime.value = seconds
                const pulse = Math.sin(Math.PI * Math.min(seconds / 0.42, 1))
                selectedMarker.material.uniforms.scale.value = pixelRatio * (1 + 0.65 * pulse)
            }
        }
        controls.update()
        render()
    })

    return {
        selectEarthquake,
        setEarthquakes(earthquakes) {
            selectEarthquake()
            const chronological = [...earthquakes].sort((a, b) => a.time - b.time)
            const positions = chronological.flatMap(earthquake =>
                earthquakeDirection(earthquake).multiplyScalar(markerRadius).toArray(),
            )
            const geometry = new THREE.BufferGeometry()
            geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
            const diameters = chronological.map(event => markerSize(event.magnitude))
            geometry.setAttribute('diameter', new THREE.Float32BufferAttribute(diameters, 1))
            markers.geometry.dispose()
            markers.geometry = geometry
            const count = chronological.length
            reveal = count > 1 && !reducedMotion.matches ? { count } : undefined
            geometry.setDrawRange(0, reveal ? 1 : count)
        },
    }
}
