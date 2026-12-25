/**
 * Each distinct piece is painted once at high resolution. Changing a count
 * swaps two sprites' textures without retessellating the board.
 */
import { Container, Sprite, Texture } from 'pixi.js';
import { MAX_DICE } from '../engine/constants.js';
import {
  COUNTER_ART,
  SHEET_COLUMNS,
  STACK_BOX,
  counterSpot,
  sheetURL,
  stackArt,
  stackColors,
} from './stackArt.js';
import { COLUMN_LIMIT, planNumbers, planStacks } from './stackLayout.js';

const RESOLUTION = 2.5;
const COUNTER_RESOLUTION = 3.5;
const COUNTER_SIZE = 2 * COUNTER_ART.radius;
// Leave room around the ring for its shadow.
const COUNTER_BOX = COUNTER_SIZE + 6;
// A failed sheet request is retried on a later draw, after a growing pause,
// so one network blip doesn't leave the board on numbers for the session.
const SHEET_ATTEMPTS = 3;
const SHEET_RETRY_MS = 2000;
const ANCHOR = { x: -STACK_BOX.x / STACK_BOX.width, y: -STACK_BOX.y / STACK_BOX.height };
const DIMMED = 0.46;
const hasDice = area => area?.size > 0 && area.owner >= 0 && area.dice > 0;

function paintStack(canvas, art, sheet) {
  const ctx = canvas.getContext('2d');
  const { x: left, y: top } = STACK_BOX;
  ctx.setTransform(RESOLUTION, 0, 0, RESOLUTION, -left * RESOLUTION, -top * RESOLUTION);
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = 'rgba(25, 8, 52, 0.32)';
  ctx.beginPath();
  for (const { x, y, rx, ry } of art.shadows) {
    ctx.moveTo(x + rx, y);
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  }
  ctx.fill();
  const tile = sheet.naturalWidth / SHEET_COLUMNS;
  const { col, row, size } = art;
  for (const { x, y } of art.tiles) {
    ctx.drawImage(
      sheet,
      col * tile,
      row * tile,
      tile,
      tile,
      x - size / 2,
      y - size / 2,
      size,
      size
    );
  }
}

function paintCounter(canvas, count, color, fontReady) {
  const ctx = canvas.getContext('2d');
  const half = COUNTER_BOX / 2;
  const { radius, ring, fill, text, size, baseline, shadow } = COUNTER_ART;
  function disc(y, r, style) {
    ctx.beginPath();
    ctx.arc(0, y, r, 0, Math.PI * 2);
    ctx.fillStyle = style;
    ctx.fill();
  }
  ctx.setTransform(
    COUNTER_RESOLUTION,
    0,
    0,
    COUNTER_RESOLUTION,
    half * COUNTER_RESOLUTION,
    half * COUNTER_RESOLUTION
  );
  ctx.clearRect(-half, -half, COUNTER_BOX, COUNTER_BOX);
  disc(shadow.y, radius, shadow.color);
  disc(0, radius, color);
  disc(0, radius - ring, fill);
  ctx.font = fontReady ? `${size}px "Lilita One"` : `bold ${size}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.fillStyle = text;
  ctx.fillText(String(count), 0, baseline);
}

function createTexture(width, height, resolution, paint) {
  const canvas = document.createElement('canvas');
  canvas.width = width * resolution;
  canvas.height = height * resolution;
  paint(canvas);
  // Skip Pixi's global cache. DiceRenderer shares and frees its own textures.
  return Texture.from(
    { resource: canvas, resolution, autoGenerateMipmaps: true, mipmapFilter: 'nearest' },
    true
  );
}

export class DiceRenderer {
  constructor(parent, onLayout) {
    this.container = new Container();
    // Every count stays above every stack, so no neighbor can cover one.
    this._stacks = this.container.addChild(new Container());
    this._stacks.sortableChildren = true;
    this._counters = this.container.addChild(new Container());
    parent.addChild(this.container);
    this._pieces = [];
    this._sizes = [];
    this._areas = null;
    this._onLayout = onLayout;
    this._bounds = null;
    this._geometry = null;
    this._plan = null;
    this._stackTextures = new Map();
    this._counterTextures = new Map();
    this._silhouettes = new Map();
    this._displayMode = 'dice';
    this._compact = false;
    this._colorBlindMode = false;
    this._palette = false;
    this._group = null;
    this._scaleX = 1;
    this._scaleY = 1;
    this._fontReady = false;
    this._sheet = null;
    this._sheetFailures = 0;
    this._sheetRetryAt = 0;

    // A late font upgrades the counts in place.
    if (typeof document !== 'undefined' && document.fonts?.load) {
      document.fonts.load('25px "Lilita One"', '12345678').then(
        faces => {
          if (!faces.length) return;
          this._fontReady = true;
          for (const { texture, count, color } of this._counterTextures.values()) {
            paintCounter(texture.source.resource, count, color, true);
            texture.source.update();
          }
        },
        error => console.warn('[DiceRenderer] Using the system font for dice counts.', error)
      );
    }
  }

  setColorBlindMode(enabled) {
    if (this._colorBlindMode === enabled) return;
    this._colorBlindMode = enabled;
    this._layout();
  }

  setDiceDisplayMode(mode) {
    const next = mode === 'number' ? 'number' : 'dice';
    if (next === this._displayMode) return;
    this._displayMode = next;
    this._plan = null;
    this._layout();
  }

  // Delay the request until the first visible map. Plain counts work immediately
  // and stay playable if the image fails to load.
  _loadSheet() {
    const sheet = new Image();
    this._sheet = sheet;
    sheet.onload = () => {
      this._plan = null;
      this._layout();
    };
    sheet.onerror = () => {
      // Drop the broken image so a later _layout can request a fresh one.
      sheet.onload = null;
      sheet.onerror = null;
      this._sheet = null;
      this._sheetFailures++;
      this._sheetRetryAt = Date.now() + SHEET_RETRY_MS * this._sheetFailures;
      const retry = this._sheetFailures < SHEET_ATTEMPTS ? ' Will retry.' : '';
      console.warn(`[DiceRenderer] Could not load dice artwork. Using numbers.${retry}`);
    };
    sheet.src = sheetURL;
  }

  _wantsSheet() {
    return !this._sheet && this._sheetFailures < SHEET_ATTEMPTS && Date.now() >= this._sheetRetryAt;
  }

  _alpha(id) {
    return this._group && !this._group.has(id) ? DIMMED : 1;
  }

  setGroup(ids) {
    if (!ids && !this._group) return;
    this._group = ids ? new Set(ids) : null;
    this._pieces.forEach((piece, id) => {
      if (!piece) return;
      piece.counter.alpha = this._alpha(id);
      if (piece.stack) piece.stack.alpha = this._alpha(id);
    });
  }

  /** Choose the view from the CSS map slot, independent of zoom or pixel density. */
  setScale(x, y = x, viewport, bounds = this._bounds) {
    if (x <= 0 || y <= 0) return;
    const compact = Boolean(viewport && (viewport.width < 560 || viewport.height < 340));
    if (
      x === this._scaleX &&
      y === this._scaleY &&
      compact === this._compact &&
      bounds === this._bounds
    ) {
      return;
    }
    const newMap = this._bounds !== bounds;
    this._scaleX = x;
    this._scaleY = y;
    this._compact = compact;
    this._bounds = bounds;
    this._plan = null;
    // drawMap installs the new transform before drawing its first position.
    // A new board gets its matching geometry in drawAll. Never send the old anchors back.
    if (newMap) this._areas = null;
    else this._layout();
  }

  /**
   * Hit the counts, then the actual dice, before the land underneath. Ignore
   * shadows and transparent padding, including the gap beside a partial
   * second column.
   */
  hitTest(x, y) {
    for (let id = 1; id < this._pieces.length; id++) {
      const counter = this._pieces[id]?.counter;
      if (!counter) continue;
      const dx = (x - counter.x) / counter.scale.x;
      const dy = (y - counter.y) / counter.scale.y;
      if (Math.hypot(dx, dy) <= COUNTER_ART.radius) return id;
    }
    for (let id = 1; id < this._pieces.length; id++) {
      const piece = this._pieces[id];
      if (!piece?.stack) continue;
      const { stack, shape } = piece;
      const px = Math.floor(((x - stack.x) / stack.scale.x - STACK_BOX.x) * RESOLUTION);
      const py = Math.floor(((y - stack.y) / stack.scale.y - STACK_BOX.y) * RESOLUTION);
      const canvas = stack.texture.source.resource;
      if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) continue;
      let alpha = this._silhouettes.get(shape);
      if (!alpha) {
        // Read back each shape only on first contact, never in the render loop.
        const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
        alpha = new Uint8Array(canvas.width * canvas.height);
        for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
        this._silhouettes.set(shape, alpha);
      }
      if (alpha[py * canvas.width + px] >= 128) return id;
    }
    return 0;
  }

  // Each seat, count and column arrangement shares one texture until a palette change.
  _stackTexture(owner, count, index) {
    const shape = index * MAX_DICE + count;
    const key = shape * SHEET_COLUMNS + (owner % SHEET_COLUMNS);
    let entry = this._stackTextures.get(key);
    if (!entry) {
      const art = stackArt(count, owner, this._colorBlindMode, index);
      const texture = createTexture(STACK_BOX.width, STACK_BOX.height, RESOLUTION, canvas =>
        paintStack(canvas, art, this._sheet)
      );
      entry = { texture, art, shape };
      this._stackTextures.set(key, entry);
    }
    return entry;
  }

  _counterTexture(owner, count) {
    const key = count * SHEET_COLUMNS + (owner % SHEET_COLUMNS);
    let entry = this._counterTextures.get(key);
    if (!entry) {
      const color = stackColors(owner, this._colorBlindMode).top;
      const texture = createTexture(COUNTER_BOX, COUNTER_BOX, COUNTER_RESOLUTION, canvas =>
        paintCounter(canvas, count, color, this._fontReady)
      );
      entry = { texture, count, color };
      this._counterTextures.set(key, entry);
    }
    return entry.texture;
  }

  _clearTextures() {
    for (const textures of [this._stackTextures, this._counterTextures]) {
      for (const { texture } of textures.values()) texture.destroy(true);
      textures.clear();
    }
    this._silhouettes.clear();
  }

  drawAll({ areas }, geometry) {
    if (geometry !== this._geometry) this._plan = null;
    this._geometry = geometry;
    this._areas = areas;
    this._layout();
  }

  _placement() {
    const x = this._scaleX;
    const y = this._scaleY;
    if (this._displayMode === 'dice' && !this._compact) {
      if (this._wantsSheet()) this._loadSheet();
      if (this._sheet?.complete && this._sheet.naturalWidth && this._bounds) {
        const stacks = planStacks(this._geometry, this._bounds, x, y);
        if (stacks) return stacks;
      }
    }
    const centers = this._geometry.map(land => land?.center);
    return planNumbers(centers, this._bounds, x, y);
  }

  _layout() {
    const areas = this._areas;
    if (!areas) return;
    // A failed sheet gets another chance on a later draw.
    if (this._displayMode === 'dice' && !this._compact && this._wantsSheet()) this._plan = null;

    // Captures, reinforcements and palette changes reuse the same placement.
    let refresh = !this._plan;
    this._plan ??= this._placement();
    if (this._palette !== this._colorBlindMode) {
      this._palette = this._colorBlindMode;
      this._clearTextures();
      refresh = true;
    }

    // A capture or reinforcement only affects the sprites whose dice changed.
    const length = Math.max(areas.length, this._pieces.length);
    let changed = false;
    for (let id = 1; id < length; id++) {
      const area = areas[id];
      const piece = this._pieces[id];
      if (!hasDice(area)) {
        if (piece) {
          piece.stack?.destroy();
          piece.counter.destroy();
          this._pieces[id] = this._sizes[id] = null;
          changed = true;
        }
        continue;
      }
      if (!refresh && piece?.count === area.dice && piece.owner === area.owner) continue;
      changed = true;
      this._place(id, area);
    }
    if (changed) {
      this._pieces.length = areas.length;
      this._sizes.length = areas.length;
      this._onLayout?.(this._scaleX, this._scaleY, this._sizes);
    }
  }

  _sprite(layer, id, anchor) {
    const sprite = layer.addChild(new Sprite({ anchor }));
    sprite.alpha = this._alpha(id);
    return sprite;
  }

  /** Put one territory's dice and count in place and record their size in CSS pixels. */
  _place(id, { dice: count, owner }) {
    const x = this._scaleX;
    const y = this._scaleY;
    const { width, bases, stacked } = this._plan;
    const base = bases[id];
    const piece = (this._pieces[id] ??= {
      stack: null,
      counter: this._sprite(this._counters, id, 0.5),
    });
    piece.count = count;
    piece.owner = owner;
    const { counter } = piece;
    counter.texture = this._counterTexture(owner, count);

    if (!stacked) {
      piece.stack?.destroy();
      piece.stack = null;
      counter.scale.set(width / COUNTER_SIZE / x, width / COUNTER_SIZE / y);
      counter.position.set(base.x, base.y);
      this._sizes[id] = { base, center: { x: base.x, y: base.y }, width, height: width };
      return;
    }

    const stack = (piece.stack ??= this._sprite(this._stacks, id, ANCHOR));
    const index = count > COLUMN_LIMIT ? base.index : 0;
    const { texture, art, shape } = this._stackTexture(owner, count, index);
    stack.texture = texture;
    piece.shape = shape;
    const scale = width / art.unit;
    stack.scale.set(scale / x, scale / y);
    stack.position.set(base.x - (art.base.x * scale) / x, base.y - (art.base.y * scale) / y);
    stack.zIndex = base.y;

    const spot = counterSpot(art);
    counter.scale.set((spot.scale * scale) / x, (spot.scale * scale) / y);
    counter.position.set(stack.x + (spot.x * scale) / x, stack.y + (spot.y * scale) / y);

    // Attack arrows steer around the dice and the count together.
    const radius = spot.scale * COUNTER_ART.radius;
    const top = -art.height / 2;
    const bottom = Math.max(art.height / 2, spot.y + radius);
    const right = Math.max(art.width / 2, spot.x + radius);
    const left = Math.min(-art.width / 2, spot.x - radius);
    this._sizes[id] = {
      base,
      center: {
        x: stack.x + (((left + right) / 2) * scale) / x,
        y: stack.y + (((top + bottom) / 2) * scale) / y,
      },
      width: (right - left) * scale,
      height: (bottom - top) * scale,
    };
  }

  destroy() {
    if (this._sheet) {
      this._sheet.onload = null;
      this._sheet.onerror = null;
      this._sheet = null;
    }
    this.container.destroy({ children: true });
    this._pieces.length = this._sizes.length = 0;
    this._areas = null;
    this._clearTextures();
  }
}
