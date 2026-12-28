import type { Mesh } from '@iwsdk/core';
import { describe, expect, it } from 'vitest';
import * as avatar from '../src/scene-assets/avatar.scene-asset.js';
import * as canoe from '../src/scene-assets/canoe.scene-asset.js';
import { handGeometry } from '../src/scene-assets/hand.scene-asset.js';
import { MeshWriter } from '../src/scene-assets/mesh-writer.js';
import { createGatePoles } from '../src/scene-assets/river-props.js';
import { piecesOf } from './support/solid.js';

/**
 * Models are drawn from one side only, so a piece with its faces turned
 * inwards shows its far inside instead of its front, and one with an open
 * end shows the river through it. The first headset run found both, on the
 * paddle and the bailer. Docs: docs/testing.md#inside-out-and-open-models.
 */
describe('models are solid', () => {
  it.each<[string, () => Mesh]>([
    ['the paddle', () => canoe.createPaddleMesh(0x2f6db3)],
    ['the bailer', () => canoe.createBailer()],
  ])('%s has no holes and faces outwards', (_name, make) => {
    const pieces = piecesOf(make().geometry);
    expect(pieces.length).toBeGreaterThan(0);
    for (const piece of pieces) {
      expect(piece.openEdges, `open edges near ${piece.middle.toArray()}`).toBe(0);
      expect(piece.volume, `faces inwards near ${piece.middle.toArray()}`).toBeGreaterThan(0);
    }
  });

  it('logs face outwards whichever way they run, and capped ones are closed', () => {
    for (const [x, y, z] of [
      [1, 0, 0],
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [-0.4, 0.7, -0.5],
    ]) {
      for (const caps of [false, true]) {
        const w = new MeshWriter();
        w.log(0, 0, 0, x, y, z, 0.1, 0.07, 6, 0xffffff, caps);
        const [piece, ...rest] = piecesOf(w.build());
        expect(rest.length).toBe(0);
        expect(piece.volume).toBeGreaterThan(0);
        if (caps) expect(piece.openEdges).toBe(0);
      }
    }
  });

  it('gate poles face outwards', () => {
    const { bands, whites } = createGatePoles(1, false);
    for (const mesh of [bands, whites]) {
      for (const piece of piecesOf(mesh.geometry)) expect(piece.volume).toBeGreaterThan(0);
    }
  });

  // Their necks, helmet shells and the like are open where another part covers them, so only which way they face is checked.
  it('the paddlers face outwards', () => {
    const parts = [
      avatar.createAvatarHead(0).geometry,
      avatar.createAvatarTorso(0).geometry,
      avatar.createAvatarLegs().geometry,
      handGeometry(0x2f6db3, 'left'),
      handGeometry(0x2f6db3, 'right'),
    ];
    parts.forEach((geometry, i) => {
      for (const piece of piecesOf(geometry)) {
        expect(piece.volume, `part ${i}: ${piece.triangles} faces inwards near ${piece.middle.toArray()}`).toBeGreaterThan(-1e-9);
      }
    });
  });
});
