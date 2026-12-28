import { describe, expect, it } from 'vitest';
import { CanoeSim, WATER_FULL } from '../src/sim/canoe-sim.js';
import { River } from '../src/sim/river.js';
import { riverById } from '../src/sim/rivers.js';
import { EdgeWatch, Lessons, LESSONS, TIP_WATER, tipFor, type TipState } from '../src/sim/tips.js';

function state(over: Partial<TipState> = {}): TipState {
  return {
    sim: new CanoeSim(new River(riverById('willow'))),
    mine: 'bow',
    phase: 'running',
    moored: false,
    lake: false,
    keys: false,
    solo: true,
    mate: 'look',
    edgeOn: false,
    ...over,
  };
}

describe('tips', () => {
  it('say nothing when nothing is wrong on the river', () => {
    expect(tipFor(state(), new Lessons())).toBe('');
  });

  it('put a swimmer before a rock, and a rock before water aboard', () => {
    const t = state();
    t.sim.water = TIP_WATER + 10;
    expect(tipFor(t, new Lessons())).toContain('water');
    t.sim.pinned = 0;
    t.sim.pinSide = -1;
    expect(tipFor(t, new Lessons())).toContain('lean left');
    t.sim.overboard = 'stern';
    expect(tipFor(t, new Lessons())).toContain('crewmate is in the water');
    t.sim.overboard = 'bow';
    expect(tipFor(t, new Lessons())).toContain('pulling you in');
  });

  it('say so when strokes keep slipping through edge-on, until one bites', () => {
    const edge = new EdgeWatch();
    edge.watch('forward', 0.1, 0.8);
    expect(edge.on).toBe(false);
    // Slicing it forward again edge-on is how it should be done.
    edge.watch('back', 0.05, 0.6);
    edge.watch('forward', 0.1, 0.8);
    expect(edge.on).toBe(true);
    expect(tipFor(state({ edgeOn: true }), new Lessons())).toContain('edge-on');
    edge.watch('forward', 0.9, 0.7);
    expect(edge.on).toBe(false);
    for (let i = 0; i < 20; i++) edge.watch('back', 0.05, 0.5);
    expect(edge.on).toBe(false);
  });

  it('come well before the canoe swamps', () => {
    expect(TIP_WATER).toBeLessThan(WATER_FULL / 2);
  });

  it('teach the strokes one at a time on the lake, each by doing it', () => {
    const lessons = new Lessons();
    const t = state({ lake: true, keys: true, solo: false });
    for (const lesson of LESSONS) {
      expect(lessons.current).toBe(lesson);
      expect(tipFor(t, lessons)).not.toBe('');
      lessons.watch('rudder', 1, 5);
      expect(lessons.current).toBe(lesson);
      for (let i = 0; i < 20; i++) if (lessons.current === lesson) lessons.watch(lesson, 0.6, 0.1);
    }
    expect(lessons.current).toBe(null);
    expect(tipFor(t, lessons)).toBe('');
  });

  it('say how to steer the computer paddler once the player can go forward, and only when there is one', () => {
    const lessons = new Lessons();
    const t = state({ lake: true });
    expect(tipFor(t, lessons)).toContain('Forward stroke');
    lessons.watch('forward', 0.6, 2);
    expect(tipFor(t, lessons)).toContain('look where you want to go');
    expect(tipFor({ ...t, mate: 'stick' }, lessons)).toContain('push a thumbstick');
    expect(tipFor({ ...t, solo: false }, lessons)).toContain('Turn');
    lessons.watch('forward', 0.6, 5);
    expect(tipFor(t, lessons)).toContain('Turn');
  });
});
