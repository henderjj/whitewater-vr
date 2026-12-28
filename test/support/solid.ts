import { type BufferGeometry, Vector3 } from '@iwsdk/core';
import { cornerKey } from '../../src/scene-assets/lowpoly.js';

/** One connected piece of a mesh. */
export interface Piece {
  triangles: number;
  /** Edges that don't have exactly one face on each side: holes, or faces turned the wrong way. */
  openEdges: number;
  /** Volume, m³: negative when the faces look inwards, so only the far inside is drawn. */
  volume: number;
  middle: Vector3;
}

/** A mesh's connected pieces, corners within 0.1 mm taken as one. */
export function piecesOf(geometry: BufferGeometry): Piece[] {
  const pos = (geometry.index ? geometry.toNonIndexed() : geometry).getAttribute('position');
  const ids = new Map<string, number>();
  const at: Vector3[] = [];
  const parent: number[] = [];
  const find = (i: number): number => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]];
    return i;
  };
  const corner: number[] = [];
  for (let i = 0; i < pos.count; i++) {
    const v = new Vector3().fromBufferAttribute(pos, i);
    const key = cornerKey(v.x, v.y, v.z);
    let id = ids.get(key);
    if (id === undefined) {
      id = at.length;
      ids.set(key, id);
      at.push(v);
      parent.push(id);
    }
    corner.push(id);
  }
  for (let i = 0; i < corner.length; i += 3) {
    parent[find(corner[i])] = find(corner[i + 1]);
    parent[find(corner[i + 1])] = find(corner[i + 2]);
  }
  const groups = new Map<number, number[]>();
  for (let i = 0; i < corner.length; i += 3) {
    const [a, b, c] = [corner[i], corner[i + 1], corner[i + 2]];
    if (a === b || b === c || c === a) continue;
    const root = find(a);
    if (!groups.has(root)) groups.set(root, []);
    groups.get(root)!.push(a, b, c);
  }
  return [...groups.values()].map((list) => {
    const middle = new Vector3();
    for (const id of list) middle.addScaledVector(at[id], 1 / list.length);
    const edges = new Map<string, number>();
    let volume = 0;
    const [p, q, r] = [new Vector3(), new Vector3(), new Vector3()];
    for (let i = 0; i < list.length; i += 3) {
      p.subVectors(at[list[i]], middle);
      q.subVectors(at[list[i + 1]], middle);
      r.subVectors(at[list[i + 2]], middle);
      volume += p.dot(q.cross(r)) / 6;
      for (let k = 0; k < 3; k++) {
        const key = `${list[i + k]}>${list[i + ((k + 1) % 3)]}`;
        edges.set(key, (edges.get(key) ?? 0) + 1);
      }
    }
    let openEdges = 0;
    for (const [key, n] of edges) {
      const [a, b] = key.split('>');
      if (n !== 1 || edges.get(`${b}>${a}`) !== 1) openEdges++;
    }
    return { triangles: list.length / 3, openEdges, volume, middle };
  });
}
