// src/rock.js
// The cave's rock surface. The voxel mesh from Blender is smooth at anything
// under ~15 cm and blobby above that, so the rock is roughed up two ways:
//   - shape: roughenRock() pushes the mesh in and out by up to ~10 cm once,
//     when the cave loads, before the collider and claw decals are built from
//     it, so outlines and torch shadows stop looking melted and everything
//     still matches. Up and down movement is small, so props still sit on floors.
//   - surface: public/assets/cave/rock_detail.png, one tileable texture baked
//     ahead of time (blender/bake_rock_detail.py): R,G the slope of the rock
//     relief (cracks, bedding layers, angular chips, grain), B how deep in a
//     crevice, A wet streaks. It is projected from three sides in world space
//     (no UVs needed) at two sizes so it doesn't visibly repeat.
// All the heavy noise is in the texture, so drawing the rock costs six
// texture reads per pixel.

import * as THREE from 'three';

const DETAIL_URL = '/assets/cave/rock_detail.png';
let detailTex = null;
function detailTexture() {
    if (!detailTex) {
        detailTex = new THREE.TextureLoader().load(DETAIL_URL);
        detailTex.wrapS = detailTex.wrapT = THREE.RepeatWrapping;
        detailTex.colorSpace = THREE.NoColorSpace;     // data, not colour
        detailTex.anisotropy = 4;
    }
    return detailTex;
}

const FRAG = /* glsl */`
uniform sampler2D rDetail;
varying vec3 vRockRest;
varying vec3 vRockN;
float rh(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float rn(vec3 p) {
    vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(mix(rh(i), rh(i + vec3(1,0,0)), f.x), mix(rh(i + vec3(0,1,0)), rh(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(rh(i + vec3(0,0,1)), rh(i + vec3(1,0,1)), f.x), mix(rh(i + vec3(0,1,1)), rh(i + vec3(1,1,1)), f.x), f.y), f.z);
}
vec3 rPert;      // how far to bend the world normal, filled in with the colour
`;

export function rockMaterial(hasColors) {
    const mat = new THREE.MeshStandardMaterial({
        // The baked rock colour from Blender is very dark (wet black rock), so it is lifted here.
        color: hasColors ? new THREE.Color(1.9, 1.9, 1.9) : new THREE.Color(0.05, 0.043, 0.036),
        vertexColors: hasColors,
        roughness: 0.85,
        metalness: 0,
        side: THREE.DoubleSide,
    });
    mat.onBeforeCompile = (shader) => {
        shader.uniforms.rDetail = { value: detailTexture() };
        shader.vertexShader = shader.vertexShader
            .replace('#include <common>', '#include <common>\nvarying vec3 vRockRest;\nvarying vec3 vRockN;')
            .replace('#include <worldpos_vertex>', `#include <worldpos_vertex>
vRockRest = (modelMatrix * vec4(transformed, 1.0)).xyz;
vRockN = normalize(mat3(modelMatrix) * objectNormal);`);
        shader.fragmentShader = shader.fragmentShader
            .replace('#include <common>', '#include <common>\n' + FRAG)
            .replace('#include <color_fragment>', `#include <color_fragment>
// Project the detail texture from the three world axes, blended by which way the rock faces.
vec3 rW = pow(abs(normalize(vRockN)), vec3(4.0)); rW /= rW.x + rW.y + rW.z;
vec3 p = vRockRest;
vec4 aX = texture2D(rDetail, p.zy * 0.5), aY = texture2D(rDetail, p.xz * 0.5), aZ = texture2D(rDetail, p.xy * 0.5);
vec4 bX = texture2D(rDetail, p.zy * 1.37 + 0.31), bY = texture2D(rDetail, p.xz * 1.37 + 0.57), bZ = texture2D(rDetail, p.xy * 1.37 + 0.73);
vec2 nX = aX.rg * 2.0 - 1.0 + (bX.rg * 2.0 - 1.0) * 0.6;
vec2 nY = aY.rg * 2.0 - 1.0 + (bY.rg * 2.0 - 1.0) * 0.6;
vec2 nZ = aZ.rg * 2.0 - 1.0 + (bZ.rg * 2.0 - 1.0) * 0.6;
rPert = rW.x * vec3(0.0, nX.y, nX.x) + rW.y * vec3(nY.x, 0.0, nY.y) + rW.z * vec3(nZ.x, nZ.y, 0.0);
float rCav = clamp(dot(vec3(aX.b, aY.b, aZ.b), rW) * 0.8 + dot(vec3(bX.b, bY.b, bZ.b), rW) * 0.5, 0.0, 1.0);
// Water runs down walls, not across floors and roofs.
float rWet = dot(vec3(aX.a, aY.a, aZ.a), rW) * (1.0 - rW.y);
float rTone = rn(p * 0.6) * 0.65 + rn(p * 1.7) * 0.35;
// Layers alternate between greyer and browner rock.
float rLayer = rn(vec3(p.x * 0.2, floor(p.y * 3.2 + rTone * 2.5), p.z * 0.2));
vec3 rTint = mix(vec3(0.95, 0.92, 0.88), vec3(1.12, 0.98, 0.82), rLayer);
// The baked colours have strong red patches; keep only some of their colour.
diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))), diffuseColor.rgb, 0.45);
diffuseColor.rgb *= rTint * mix(0.6, 1.2, rTone) * mix(1.05, 0.25, rCav) * mix(1.0, 0.6, rWet);`)
            .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = clamp(mix(0.92, 0.3, rWet) - rCav * 0.1, 0.2, 1.0);`)
            .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
{
    vec3 wn = normalize((vec4(normal, 0.0) * viewMatrix).xyz);
    normal = normalize(mat3(viewMatrix) * normalize(wn + rPert));
}`);
    };
    return mat;
}

// Rough up the rock's shape in place: each vertex moves by a smooth 3D noise of
// where it is in the world (so vertices shared by faces move together and the
// mesh never splits), mostly sideways. Then the normals are rebuilt.
// amount 1 for the cave, less for thin things like stalactites.
function hash(x, y, z) { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); }
function vnoise(x, y, z) {
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    let fx = x - ix, fy = y - iy, fz = z - iz;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
    const l = (a, b, t) => a + (b - a) * t;
    return l(l(l(hash(ix, iy, iz), hash(ix + 1, iy, iz), fx), l(hash(ix, iy + 1, iz), hash(ix + 1, iy + 1, iz), fx), fy),
             l(l(hash(ix, iy, iz + 1), hash(ix + 1, iy, iz + 1), fx), l(hash(ix, iy + 1, iz + 1), hash(ix + 1, iy + 1, iz + 1), fx), fy), fz);
}
function fbm(x, y, z) {
    return 0.5 * vnoise(x, y, z) + 0.25 * vnoise(x * 2.03, y * 2.03, z * 2.03)
         + 0.125 * vnoise(x * 4.1, y * 4.1, z * 4.1) + 0.0625 * vnoise(x * 8.3, y * 8.3, z * 8.3);
}
function ridge(x, y, z) {
    let s = 0, a = 0.5;
    for (let i = 0; i < 4; i++) { s += a * (1 - Math.abs(vnoise(x, y, z) * 2 - 1)); x *= 2.07; y *= 2.07; z *= 2.07; a *= 0.5; }
    return s;
}
export function roughenRock(geometry, matrixWorld, amount = 1) {
    const pos = geometry.attributes.position;
    const inv = matrixWorld.clone().invert();
    const v = new THREE.Vector3();
    const AMP = [0.24 * amount, 0.07 * amount, 0.24 * amount];
    for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(matrixWorld);
        const { x, y, z } = v;
        const d = [
            fbm(x * 0.8, y * 0.8, z * 0.8) - 0.5 + (ridge(x * 2.3, y * 2.3, z * 2.3) - 0.45) * 0.35,
            fbm(x * 0.8 + 19, y * 0.8 + 19, z * 0.8 + 19) - 0.5 + (ridge(x * 2.3 + 7, y * 2.3 + 7, z * 2.3 + 7) - 0.45) * 0.35,
            fbm(x * 0.8 + 41, y * 0.8 + 41, z * 0.8 + 41) - 0.5 + (ridge(x * 2.3 + 13, y * 2.3 + 13, z * 2.3 + 13) - 0.45) * 0.35,
        ];
        v.set(x + d[0] * AMP[0], y + d[1] * AMP[1], z + d[2] * AMP[2]).applyMatrix4(inv);
        pos.setXYZ(i, v.x, v.y, v.z);
    }
    pos.needsUpdate = true;
    geometry.computeVertexNormals();
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();
}
