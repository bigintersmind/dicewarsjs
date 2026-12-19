/**
 * Tabletop pieces. Each distinct stack is painted once at high resolution.
 * Changing a count swaps one sprite's texture, without retessellating the board.
 */
import { Container, Sprite, Texture } from 'pixi.js';
import { MAX_DICE } from '../engine/constants.js';
import { CELL_HEIGHT, CELL_WIDTH } from './constants.js';
import { computeCellPositions } from './HexGridRenderer.js';
import { STACK_BOX, STACK_FACE_WIDTH, stackArt, stackHeight, stackWidth } from './stackArt.js';

// At typical phone and desktop sizes the nearest mip level is slightly
// larger than the displayed piece. This keeps small numerals sharp.
const RESOLUTION = 2.5;
const ANCHOR = { x: -STACK_BOX.x / STACK_BOX.width, y: -STACK_BOX.y / STACK_BOX.height };
const hasDice = area => area?.size > 0 && area.owner >= 0 && area.dice > 0;

function paint(canvas, art, count, fontReady) {
  const ctx = canvas.getContext('2d');
  const { x, y, width, height } = STACK_BOX;
  ctx.setTransform(RESOLUTION, 0, 0, RESOLUTION, -x * RESOLUTION, -y * RESOLUTION);
  ctx.clearRect(x, y, width, height);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const layer of art.layers) {
    ctx.save();
    ctx.translate(0, layer.y);
    for (const { d, fill, stroke, width: weight, opacity } of layer.paths) {
      const path = new Path2D(d);
      ctx.globalAlpha = opacity ?? 1;
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill(path);
      }
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = weight ?? 1.7;
        ctx.stroke(path);
      }
    }
    ctx.restore();
  }

  const label = art.label;
  ctx.font = fontReady ? `${label.size}px "Lilita One"` : `bold ${label.size}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.lineWidth = 1.7;
  ctx.fillStyle = label.fill;
  ctx.strokeStyle = label.stroke;
  ctx.strokeText(String(count), label.x, label.y);
  ctx.fillText(String(count), label.x, label.y);
}

export class DiceRenderer {
  constructor(parent) {
    this.container = new Container();
    this.container.sortableChildren = true;
    parent.addChild(this.container);
    this._pieces = new Map();
    this._textures = new Map();
    this._silhouettes = new Map();
    this._displayMode = 'dice';
    this._colorBlindMode = false;
    this._group = null;
    this._scaleX = 1;
    this._scaleY = 1;
    this._fontReady = false;

    // First paint never waits for a font. A late local font replaces only the
    // cached bitmaps, keeping every sprite, transform and selection intact.
    if (typeof document !== 'undefined' && document.fonts?.load) {
      document.fonts.load('23px "Lilita One"', '12345678').then(
        faces => {
          if (!faces.length) return;
          this._fontReady = true;
          for (const { texture, art, count } of this._textures.values()) {
            paint(texture.source.resource, art, count, true);
            texture.source.update();
          }
        },
        error => console.warn('[DiceRenderer] Using the system font for dice counts.', error)
      );
    }
  }

  setColorBlindMode(enabled) {
    this._colorBlindMode = enabled;
  }

  setDiceDisplayMode(mode) {
    this._displayMode = mode === 'number' ? 'number' : 'dice';
  }

  setGroup(ids) {
    if (!ids && !this._group) return;
    this._group = ids ? new Set(ids) : null;
    for (const [id, { sprite }] of this._pieces) {
      sprite.alpha = this._group && !this._group.has(id) ? 0.46 : 1;
    }
  }

  /** Combined map-to-screen scale. Compensate for different X and Y zoom. */
  setScale(x, y = x) {
    if (x <= 0 || y <= 0 || (x === this._scaleX && y === this._scaleY)) return;
    this._scaleX = x;
    this._scaleY = y;
    this._layout();
  }

  /**
   * A tall die can project over water or another land. Hit the visible piece
   * first, ignoring its shadow (35% opacity) and transparent texture padding.
   * Each height has one silhouette across both palettes and every seat.
   */
  hitTest(x, y) {
    for (const [id, { sprite, height }] of this._pieces) {
      const px = Math.floor(((x - sprite.x) / sprite.scale.x - STACK_BOX.x) * RESOLUTION);
      const py = Math.floor(((y - sprite.y) / sprite.scale.y - STACK_BOX.y) * RESOLUTION);
      const canvas = sprite.texture.source.resource;
      if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) continue;
      let alpha = this._silhouettes.get(height);
      if (!alpha) {
        // Read back each shape only on first contact, never in the render loop.
        const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
        alpha = new Uint8Array(canvas.width * canvas.height);
        for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
        this._silhouettes.set(height, alpha);
      }
      if (alpha[py * canvas.width + px] >= 128) return id;
    }
    return 0;
  }

  _texture(owner, count) {
    const key = owner * MAX_DICE + count;
    const cached = this._textures.get(key);
    if (cached) return cached.texture;
    const art = stackArt(count, owner, this._colorBlindMode, this._displayMode === 'number');
    const canvas = document.createElement('canvas');
    canvas.width = STACK_BOX.width * RESOLUTION;
    canvas.height = STACK_BOX.height * RESOLUTION;
    paint(canvas, art, count, this._fontReady);
    // Skip Pixi's global cache. This renderer owns at most eight stacks per
    // seat, and can release them all on a preference change or teardown.
    const texture = Texture.from(
      {
        resource: canvas,
        resolution: RESOLUTION,
        autoGenerateMipmaps: true,
        mipmapFilter: 'nearest',
      },
      true
    );
    this._textures.set(key, { texture, art, count });
    return texture;
  }

  _clearTextures() {
    for (const { texture } of this._textures.values()) texture.destroy(true);
    this._textures.clear();
  }

  drawAll({ areas, grid }, centers) {
    const style = `${this._displayMode}-${this._colorBlindMode}`;
    if (style !== this._style) {
      this._clearTextures();
      this._style = style;
    }

    let positions;
    let changed = false;
    for (const [id, { sprite }] of this._pieces) {
      if (!hasDice(areas[id])) {
        sprite.destroy();
        this._pieces.delete(id);
        changed = true;
      }
    }
    for (let id = 1; id < areas.length; id++) {
      const area = areas[id];
      if (!hasDice(area)) continue;
      const texture = this._texture(area.owner, area.dice);
      let piece = this._pieces.get(id);
      if (!piece) {
        const sprite = new Sprite({ texture, anchor: ANCHOR });
        sprite.alpha = this._group && !this._group.has(id) ? 0.46 : 1;
        this.container.addChild(sprite);
        piece = { sprite };
        this._pieces.set(id, piece);
      }
      let center = centers?.[id];
      if (!center) {
        positions ??= computeCellPositions(grid.width, grid.height);
        center = {
          x: positions.x[area.centerCell] + CELL_WIDTH / 2,
          y: positions.y[area.centerCell] + CELL_HEIGHT / 2,
        };
      }

      const height = stackHeight(area.dice, this._displayMode === 'number');
      const { sprite } = piece;
      sprite.texture = texture;
      if (sprite.x !== center.x || sprite.y !== center.y || piece.height !== height) {
        sprite.position.set(center.x, center.y);
        sprite.zIndex = center.y;
        piece.height = height;
        changed = true;
      }
    }
    if (changed) this._layout();
  }

  // Fit each nearby pair proportionally. In particular, two tall stacks on
  // small neighbouring lands must not cover each other's numbers on phones.
  _layout() {
    const x = this._scaleX;
    const y = this._scaleY;
    const desired = stackWidth(x, y);
    for (const piece of this._pieces.values()) {
      let width = desired;
      for (const other of this._pieces.values()) {
        if (other === piece) continue;
        const dx = Math.abs(piece.sprite.x - other.sprite.x) * x;
        if (dx > width + 1) continue;
        const dy = Math.abs(piece.sprite.y - other.sprite.y) * y;
        const meanHeight = (piece.height + other.height) / 2;
        const room = Math.max(dx, (dy * STACK_FACE_WIDTH) / meanHeight);
        width = Math.min(width, room - 1);
      }
      const scale = Math.max(width, desired * 0.4) / STACK_FACE_WIDTH;
      piece.sprite.scale.set(scale / x, scale / y);
    }
  }

  destroy() {
    this.container.destroy({ children: true });
    this._pieces.clear();
    this._silhouettes.clear();
    this._clearTextures();
  }
}
