import { type Mesh, Vector3 } from '@iwsdk/core';
import { describe, expect, it } from 'vitest';
import { createAvatarHead, createAvatarLegs, createAvatarTorso, PaddlerFigure } from '../src/scene-assets/avatar.scene-asset.js';
import { SEAT_EYE, SEAT_Z } from '../src/sim/canoe.js';

const bounds = (mesh: Mesh) => {
  mesh.geometry.computeBoundingBox();
  return mesh.geometry.boundingBox!;
};
const triangles = (mesh: Mesh) => mesh.geometry.getAttribute('position').count / 3;

describe('the paddler', () => {
  it('has a head of life size, with the eyes half way up it', () => {
    const { min, max } = bounds(createAvatarHead(0));
    // Chin strap to the helmet's crown, and the helmet's width.
    expect(max.y - min.y).toBeGreaterThan(0.24);
    expect(max.y - min.y).toBeLessThan(0.28);
    expect(max.x - min.x).toBeGreaterThan(0.17);
    expect(max.x - min.x).toBeLessThan(0.21);
    expect(Math.abs(max.y + min.y)).toBeLessThan(0.04);
  });

  it('has unbroken geometry: every normal is a unit vector', () => {
    for (const mesh of [createAvatarHead(0), createAvatarTorso(0), createAvatarLegs()]) {
      const normal = mesh.geometry.getAttribute('normal');
      const n = new Vector3();
      for (let i = 0; i < normal.count; i++) {
        expect(Math.abs(n.fromBufferAttribute(normal, i).length() - 1)).toBeLessThan(1e-3);
      }
    }
  });

  it('repaints in another crew colour just as if made in it', () => {
    const f = new PaddlerFigure(0, 'Test');
    f.setColor(3);
    const colors = (mesh: Mesh) => Array.from(mesh.geometry.getAttribute('color').array);
    expect(colors(f.head)).toEqual(colors(createAvatarHead(3)));
    expect(colors(f.torso)).toEqual(colors(createAvatarTorso(3)));
    expect(colors(f.head)).not.toEqual(colors(createAvatarHead(0)));
  });

  it('stays low-poly', () => {
    const total = new PaddlerFigure(0, 'Test').meshes.reduce((sum, mesh) => sum + triangles(mesh), 0);
    expect(total).toBeLessThan(15000);
  });

  it('runs its sleeves into the gloves, however the gloves are turned', () => {
    const f = new PaddlerFigure(0, 'Test');
    f.head.position.set(0, SEAT_EYE, SEAT_Z.bow);
    f.poseBody(0);
    f.setVisible(true, true, true);
    for (const pitch of [0, 0.9]) {
      for (const side of ['left', 'right'] as const) {
        const hand = f.hands[side].mesh;
        hand.position.set(side === 'left' ? -0.2 : 0.2, 0.7, SEAT_Z.bow - 0.4);
        hand.rotation.set(pitch, 0, 0);
        f.reach();
        const sleeve = f.meshes.find((m) => m.name === `Forearm ${side === 'left' ? 'L' : 'R'}`)!;
        sleeve.updateMatrixWorld(true);
        const end = new Vector3(0, 0, 1).applyMatrix4(sleeve.matrixWorld);
        expect(end.distanceTo(f.hands[side].cuff(new Vector3()))).toBeLessThan(0.001);
      }
    }
  });
});
