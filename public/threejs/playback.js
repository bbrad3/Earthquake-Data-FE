import * as THREE from './three.module.js'
import { surfacePoint } from './atlas.js'

export const overviewDistance = 3.18
const focusDistance = 1.16
const opening = [0, 1.48, 2.66]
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

// Pull back between distant close-ups so the trip stays geographically legible.
// Easing the logarithm of altitude keeps the ground from rushing past up close,
// and most of the turn happens while the globe is small.
export function flightPath(from, to) {
    const { lerp, clamp } = THREE.MathUtils
    const start = from.length()
    const target = Math.min(start, focusDistance)
    const separation = from.angleTo(to)
    const lift = Math.min(1.95, separation * 1.5) * Math.max(0, (overviewDistance - start) / 2)
    const peak = Math.max(start, (start + target) / 2 + lift)
    const [low, high, end] = [start, peak, target].map(distance => Math.log(distance - 1))
    const climb = (high - low) / (2 * high - low - end || 1)
    const arc = cameraArc(from, to)
    return {
        duration: 1.4 + 0.6 * Math.min(1, separation / 1.3),
        move(camera, progress) {
            const altitude = progress < climb
                ? lerp(low, high, smooth(progress / climb))
                : lerp(high, end, smooth((progress - climb) / (1 - climb)))
            arc(camera, smooth(clamp((progress - 0.15) / 0.7, 0, 1)), 1 + Math.exp(altitude))
        },
    }
}

// Start the sweep with a beat just shorter than the third arrival. Logarithmic
// spacing then shortens each successive interval, even for a weekly feed.
export function arrivalTimes(count) {
    const remaining = count - opening.length
    if (remaining <= 0) return new Float32Array(opening.slice(0, count))
    const curve = Math.log1p(remaining) / 6
    const span = Math.log1p(remaining * curve)
    const duration = Math.min(8.5, 0.92 * span / Math.log1p(curve))
    return Float32Array.from({ length: count }, (_, index) => {
        if (index < opening.length) return opening[index]
        const step = index + 1 - opening.length
        return opening.at(-1) + duration * Math.log1p(step * curve) / span
    })
}

function cameraSequence(events, times, camera) {
    const targets = events.slice(0, opening.length).map(surfacePoint)
    const startDistance = camera.position.length()
    const approach = cameraArc(camera.position, targets[0])
    const firstTurn = camera.position.angleTo(targets[0])
    const leadIn = 0.75 + firstTurn * 0.28 + Math.abs(startDistance - overviewDistance) * 0.14
    const arcs = targets.slice(1).map((point, i) => cameraArc(targets[i], point))
    const last = new THREE.Spherical().setFromVector3(targets.at(-1))
    const sweepStart = opening.at(-1) + 0.32
    const sweepDuration = times.at(-1) - sweepStart

    function move(time) {
        if (time < 0) {
            const fraction = 1 + time / leadIn
            // Pull out of a close view before most of the turn.
            const zoom = smooth(Math.min(1, fraction * 1.35))
            const turn = startDistance < 2 ? fraction * fraction : fraction
            approach(camera, smooth(turn), THREE.MathUtils.lerp(startDistance, overviewDistance, zoom))
            return
        }
        for (let i = 0; i < arcs.length; i++) {
            if (time < opening[i + 1]) {
                const start = opening[i] + 0.43
                const progress = smooth(Math.max(0, (time - start) / (opening[i + 1] - start)))
                const lift = 0.32 * Math.sin(Math.PI * progress)
                arcs[i](camera, progress, overviewDistance + lift)
                return
            }
        }
        if (time <= sweepStart || sweepDuration <= 0) {
            camera.position.copy(targets.at(-1)).multiplyScalar(overviewDistance)
            return
        }

        // Integrate a steadily rising angular speed, then brake only during
        // the final pulse. Both phases meet at the same angular velocity.
        const t = Math.min(1, (time - sweepStart) / sweepDuration)
        const coast = THREE.MathUtils.clamp((time - times.at(-1)) / pulseLifetime, 0, 1)
        const travel = sweepDuration * t * t * (1 - t / 3)
        const braking = pulseLifetime * coast * (1 - coast / 2)
        const tilt = smooth(t) * Math.min(1, sweepDuration / 4)
        camera.position.setFromSphericalCoords(
            overviewDistance + 0.36 * Math.sin(smooth(t) * Math.PI),
            THREE.MathUtils.lerp(last.phi, 1.25, tilt),
            last.theta + (travel + braking) * 1.28,
        )
    }
    return { leadIn, move }
}

export function startPlayback(events, times, camera, markers, pulses, onProgress, cinematic) {
    const sequence = cinematic ? cameraSequence(events, times, camera) : null
    let elapsed = sequence ? -sequence.leadIn : 0
    let visible = 0
    let oldestPulse = 0
    markers.geometry.setDrawRange(0, 0)
    if (sequence) onProgress(0, events.length, events[0])

    return function advance(seconds) {
        elapsed += seconds
        sequence?.move(elapsed)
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
