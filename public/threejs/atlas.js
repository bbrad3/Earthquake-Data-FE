import * as THREE from './three.module.js'

export function surfacePoint({ latitude, longitude }) {
    const lat = THREE.MathUtils.degToRad(latitude)
    const lon = THREE.MathUtils.degToRad(longitude)
    return new THREE.Vector3(
        Math.cos(lat) * Math.cos(lon),
        Math.sin(lat),
        -Math.cos(lat) * Math.sin(lon),
    )
}

export async function loadBoundaries() {
    const response = await fetch(new URL('../assets/plate-boundaries.json', import.meta.url))
    if (!response.ok) throw new Error('Plate boundaries unavailable')
    // A ribbon on either side of each boundary carries both the fissure and its
    // falloff. Distance along the line anchors individual rays to the map.
    const positions = []
    const offsets = []
    const indices = []
    for (const line of await response.json()) {
        const points = line.map(([longitude, latitude]) => surfacePoint({ longitude, latitude }))
        let distance = 0
        points.forEach((point, i) => {
            const previous = points[i - 1] ?? point
            const next = points[i + 1] ?? point
            const across = next.clone().sub(previous).cross(point).normalize()
            const index = positions.length / 3
            distance += point.distanceTo(previous)
            for (const side of [-1, 1]) {
                positions.push(point.x, point.y, point.z)
                offsets.push(across.x * side, across.y * side, across.z * side, side, distance)
            }
            if (i > 0) indices.push(index - 2, index - 1, index, index, index - 1, index + 1)
        })
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
    const edge = new THREE.InterleavedBuffer(new Float32Array(offsets), 5)
    geometry.setAttribute('across', new THREE.InterleavedBufferAttribute(edge, 3, 0))
    geometry.setAttribute('fault', new THREE.InterleavedBufferAttribute(edge, 2, 3))
    geometry.setIndex(indices)
    const material = new THREE.ShaderMaterial({
        transparent: true,
        depthTest: false,
        depthWrite: false,
        side: THREE.DoubleSide,
        extensions: { derivatives: true },
        vertexShader: `
            attribute vec3 across;
            attribute vec2 fault;
            varying vec2 coords;
            varying float horizon;
            void main() {
                coords = fault;
                horizon = dot(position, cameraPosition) - 1.0;
                // Keep the ribbon narrow at wide zoom, where jagged ridges would stack its glow.
                float span = min(0.02, length(cameraPosition - position) * 0.015);
                vec3 edge = normalize(position + across * span);
                gl_Position = projectionMatrix * modelViewMatrix * vec4(edge, 1.0);
            }
        `,
        fragmentShader: `
            varying vec2 coords;
            varying float horizon;
            void main() {
                float closeUp = 1.0 - smoothstep(1.3, 2.8, length(cameraPosition));
                float d = abs(coords.x);
                float pixel = clamp(fwidth(coords.x), 0.012, 0.4);
                float core = 1.0 - smoothstep(0.0, 1.1 * pixel, d);
                float phase = coords.y * 860.0;
                float rays = pow(0.5 + 0.5 * sin(phase + 1.7 * sin(phase * 0.37)), 4.0);
                rays *= 1.0 - smoothstep(2.0, 5.0, fwidth(phase));
                float glow = 0.48 * exp(-6.0 * d) + 0.32 * rays * pow(1.0 - min(d, 1.0), 2.0);
                vec3 color = mix(vec3(0.60, 0.15, 0.12), vec3(0.78, 0.35, 0.27), core);
                float opacity = mix(glow * mix(0.4, 0.75, closeUp), mix(0.56, 0.72, closeUp), core)
                    * smoothstep(0.0, 0.035, horizon);
                gl_FragColor = vec4(color, opacity);
            }
        `,
    })
    const boundaries = new THREE.Mesh(geometry, material)
    boundaries.name = 'plate-boundaries'
    boundaries.renderOrder = -2
    return boundaries
}

// Packed relief channels: elevation in 64 m steps, directional hillshade, land mask.
export function createAtlas(vertexTextures) {
    const loader = new THREE.TextureLoader()
    const relief = loader.load(new URL('../assets/relief.png', import.meta.url).href)
    const coast = { value: relief }
    loader.load(new URL('../assets/land.png', import.meta.url).href, texture => {
        coast.value = texture
    })
    const material = new THREE.ShaderMaterial({
        defines: vertexTextures ? { TERRAIN: 1 } : {},
        uniforms: {
            relief: { value: relief },
            coast,
            terrain: { value: 1 },
        },
        extensions: { derivatives: true },
        vertexShader: `
            uniform sampler2D relief;
            uniform float terrain;
            varying vec2 coords;
            varying float facing;

            void main() {
                coords = uv;
                facing = dot(normal, normalize(cameraPosition - position));
                vec3 surface = position;
                #ifdef TERRAIN
                    float closeUp = 1.0 - smoothstep(1.2, 3.4, length(cameraPosition));
                    float height = texture2D(relief, uv).r - 128.0 / 255.0;
                    surface += normal * max(height, 0.0) * 0.004 * closeUp * terrain;
                #endif
                gl_Position = projectionMatrix * modelViewMatrix * vec4(surface, 1.0);
            }
        `,
        fragmentShader: `
            uniform sampler2D relief;
            uniform sampler2D coast;
            uniform float terrain;
            varying vec2 coords;
            varying float facing;

            float contour(float level) {
                float width = max(fwidth(level), 0.001);
                float edge = abs(fract(level + 0.5) - 0.5);
                return (1.0 - smoothstep(0.0, width, edge)) * (1.0 - smoothstep(0.22, 0.6, width));
            }

            void main() {
                vec3 data = texture2D(relief, coords).rgb;
                float height = data.r * 255.0 - 128.0;
                float detail = 1.0 - smoothstep(1.5, 3.3, length(cameraPosition));
                float mask = texture2D(coast, coords).b;
                float width = clamp(fwidth(mask), 0.035, 0.35);
                float land = smoothstep(0.50 - width, 0.50 + width, mask);
                vec3 sea = mix(vec3(0.018, 0.063, 0.135), vec3(0.031, 0.137, 0.223),
                               smoothstep(-85.0, 0.0, height));
                vec3 ground = mix(vec3(0.19, 0.36, 0.38), vec3(0.32, 0.49, 0.49),
                                  smoothstep(0.0, 68.0, height));
                vec3 color = mix(sea, ground, land);
                color += vec3(0.07, 0.13, 0.13) * (1.0 - smoothstep(0.0, width * 1.7, abs(mask - 0.5)));
                float lines = contour(height / 22.0 + 0.25);
                color += terrain * ((data.g - 0.502) * (0.078 + 0.10 * detail)
                         + lines * (0.019 + 0.016 * detail));
                float rim = 1.0 - clamp(facing, 0.0, 1.0);
                color += vec3(0.12, 0.33, 0.61) * pow(rim, 5.0);
                color += vec3(0.34, 0.59, 0.72) * pow(rim, 24.0);
                gl_FragColor = vec4(color, 1.0);
            }
        `,
    })
    const earth = new THREE.Mesh(new THREE.SphereGeometry(1, 256, 128), material)
    // Use the distance between the viewing ray and the centre of Earth
    // to keep the atmospheric glow aligned through zoom and rotation.
    const atmosphere = new THREE.Mesh(new THREE.SphereGeometry(1.12, 96, 64), new THREE.ShaderMaterial({
        side: THREE.BackSide,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        vertexShader: `
            varying vec3 ray;
            void main() {
                ray = position - cameraPosition;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }
        `,
        fragmentShader: `
            varying vec3 ray;
            void main() {
                float altitude = max(0.0, length(cross(normalize(ray), cameraPosition)) - 1.0);
                float glow = 0.46 * exp(-altitude * 130.0) + 0.24 * exp(-altitude * 32.0);
                gl_FragColor = vec4(0.22, 0.60, 1.0, glow);
            }
        `,
    }))
    atmosphere.renderOrder = -3
    earth.add(atmosphere)
    return earth
}
