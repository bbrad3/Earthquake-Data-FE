import * as THREE from './three.module.js'
import { OrbitControls } from './OrbitControls.js'

const markerRadius = 1.012
const markerSize = 0.037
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

    const texture = new THREE.TextureLoader().load(
        new URL('../assets/dots.jpg', import.meta.url).href,
    )
    texture.anisotropy = renderer.capabilities.getMaxAnisotropy()
    const earth = new THREE.Mesh(
        new THREE.SphereGeometry(1, 64, 48),
        new THREE.MeshBasicMaterial({ map: texture, color: 0x75aeb8 }),
    )
    scene.add(earth)

    const markers = new THREE.Points(
        new THREE.BufferGeometry(),
        // Without marker depth, orange markers cannot cover the selected marker drawn afterward.
        new THREE.PointsMaterial({ color: 0xff995c, size: markerSize, depthWrite: false }),
    )
    const selectedPosition = new THREE.Float32BufferAttribute([0, 0, 0], 3)
    const selectedMarker = new THREE.Points(
        new THREE.BufferGeometry().setAttribute('position', selectedPosition),
        new THREE.PointsMaterial({ color: 0xff4fa3, size: markerSize }),
    )
    selectedMarker.renderOrder = 1
    selectedMarker.frustumCulled = false
    selectedMarker.visible = false
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let reveal
    let selectedDirection
    let turn
    scene.add(markers, selectedMarker)
    container.append(canvas)
    canvas.addEventListener('pointerdown', () => { turn = undefined })

    function selectEarthquake(earthquake) {
        turn = undefined
        selectedDirection = earthquake ? earthquakeDirection(earthquake) : undefined
        if (selectedDirection) {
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
            } else {
                const eased = progress * progress * (3 - 2 * progress)
                camera.position.setFromSphericalCoords(
                    distance,
                    THREE.MathUtils.lerp(turn.from.phi, turn.to.phi, eased),
                    turn.from.theta + turn.azimuth * eased,
                )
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
            markers.geometry.dispose()
            markers.geometry = geometry
            const count = chronological.length
            reveal = count > 1 && !reducedMotion.matches ? { count } : undefined
            geometry.setDrawRange(0, reveal ? 1 : count)
        },
    }
}
