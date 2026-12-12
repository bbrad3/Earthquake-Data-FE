import * as THREE from './three.module.js'
import { OrbitControls } from './OrbitControls.js'

const markerRadius = 1.012
const globeFieldOfView = 41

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
    renderer.setAnimationLoop(() => {
        controls.update()
        renderer.render(scene, camera)
    })

    return {
        setEarthquakes(earthquakes) {
            const positions = earthquakes.flatMap(({ latitude, longitude }) => {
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
        },
    }
}
