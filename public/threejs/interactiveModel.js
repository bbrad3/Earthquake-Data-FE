import * as THREE from './three.module.js'
import { OrbitControls } from './OrbitControls.js'

const markerRadius = 1.012
const globeFieldOfView = 41
const markerInterval = 250
const slowMarkerCount = 4
const maxRevealDuration = 4500

export function createGlobe(container) {
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true })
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
        new THREE.PointsMaterial({ color: 0xff995c, size: 0.037 }),
    )
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    let reveal
    scene.add(markers)
    container.append(renderer.domElement)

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
        controls.update()
        renderer.render(scene, camera)
    })

    return {
        setEarthquakes(earthquakes) {
            const chronological = [...earthquakes].sort((a, b) => a.time - b.time)
            const positions = chronological.flatMap(({ latitude, longitude }) => {
                const lat = THREE.MathUtils.degToRad(latitude)
                const lon = THREE.MathUtils.degToRad(longitude)
                const horizontal = markerRadius * Math.cos(lat)
                return [
                    horizontal * Math.cos(lon),
                    markerRadius * Math.sin(lat),
                    -horizontal * Math.sin(lon),
                ]
            })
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
