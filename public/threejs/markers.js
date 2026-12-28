import * as THREE from './three.module.js'

export function markerSize(magnitude) {
    if (!Number.isFinite(magnitude) || magnitude < 3) return 7
    return magnitude < 5 ? 11 : 16
}

export function createMarkers(color, pixelRatio) {
    const material = new THREE.ShaderMaterial({
        // The vertex shader hides far-side events. Depth testing would clip
        // the inward edge of visible screen-space discs against the globe.
        depthTest: false,
        depthWrite: false,
        transparent: true,
        uniforms: {
            tint: { value: new THREE.Color(color) },
            scale: { value: pixelRatio },
        },
        vertexShader: `
            attribute float diameter;
            uniform float scale;
            void main() {
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
                gl_PointSize = diameter * scale;
                if (dot(cameraPosition, normalize(position)) <= 1.0) gl_Position.z = 2.0 * gl_Position.w;
            }
        `,
        fragmentShader: `
            uniform vec3 tint;
            void main() {
                float radius = length(gl_PointCoord - 0.5) * 2.0;
                vec3 color = mix(tint, vec3(0.055, 0.085, 0.12), smoothstep(0.70, 0.85, radius));
                gl_FragColor = vec4(color, 1.0 - smoothstep(0.86, 1.0, radius));
            }
        `,
    })
    return new THREE.Points(new THREE.BufferGeometry(), material)
}
