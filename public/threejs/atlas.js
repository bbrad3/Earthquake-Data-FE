import * as THREE from './three.module.js'

// Packed relief channels: elevation in 64 m steps, directional hillshade, land mask.
export function createAtlas(vertexTextures) {
    const relief = new THREE.TextureLoader().load(new URL('../assets/relief.png', import.meta.url).href)
    const material = new THREE.ShaderMaterial({
        defines: vertexTextures ? { TERRAIN: 1 } : {},
        uniforms: {
            relief: { value: relief },
            epicenter: { value: new THREE.Vector3() },
            waveTime: { value: -1 },
        },
        extensions: { derivatives: true },
        vertexShader: `
            uniform sampler2D relief;
            varying vec2 coords;
            varying vec3 direction;
            varying float facing;

            void main() {
                coords = uv;
                direction = normal;
                facing = dot(normal, normalize(cameraPosition - position));
                vec3 surface = position;
                #ifdef TERRAIN
                    float closeUp = 1.0 - smoothstep(2.0, 3.4, length(cameraPosition));
                    float height = texture2D(relief, uv).r - 128.0 / 255.0;
                    // Keep peaks below the marker layer at radius 1.012.
                    surface += normal * max(height, 0.0) * 0.02 * closeUp;
                #endif
                gl_Position = projectionMatrix * modelViewMatrix * vec4(surface, 1.0);
            }
        `,
        fragmentShader: `
            uniform sampler2D relief;
            uniform vec3 epicenter;
            uniform float waveTime;
            varying vec2 coords;
            varying vec3 direction;
            varying float facing;

            // Fade out contours that are too dense for the current pixel footprint.
            float contour(float level) {
                float width = max(fwidth(level), 0.001);
                float edge = abs(fract(level + 0.5) - 0.5);
                return (1.0 - smoothstep(0.0, width, edge)) * (1.0 - smoothstep(0.22, 0.6, width));
            }

            void main() {
                vec3 data = texture2D(relief, coords).rgb;
                float height = data.r * 255.0 - 128.0;
                float detail = 1.0 - smoothstep(2.0, 3.7, length(cameraPosition));
                float land = smoothstep(0.36, 0.64, data.b);
                vec3 sea = mix(vec3(0.016, 0.064, 0.135), vec3(0.04, 0.185, 0.255),
                               smoothstep(-90.0, 0.0, height));
                vec3 ground = mix(vec3(0.205, 0.385, 0.395), vec3(0.47, 0.63, 0.60),
                                  smoothstep(0.0, 68.0, height));
                vec3 color = mix(sea, ground, land);
                color += (data.g - 0.502) * (0.17 + 0.24 * detail) * (0.45 + land);
                float lines = contour(height / 16.0 + 0.25) + detail * contour(height / 8.0 + 0.5);
                color += lines * vec3(0.048, 0.082, 0.09);
                color += data.b * (1.0 - data.b) * vec3(0.32, 0.54, 0.6);
                float rim = 1.0 - clamp(facing, 0.0, 1.0);
                color += vec3(0.17, 0.48, 0.72) * pow(rim, 5.0);

                if (waveTime >= 0.0) {
                    // Chord length keeps each wave attached to the sphere across the date line.
                    float distanceToSource = length(normalize(direction) - epicenter);
                    float pixel = max(fwidth(distanceToSource), 0.001);
                    for (int i = 0; i < 3; i++) {
                        float age = waveTime - float(i) * 0.32;
                        float radius = 0.44 * age;
                        float edge = abs(distanceToSource - radius);
                        float fade = smoothstep(0.0, 0.09, age) * (1.0 - smoothstep(0.42, 1.5, age));
                        float line = 1.0 - smoothstep(0.0, pixel * 1.6, edge);
                        float glow = 1.0 - smoothstep(0.0, 0.022, edge);
                        color = mix(color, vec3(1.0, 0.69, 0.27), fade * (0.84 * line + 0.16 * glow));
                    }
                }
                gl_FragColor = vec4(color, 1.0);
            }
        `,
    })
    return new THREE.Mesh(new THREE.SphereGeometry(1, 256, 128), material)
}
