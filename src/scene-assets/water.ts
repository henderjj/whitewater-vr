import {
  BufferAttribute,
  BufferGeometry,
  Color,
  DataTexture,
  Group,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  RepeatWrapping,
  RGBAFormat,
  ShaderMaterial,
  Vector3,
} from '@iwsdk/core';
import { rng } from '../sim/random.js';
import { createWater, type River } from '../sim/river.js';

/**
 * The river's surface: one opaque sheet per fifty metres, shaped and
 * coloured from the same samples that push the canoe (River.sampleAt). Each
 * corner carries the current and the foam there; the shader slides the foam
 * pattern along with the current, so the drawn water goes where the real
 * current goes. Drawn after the canoe, whose lid (canoe.scene-asset.ts)
 * keeps it out of the hull.
 */

const CHUNK = 50;
const ROW = 0.7;
const COLS = 26;
const SIZE = 128;

/** Drawn after everything solid, and after the canoe's lid. */
export const LID_ORDER = 5;
export const WATER_ORDER = 6;

/** The pattern: red, lacy foam (the edges of cells); green, soft ripples. Tiles, and is the same every time. */
export function createWaterPattern(): DataTexture {
  const data = new Uint8Array(SIZE * SIZE * 4);
  const cells = (count: number, seed: number) => {
    const random = rng(seed);
    const pts = Array.from({ length: count * count }, () => [random(), random()]);
    return (u: number, v: number): [number, number] => {
      const x = u * count;
      const y = v * count;
      let a = 9;
      let b = 9;
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const cx = Math.floor(x) + i;
          const cy = Math.floor(y) + j;
          const p = pts[(((cy % count) + count) % count) * count + (((cx % count) + count) % count)];
          const d = Math.hypot(cx + p[0] - x, cy + p[1] - y);
          if (d < a) {
            b = a;
            a = d;
          } else if (d < b) b = d;
        }
      }
      return [a, b];
    };
  };
  const big = cells(7, 11);
  const small = cells(15, 23);
  const ripple = cells(9, 37);
  for (let j = 0; j < SIZE; j++) {
    for (let i = 0; i < SIZE; i++) {
      const u = i / SIZE;
      const v = j / SIZE;
      const [a1, b1] = big(u, v);
      const [a2, b2] = small(u, v);
      const lace = Math.max(1 - (b1 - a1) * 2.6, (1 - (b2 - a2) * 2.6) * 0.72);
      const [r1] = ripple(u, v);
      const k = (j * SIZE + i) * 4;
      data[k] = Math.round(255 * Math.min(1, Math.max(0, lace)));
      data[k + 1] = Math.round(255 * Math.min(1, r1));
      data[k + 2] = Math.round(255 * Math.min(1, a2));
      data[k + 3] = 255;
    }
  }
  const texture = new DataTexture(data, SIZE, SIZE, RGBAFormat);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

const vertexShader = /* glsl */ `
  attribute vec2 flow;
  attribute vec2 look;
  uniform float uTime;
  varying vec2 vFlow;
  varying vec2 vLook;
  varying vec3 vPlace;
  varying vec3 vFromEye;
  void main() {
    vec3 p = position;
    float lively = 0.010 + 0.05 * look.x + 0.010 * length(flow);
    // Whole turns in ten minutes, when the time starts again (CanoeSim.time).
    p.y += lively * (sin(p.x * 1.7 + uTime * 1.9059) + sin(p.z * 2.1 - uTime * 1.6022 + p.x) + 0.7 * sin(p.x * 3.9 - p.z * 3.1 + uTime * 2.3038));
    vFlow = flow;
    vLook = look;
    vPlace = p;
    vec4 seen = modelViewMatrix * vec4(p, 1.0);
    // From the eye to here along the river's own axes, so nothing about the light turns with the head.
    // (The river is only turned and moved, so the turn undoes itself by its transpose.)
    vFromEye = seen.xyz * mat3(modelViewMatrix);
    gl_Position = projectionMatrix * seen;
  }`;

const fragmentShader = /* glsl */ `
  uniform sampler2D uPattern;
  uniform float uTime;
  uniform vec3 uDeep;
  uniform vec3 uShallow;
  uniform vec3 uSky;
  uniform vec3 uFoam;
  uniform vec3 uFog;
  uniform vec2 uFogRange;
  uniform vec3 uSun;
  varying vec2 vFlow;
  varying vec2 vLook;
  varying vec3 vPlace;
  varying vec3 vFromEye;
  void main() {
    // Two copies of the pattern carried by the current, one fading in as the other wears out.
    float t0 = fract(uTime * 0.4);
    float t1 = fract(uTime * 0.4 + 0.5);
    vec2 at = vPlace.xz * 0.2;
    vec2 go = vFlow * 0.2 * 2.5;
    vec3 a = texture2D(uPattern, at - go * t0).rgb;
    vec3 b = texture2D(uPattern, at - go * t1 + vec2(0.37, 0.61)).rgb;
    vec3 n = mix(a, b, abs(1.0 - 2.0 * t0));
    float speed = length(vFlow);

    // Flat facets catch the light, like the rocks and hills.
    // Measured from the eye: far down the river a float can't hold the tiny steps between pixels of vPlace.
    vec3 facet = normalize(cross(dFdx(vFromEye), dFdy(vFromEye)));
    if (facet.y < 0.0) facet = -facet;
    // The real slopes are slight: draw them steeper than they are, less so far off, where they would only sparkle.
    float away = length(vFromEye);
    float bold = 7.0 / (1.0 + away * 0.05);
    facet = normalize(vec3(facet.x * bold, facet.y, facet.z * bold));
    float lit = 0.5 + 0.5 * dot(facet, uSun);

    // Sky in the water where it is seen at a low angle: how far below the eye, whichever way the head tilts.
    float graze = 1.0 - clamp(abs(vFromEye.y) / max(away, 0.001) * 1.5, 0.0, 1.0);
    vec3 water = mix(uDeep, uShallow, vLook.y);
    water *= 0.52 + 0.66 * lit;
    // Ripples, and paler threads where it runs fast.
    float calm = 1.0 / (1.0 + away * 0.03);
    water += (n.g - 0.42) * (0.10 + 0.05 * min(speed, 3.0)) * calm;
    water += vec3(0.75, 0.95, 1.0) * smoothstep(0.62, 0.98, n.r) * (0.03 + 0.05 * min(speed, 3.0)) * calm;
    water = mix(water, uSky, graze * graze * 0.55);
    // A few bright glints.
    water += vec3(smoothstep(0.80, 0.95, n.g) * 0.22 * calm);

    float cover = vLook.x;
    float edge = 1.02 - cover * 1.08;
    float foam = smoothstep(edge, edge + 0.16, n.r * 0.92 + n.b * 0.08);
    // Under the thickest foam the water itself is milky.
    water = mix(water, uFoam * 0.86, smoothstep(0.45, 1.0, cover) * 0.6);
    // Froth has body: bright tops, blue hollows.
    vec3 froth = mix(vec3(0.62, 0.80, 0.86), uFoam, smoothstep(0.1, 0.75, n.r * 0.7 + n.g * 0.5)) * (0.72 + 0.34 * lit);
    vec3 color = mix(water, froth, foam);

    float haze = clamp((away - uFogRange.x) / (uFogRange.y - uFogRange.x), 0.0, 1.0);
    color = mix(color, uFog, haze * haze);
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }`;

export interface WaterLook {
  deep: number;
  shallow: number;
  sky: number;
  foam: number;
  fog: number;
  fogNear: number;
  fogFar: number;
  sun: Vector3;
}

export function createWaterMaterial(pattern: DataTexture, look: WaterLook): ShaderMaterial {
  return new ShaderMaterial({
    vertexShader,
    fragmentShader,
    uniforms: {
      uPattern: { value: pattern },
      uTime: { value: 0 },
      uDeep: { value: new Color(look.deep) },
      uShallow: { value: new Color(look.shallow) },
      uSky: { value: new Color(look.sky) },
      uFoam: { value: new Color(look.foam) },
      uFog: { value: new Color(look.fog) },
      uFogRange: { value: [look.fogNear, look.fogFar] },
      uSun: { value: look.sun },
    },
  });
}

export interface WaterSurface {
  group: Group;
  triangles: number;
  dispose(): void;
}

/** The surface of `river`, in the river's own space. */
export function createWaterSurface(river: River, material: ShaderMaterial): WaterSurface {
  const group = new Group();
  group.name = 'Water';
  const geometries: BufferGeometry[] = [];
  const w = createWater();
  const p = { x: 0, z: 0 };
  let triangles = 0;
  const lake = river.spec.lake === true;
  const row = lake ? 2.2 : ROW;
  const cols = lake ? 34 : COLS;
  for (let from = 0; from < river.length; from += CHUNK) {
    const to = Math.min(river.length, from + CHUNK);
    const rows = Math.max(1, Math.round((to - from) / row));
    const count = (rows + 1) * (cols + 1);
    const position = new Float32Array(count * 3);
    const flow = new Float32Array(count * 2);
    const look = new Float32Array(count * 2);
    for (let r = 0; r <= rows; r++) {
      const s = from + ((to - from) * r) / rows;
      const half = river.halfAt(s);
      const out = half + (lake ? 3 : 1.3);
      for (let c = 0; c <= cols; c++) {
        const k = r * (cols + 1) + c;
        const n = ((c / cols) * 2 - 1) * out;
        river.toWorld(s, n, p);
        river.sampleAt(s, n, w);
        position[k * 3] = p.x;
        position[k * 3 + 1] = w.y;
        position[k * 3 + 2] = p.z;
        flow[k * 2] = w.vx;
        flow[k * 2 + 1] = w.vz;
        look[k * 2] = w.foam;
        const shallow = Math.min(1, Math.max(0, 1 - (half - Math.abs(n)) / Math.min(5, half * 0.6)));
        look[k * 2 + 1] = Math.min(1, shallow * shallow + w.eddy * 0.35 + w.rough * 0.25);
      }
    }
    const index = new Uint32Array(rows * cols * 6);
    let i = 0;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const a = r * (cols + 1) + c;
        const b = a + cols + 1;
        // Alternate the diagonal so the facets don't all lean one way.
        if ((r + c) % 2) {
          index.set([a, a + 1, b, a + 1, b + 1, b], i);
        } else {
          index.set([a, a + 1, b + 1, a, b + 1, b], i);
        }
        i += 6;
      }
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute('position', new BufferAttribute(position, 3));
    geometry.setAttribute('flow', new BufferAttribute(flow, 2));
    geometry.setAttribute('look', new BufferAttribute(look, 2));
    geometry.setIndex(new BufferAttribute(index, 1));
    geometry.computeBoundingSphere();
    geometries.push(geometry);
    const mesh = new Mesh(geometry, material);
    mesh.name = `Water ${geometries.length}`;
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = WATER_ORDER;
    group.add(mesh);
    triangles += index.length / 3;
  }
  for (const end of [-1, 1] as const) {
    const geometry = endPool(river, end, cols / 2, row, lake ? 3 : 1.3);
    geometries.push(geometry);
    const mesh = new Mesh(geometry, material);
    mesh.name = end < 0 ? 'Water at the start' : 'Water at the end';
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = WATER_ORDER;
    group.add(mesh);
    triangles += geometry.index!.count / 3;
  }
  return {
    group,
    triangles,
    dispose() {
      for (const g of geometries) g.dispose();
    },
  };
}

/**
 * The half round of still water past either end (River.outBy), in rings that
 * meet the last row of the sheet corner for corner. `end` is -1 for the start.
 */
function endPool(river: River, end: -1 | 1, rings: number, row: number, over: number): BufferGeometry {
  const from = end < 0 ? 0 : river.length;
  const half = river.halfAt(from);
  const out = half + over;
  const turns = Math.ceil((Math.PI * out) / row);
  const count = (turns + 1) * (rings + 1);
  const position = new Float32Array(count * 3);
  const flow = new Float32Array(count * 2);
  const look = new Float32Array(count * 2);
  const index: number[] = [];
  const w = createWater();
  const p = { x: 0, z: 0 };
  for (let t = 0; t <= turns; t++) {
    const angle = (Math.PI * t) / turns;
    for (let r = 0; r <= rings; r++) {
      const k = t * (rings + 1) + r;
      const d = (out * r) / rings;
      const s = from + end * Math.sin(angle) * d;
      const n = Math.cos(angle) * d;
      river.toWorld(s, n, p);
      river.sampleAt(s, n, w);
      position[k * 3] = p.x;
      position[k * 3 + 1] = w.y;
      position[k * 3 + 2] = p.z;
      flow[k * 2] = w.vx;
      flow[k * 2 + 1] = w.vz;
      look[k * 2] = w.foam;
      const shallow = Math.min(1, Math.max(0, 1 - (half - d) / Math.min(5, half * 0.6)));
      look[k * 2 + 1] = Math.min(1, shallow * shallow + w.eddy * 0.35 + w.rough * 0.25);
      if (t === turns || r === rings) continue;
      const next = k + rings + 1;
      // Facing up at either end; the innermost ring comes to a point.
      const [a, b] = end > 0 ? [k + 1, next + 1] : [next + 1, k + 1];
      index.push(k, a, b);
      if (r > 0) index.push(...(end > 0 ? [k, next + 1, next] : [k, next, next + 1]));
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(position, 3));
  geometry.setAttribute('flow', new BufferAttribute(flow, 2));
  geometry.setAttribute('look', new BufferAttribute(look, 2));
  geometry.setIndex(index);
  geometry.computeBoundingSphere();
  return geometry;
}
