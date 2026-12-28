import { CanvasTexture, createSystem, Mesh, MeshBasicMaterial, PlaneGeometry, SRGBColorSpace, VisibilityState } from '@iwsdk/core';
import { game } from '../game-state.js';
import { crewPresence } from '../net/crew-presence.js';
import { settings } from '../settings.js';
import { gunwaleHeight, SEAT_Z, type Seat, SEATS } from '../sim/canoe.js';
import { frameDelta } from '../sim/frame-clock.js';
import { clockText, type RunResult } from '../sim/run.js';
import { EdgeWatch, Lessons, tipFor, type TipState } from '../sim/tips.js';
import { drawSignBackground, FloatingSign } from './floating-sign.js';
import { netLink } from './net-system.js';
import { paddling } from './paddle-system.js';

const MEDAL_NAMES: Readonly<Record<RunResult['medal'], string>> = {
  gold: 'Gold',
  silver: 'Silver',
  bronze: 'Bronze',
  none: 'No medal this time',
};
const MEDAL_COLORS: Readonly<Record<RunResult['medal'], string>> = {
  gold: '#f2c14e',
  silver: '#d5dce3',
  bronze: '#d0905a',
  none: '#9aa3ab',
};
/** A tip must have been wanted this long before it shows, s: most troubles pass by themselves. */
const TIP_DELAY = 0.7;

/**
 * What the players read while they play: a small slate on the thwart in
 * front of each seat with the clock and gates; a tip in front of the player
 * when there is something to do about it (Settings can turn those off);
 * and the result at the take-out.
 */
export class SignsSystem extends createSystem({}) {
  private slate!: { ctx: CanvasRenderingContext2D; texture: CanvasTexture; meshes: Record<Seat, Mesh> };
  private shown = '';
  private tip!: FloatingSign;
  private tipText = '';
  private tipWanted = '';
  private tipFor = 0;
  private lastTip = '';
  private result!: FloatingSign;
  private resultShown: RunResult | null = null;
  private readonly lessons = new Lessons();
  private readonly edge = new EdgeWatch();
  private gen = -1;
  private readonly state: TipState = {
    sim: game.sim,
    mine: 'bow',
    phase: 'ready',
    moored: true,
    lake: false,
    keys: false,
    solo: true,
    mate: 'look',
    edgeOn: false,
  };

  init(): void {
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 128;
    const texture = new CanvasTexture(canvas);
    texture.colorSpace = SRGBColorSpace;
    const material = new MeshBasicMaterial({ map: texture });
    const meshes = {} as Record<Seat, Mesh>;
    for (const seat of SEATS) {
      const mesh = new Mesh(new PlaneGeometry(0.26, 0.13), material);
      mesh.name = `Slate ${seat}`;
      // On the thwart ahead of the stern paddler, and on the bow deck.
      const z = seat === 'bow' ? -2.06 : SEAT_Z.stern - 0.82;
      mesh.position.set(0, gunwaleHeight(z) + 0.055, z);
      mesh.rotation.x = -0.72;
      this.world.createTransformEntity(mesh);
      meshes[seat] = mesh;
    }
    this.slate = { ctx: canvas.getContext('2d')!, texture, meshes };
    this.tip = new FloatingSign('Tip', 1.15, [768, 160], 2.0, -0.42, 2.5);
    this.world.createTransformEntity(this.tip.mesh);
    this.result = new FloatingSign('Result', 1.3, [768, 512], 2.1, -0.12, 1.5);
    this.world.createTransformEntity(this.result.mesh);
    const self = this;
    (window as unknown as { __signs: unknown }).__signs = {
      get tip() {
        return self.tip.visible ? self.tipText : '';
      },
      get lastTip() {
        return self.lastTip;
      },
      get slate() {
        return self.shown;
      },
      get result() {
        return self.result.visible;
      },
      get lesson() {
        return self.lessons.current;
      },
    };
  }

  update(iwsdkDelta: number, time: number): void {
    const delta = frameDelta(iwsdkDelta, time);
    const dt = Math.min(delta, 0.25);
    if (this.gen !== game.gen) {
      this.gen = game.gen;
      this.lessons.reset();
    }
    const immersive = this.world.visibilityState.peek() !== VisibilityState.NonImmersive;
    const head = immersive ? this.player.head : this.camera;
    const playing = !game.holding && !game.menuOpen;
    this.drawSlate();
    this.showTip(playing, dt);
    if (this.tip.visible) this.tip.follow(head, dt);
    const { result } = game;
    if (result !== this.resultShown) {
      this.resultShown = result;
      if (result) this.drawResult(result);
    }
    this.result.setVisible(result !== null && playing);
    if (this.result.visible) this.result.follow(head, dt);
  }

  /** Redrawn only when something on it changes: once a second while the clock runs. */
  private drawSlate(): void {
    const { run, best, river } = game;
    const penalty = run.capsizes * 15 + run.gatesMissed * 5;
    const text = `${clockText(run.clock)}|${run.gatesClear}/${river.spec.gates.length}|${run.packsAboard}/${river.spec.packs.length}|${penalty}|${best ? clockText(best.total) : ''}`;
    if (text === this.shown) return;
    this.shown = text;
    const { ctx, texture } = this.slate;
    ctx.fillStyle = '#26302f';
    ctx.fillRect(0, 0, 256, 128);
    ctx.strokeStyle = '#b98a54';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, 248, 120);
    ctx.fillStyle = '#f4efe2';
    ctx.textAlign = 'center';
    ctx.font = 'bold 56px sans-serif';
    ctx.fillText(clockText(run.clock), penalty ? 92 : 128, 62);
    if (penalty) {
      ctx.fillStyle = '#f0946c';
      ctx.font = 'bold 30px sans-serif';
      ctx.fillText(`+${penalty}`, 206, 58);
    }
    ctx.font = '24px sans-serif';
    ctx.fillStyle = '#c9d6cf';
    ctx.fillText(`Gates ${run.gatesClear}/${river.spec.gates.length}   Bags ${run.packsAboard}/${river.spec.packs.length}`, 128, 102);
    texture.needsUpdate = true;
  }

  private showTip(playing: boolean, dt: number): void {
    const { sim, run, river } = game;
    const s = this.state;
    s.sim = sim;
    s.mine = game.mySeat;
    s.phase = run.phase;
    s.moored = game.moored;
    s.lake = river.spec.lake === true;
    s.keys = paddling.scripted;
    s.solo = !netLink.connected;
    s.mate = settings.mate;
    const blade = sim.crew[game.mySeat].blade;
    this.lessons.watch(blade.kind, blade.strength, dt);
    this.edge.watch(blade.kind, blade.bite, dt);
    s.edgeOn = this.edge.on;
    const quiet = !playing || crewPresence.paused || !settings.tips || game.darkness > 0.5;
    const want = quiet ? '' : tipFor(s, this.lessons);
    if (want !== this.tipWanted) {
      this.tipWanted = want;
      this.tipFor = 0;
    }
    this.tipFor += dt;
    if (want === '') {
      this.tip.setVisible(false);
      this.tipText = '';
    } else if (want !== this.tipText && this.tipFor > TIP_DELAY) {
      this.tipText = want;
      this.lastTip = want;
      this.drawTip(want);
      this.tip.setVisible(true);
    }
  }

  private drawTip(text: string): void {
    const { ctx, width, height } = this.tip;
    drawSignBackground(ctx, width, height);
    ctx.fillStyle = '#f4ead8';
    ctx.textAlign = 'center';
    ctx.font = '36px sans-serif';
    const lines = wrap(ctx, text, width - 70);
    lines.forEach((line, i) => ctx.fillText(line, width / 2, height / 2 + 13 + (i - (lines.length - 1) / 2) * 46));
    this.tip.refresh();
  }

  private drawResult(r: RunResult): void {
    const { ctx, width, height } = this.result;
    const { best, newBest, river, config } = game;
    drawSignBackground(ctx, width, height);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#f4ead8';
    ctx.font = 'bold 40px sans-serif';
    ctx.fillText(`${river.spec.name}, ${config.level} water`, width / 2, 62);
    ctx.fillStyle = MEDAL_COLORS[r.medal];
    ctx.font = 'bold 92px sans-serif';
    ctx.fillText(clockText(r.total), width / 2, 168);
    ctx.font = 'bold 40px sans-serif';
    ctx.fillText(MEDAL_NAMES[r.medal], width / 2, 224);
    ctx.fillStyle = '#d9cfbb';
    ctx.font = '30px sans-serif';
    ctx.fillText(`${clockText(r.seconds)} on the water`, width / 2, 284);
    ctx.fillText(`Gates ${r.gates} of ${r.gatesTotal}   Bags ${r.packs} of ${r.packsTotal}   Capsizes ${r.capsizes}`, width / 2, 326);
    ctx.fillStyle = '#f2c14e';
    ctx.fillText(newBest ? 'Your best run yet. Race its ghost next time.' : best ? `Best: ${clockText(best.total)}` : '', width / 2, 382);
    ctx.fillStyle = '#d9cfbb';
    ctx.fillText(
      paddling.scripted ? 'Press M to run it again or pick another river' : 'Press Y to run it again or pick another river',
      width / 2,
      452,
    );
    this.result.refresh();
  }
}

/** Break `text` into lines no wider than `most` pixels. */
function wrap(ctx: CanvasRenderingContext2D, text: string, most: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    const next = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(next).width > most) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}
