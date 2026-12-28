import * as THREE from './three.module.js'
import { surfacePoint } from './atlas.js'

export const overviewDistance = 3.18
export const focusDistance = 1.16
const opening = [0, 1.48, 2.66]
const sweepDuration = 4.8
const pulseLifetime = 0.62

export function smooth(progress) {
    return progress * progress * (3 - 2 * progress)
}

// Keep the camera moving on the short arc across the date line.
export function cameraArc(start, end) {
    const from = new THREE.Spherical().setFromVector3(start)
    const to = new THREE.Spherical().setFromVector3(end)
    const azimuth = THREE.MathUtils.euclideanModulo(to.theta - from.theta + Math.PI, 2 * Math.PI) - Math.PI
    return (camera, progress, distance) => {
        camera.position.setFromSphericalCoords(distance,
            THREE.MathUtils.lerp(from.phi, to.phi, progress), from.theta + azimuth * progress)
    }
}

// A cube-root time scale gives the final rush most of the events, with a
// bounded duration even when a weekly feed contains thousands of markers.
export function arrivalTimes(count) {
    const remaining = count - opening.length
    return Float32Array.from({ length: count }, (_, index) => {
        if (index < opening.length) return opening[index]
        const fraction = (index + 1 - opening.length) / remaining
        return opening.at(-1) + Math.min(sweepDuration, 0.65 * remaining) * Math.cbrt(fraction)
    })
}

export function startPlayback(events, times, camera, markers, pulses, onProgress, cinematic) {
    const targets = events.slice(0, opening.length).map(surfacePoint)
    const arcs = targets.slice(1).map((point, i) => cameraArc(targets[i], point))
    const last = new THREE.Spherical().setFromVector3(targets.at(-1))
    const sweep = times.at(-1) - opening.at(-1)
    let elapsed = 0
    let visible = 0
    let oldestPulse = 0

    function frameCamera() {
        for (let i = 0; i < arcs.length; i++) {
            if (elapsed < opening[i + 1]) {
                const start = opening[i] + 0.43
                const progress = smooth(Math.max(0, (elapsed - start) / (opening[i + 1] - start)))
                const lift = 0.32 * Math.sin(Math.PI * progress)
                arcs[i](camera, progress, overviewDistance + lift)
                return
            }
        }
        if (events.length <= opening.length) {
            camera.position.copy(targets.at(-1)).multiplyScalar(overviewDistance)
            return
        }
        // Ease to rest before the last burst of arrivals.
        const progress = smooth(THREE.MathUtils.clamp((elapsed - opening.at(-1) - 0.28) / (sweep * 0.78), 0, 1))
        const orbit = Math.min(1, sweep / sweepDuration)
        camera.position.setFromSphericalCoords(
            overviewDistance + 0.42 * Math.sin(progress * Math.PI),
            THREE.MathUtils.lerp(last.phi, 1.25, progress * orbit),
            last.theta + progress * orbit * 2 * Math.PI,
        )
    }

    return function advance(seconds) {
        elapsed += seconds
        if (cinematic) frameCamera()
        const previous = visible
        while (visible < times.length && times[visible] <= elapsed) visible++
        while (oldestPulse < visible && times[oldestPulse] + pulseLifetime < elapsed) oldestPulse++
        if (visible !== previous) {
            markers.geometry.setDrawRange(0, visible)
            onProgress(visible, events.length, events[visible - 1])
        }
        // Bound additive overdraw during the busiest part of large feeds.
        const first = Math.max(oldestPulse, visible - 96)
        pulses.geometry.setDrawRange(first, visible - first)
        pulses.material.uniforms.elapsed.value = elapsed
        return oldestPulse === times.length
    }
}

export function createPulses(pixelRatio) {
    const material = new THREE.ShaderMaterial({
        uniforms: {
            elapsed: { value: 0 },
            pixelRatio: { value: pixelRatio },
            lifetime: { value: pulseLifetime },
        },
        depthTest: false,
        depthWrite: false,
        transparent: true,
        blending: THREE.AdditiveBlending,
        vertexShader: `
            attribute float arrival;
            attribute float diameter;
            uniform float elapsed;
            uniform float lifetime;
            uniform float pixelRatio;
            varying float age;
            void main() {
                age = clamp((elapsed - arrival) / lifetime, 0.0, 1.0);
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                gl_PointSize = (32.0 + diameter * 2.0) * pixelRatio;
                if (dot(cameraPosition, position) <= 1.0) gl_Position.z = 2.0 * gl_Position.w;
            }
        `,
        fragmentShader: `
            varying float age;
            void main() {
                float r = length(gl_PointCoord - 0.5) * 2.0;
                float front = 0.15 + 0.78 * (1.0 - (1.0 - age) * (1.0 - age));
                float edge = abs(r - front);
                float ring = 1.0 - smoothstep(0.008, 0.09, edge);
                float flash = exp(-r * r * 8.0) * (1.0 - smoothstep(0.0, 0.52, age));
                gl_FragColor = vec4(1.0, 0.59, 0.21, (ring + flash) * (1.0 - age));
            }
        `,
    })
    const pulses = new THREE.Points(new THREE.BufferGeometry(), material)
    pulses.renderOrder = -1
    pulses.visible = false
    return pulses
}
