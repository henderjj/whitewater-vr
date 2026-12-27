/**
 * Splashes asked for this frame, canoe space: whoever makes one says where
 * and how big; RiverViewSystem throws the drops and SoundSystem makes the
 * noise. A fixed list, so asking allocates nothing.
 */
const MOST = 12;

export interface Splash {
  x: number;
  z: number;
  /** 0 a drip to 1 a big one. */
  size: number;
}

export const splashes: { count: number; readonly list: Splash[] } = {
  count: 0,
  list: Array.from({ length: MOST }, () => ({ x: 0, z: 0, size: 0 })),
};

export function splashAt(x: number, z: number, size: number): void {
  if (splashes.count >= MOST) return;
  const s = splashes.list[splashes.count++];
  s.x = x;
  s.z = z;
  s.size = size;
}
