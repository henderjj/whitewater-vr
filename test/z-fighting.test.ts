import { type BufferGeometry, Mesh, MeshLambertMaterial, type Object3D, Vector3 } from '@iwsdk/core';
import { describe, expect, it } from 'vitest';
import * as avatar from '../src/scene-assets/avatar.scene-asset.js';
import * as canoe from '../src/scene-assets/canoe.scene-asset.js';
import { createGatePoles } from '../src/scene-assets/river-props.js';
import { createRiverScenery } from '../src/scene-assets/river-scenery.js';
import { River } from '../src/sim/river.js';
import { RIVERS } from '../src/sim/rivers.js';
import { coplanarOverlaps, describeOverlaps, trianglesOf } from './support/coplanar.js';

/**
 * Z-fighting: two differently coloured faces facing the same way, in (nearly)
 * the same plane and overlapping, flicker through each other in the headset
 * as the head moves (in earlier games, a crate's edges,
 * a hatch's edges and a jetty's root all did). Keep faces like that at least this
 * far apart: 3 mm in and around the canoe (seen from 0.3 to 3 m), 8 mm out in
 * the world (seen from 5 m and further). Docs: docs/testing.md#z-fighting.
 */
const NEAR_GAP = 0.003;
const WORLD_GAP = 0.008;

const material = new MeshLambertMaterial({ vertexColors: true });
function mesh(geometry: BufferGeometry, name: string): Mesh {
  const m = new Mesh(geometry, material);
  m.name = name;
  return m;
}

function expectNone(objects: Object3D[], gap: number, ignore?: (at: Vector3, n: Vector3) => boolean): void {
  const found = coplanarOverlaps(
    objects.flatMap((o) => trianglesOf(o)),
    gap,
    2e-5,
    ignore,
  );
  expect(found.length, `faces sharing a plane:\n${describeOverlaps(found)}`).toBe(0);
}

describe('no faces that flicker through each other (z-fighting)', () => {
  // Add every new model here: static scenery with what stands on it, and
  // each moving prop in each of the poses it is drawn in.
  it('on the canoe and what is in it', () => {
    expectNone([canoe.createCanoe(0xb23a2c)], NEAR_GAP);
    for (const prop of [canoe.createPaddleMesh(0x2f6db3), canoe.createBailer(), canoe.createPack()]) {
      expectNone([prop], NEAR_GAP);
    }
  });

  it('on the gate poles', () => {
    for (const floating of [true, false]) {
      const { bands, whites } = createGatePoles(1, floating);
      expectNone([mesh(bands.geometry, 'bands'), mesh(whites.geometry, 'whites')], WORLD_GAP);
    }
  });

  it.each(RIVERS.map((r) => [r.id, r] as const))('on the banks of %s', (_id, spec) => {
    // Seams between the ground's own triangles are edge to edge, and shades of one colour hardly show.
    expectNone([createRiverScenery(new River(spec)).group], WORLD_GAP);
  });

  it('on the crew', () => {
    for (const index of [0, 1]) {
      expectNone([avatar.createAvatarHead(index)], NEAR_GAP);
      expectNone([avatar.createAvatarTorso(index)], NEAR_GAP);
      expectNone([avatar.createAvatarLegs()], NEAR_GAP);
      for (const side of ['left', 'right'] as const) expectNone([avatar.createAvatarHand(index, side).mesh], NEAR_GAP);
    }
  });

  it('catches two boxes painted different colours sharing a face', async () => {
    const { BoxGeometry } = await import('@iwsdk/core');
    const { mergeParts } = await import('../src/scene-assets/lowpoly.js');
    const flush = mesh(
      mergeParts([
        { geometry: new BoxGeometry(1, 0.1, 1), color: 0x804020, position: [0, -0.05, 0] },
        { geometry: new BoxGeometry(0.2, 0.1, 0.2), color: 0x202020, position: [0, -0.05, 0] },
      ]),
      'flush',
    );
    expect(coplanarOverlaps(trianglesOf(flush), NEAR_GAP).length).toBeGreaterThan(0);
    const proud = mesh(
      mergeParts([
        { geometry: new BoxGeometry(1, 0.1, 1), color: 0x804020, position: [0, -0.05, 0] },
        { geometry: new BoxGeometry(0.2, 0.108, 0.2), color: 0x202020, position: [0, -0.05, 0] },
      ]),
      'proud',
    );
    expect(coplanarOverlaps(trianglesOf(proud), NEAR_GAP).length).toBe(0);
  });
});
