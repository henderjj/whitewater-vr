import { Object3D } from '@iwsdk/core';
import { expect, it } from 'vitest';
import { bailerHome } from '../src/sim/bailer.js';
import { addRider, tiltRiders } from '../src/systems/riders.js';

it('stowed things keep their place in the hull as she tilts, and carried ones stay in the hand', () => {
  const boat = new Object3D();
  const jug = new Object3D();
  const held = new Object3D();
  const rider = addRider(jug);
  addRider(held).aboard = false;
  const home = { x: 0, y: 0, z: 0 };
  bailerHome('bow', home);
  for (const [pitch, roll] of [
    [0, 0],
    [0.05, 0.08],
    [-0.04, -0.06],
  ]) {
    boat.rotation.set(pitch, 0, roll);
    boat.updateMatrixWorld();
    jug.position.set(home.x, home.y, home.z);
    jug.quaternion.identity();
    held.position.set(0.3, 0.8, -1.5);
    tiltRiders(boat);
    const inBoat = boat.worldToLocal(jug.position.clone());
    expect(inBoat.distanceTo(jug.position.clone().set(home.x, home.y, home.z))).toBeLessThan(1e-6);
    expect(jug.quaternion.angleTo(boat.quaternion)).toBeLessThan(1e-6);
    expect(held.position.toArray()).toEqual([0.3, 0.8, -1.5]);
  }
  expect(rider.aboard).toBe(true);
});
