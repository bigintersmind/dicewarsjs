/**
 * Each distinct piece is painted once at high resolution. Changing a count
 * swaps one sprite's texture without retessellating the board.
 */
import { Container, Sprite, Texture } from 'pixi.js';
import { MAX_DICE } from '../engine/constants.js';
import { CELL_HEIGHT, CELL_WIDTH } from './constants.js';
import { computeCellPositions } from './HexGridRenderer.js';
import { SHEET_COLUMNS, STACK_BOX, sheetURL, stackArt, stackWidth } from './stackArt.js';

const RESOLUTION = 2.5;
const ANCHOR = { x: -STACK_BOX.x / STACK_BOX.width, y: -STACK_BOX.y / STACK_BOX.height };
const hasDice = area => area?.size > 0 && area.owner >= 0 && area.dice > 0;

function paint(canvas, art, count, sheet, fontReady) {
  const ctx = canvas.getContext('2d');
  const { x: left, y: top, width, height } = STACK_BOX;
  ctx.setTransform(RESOLUTION, 0, 0, RESOLUTION, -left * RESOLUTION, -top * RESOLUTION);
  ctx.clearRect(left, top, width, height);
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = 'rgba(25, 8, 52, 0.32)';
  ctx.beginPath();
  for (const { x, y, rx, ry } of art.shadows) {
    ctx.moveTo(x + rx, y);
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
  }
  ctx.fill();
  if (art.badge) {
    ctx.beginPath();
    ctx.arc(0, 0, 17, 0, Math.PI * 2);
    ctx.fillStyle = art.badge.fill;
    ctx.strokeStyle = art.badge.stroke;
    ctx.lineWidth = 3;
    ctx.fill();
    ctx.stroke();
  } else {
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
  const { label } = art;
  if (!label) return;
  ctx.transform(1, label.slope, 0, 1, label.x, label.y);
  ctx.font = fontReady ? `${label.size}px "Lilita One"` : `bold ${label.size}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2.7;
  ctx.fillStyle = label.fill;
  ctx.strokeStyle = label.stroke;
  ctx.strokeText(String(count), 0, 0);
  ctx.fillText(String(count), 0, 0);
}

export class DiceRenderer {
  constructor(parent, onLayout) {
    this.container = new Container();
    this.container.sortableChildren = true;
    parent.addChild(this.container);
    this._pieces = new Map();
    this._onLayout = onLayout;
    this._bounds = null;
    this._textures = new Map();
    this._silhouettes = new Map();
    this._displayMode = 'dice';
    this._compact = false;
    this._colorBlindMode = false;
    this._group = null;
    this._scaleX = 1;
    this._scaleY = 1;
    this._fontReady = false;
    this._sheet = null;

    // A late font upgrades just the numbered textures, in place.
    if (typeof document !== 'undefined' && document.fonts?.load) {
      document.fonts.load('25px "Lilita One"', '12345678').then(
        faces => {
          if (!faces.length) return;
          this._fontReady = true;
          for (const { texture, art, count } of this._textures.values()) {
            if (!art.label) continue;
            paint(texture.source.resource, art, count, this._sheet, true);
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
    this._displayMode = ['stacks', 'angled', 'face-on', 'number'].includes(mode) ? mode : 'dice';
  }

  // Delay the request until the first visible map. Plain counts work immediately
  // and stay playable if the image fails to load.
  _loadSheet() {
    const sheet = new Image();
    this._sheet = sheet;
    sheet.onload = () => this._layout();
    sheet.onerror = () =>
      console.warn('[DiceRenderer] Could not load dice artwork. Using numbers.');
    sheet.src = sheetURL;
  }

  setGroup(ids) {
    if (!ids && !this._group) return;
    this._group = ids ? new Set(ids) : null;
    for (const [id, { sprite }] of this._pieces) {
      sprite.alpha = this._group && !this._group.has(id) ? 0.46 : 1;
    }
  }

  /** Choose the view from the CSS map slot, independent of zoom or pixel density. */
  setScale(x, y = x, viewport, bounds) {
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
    this._scaleX = x;
    this._scaleY = y;
    this._compact = compact;
    this._bounds = bounds;
    this._layout();
  }

  /**
   * Hit the actual dice before the land underneath. Ignore shadows and
   * transparent padding, including the gap beside a partial second column.
   */
  hitTest(x, y) {
    for (const [id, { sprite, count }] of this._pieces) {
      const px = Math.floor(((x - sprite.x) / sprite.scale.x - STACK_BOX.x) * RESOLUTION);
      const py = Math.floor(((y - sprite.y) / sprite.scale.y - STACK_BOX.y) * RESOLUTION);
      const canvas = sprite.texture.source.resource;
      if (px < 0 || py < 0 || px >= canvas.width || py >= canvas.height) continue;
      let alpha = this._silhouettes.get(count);
      if (!alpha) {
        // Read back each shape only on first contact, never in the render loop.
        const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
        alpha = new Uint8Array(canvas.width * canvas.height);
        for (let i = 0; i < alpha.length; i++) alpha[i] = data[i * 4 + 3];
        this._silhouettes.set(count, alpha);
      }
      if (alpha[py * canvas.width + px] >= 128) return id;
    }
    return 0;
  }

  _texture(owner, count, mode) {
    const key = (owner % SHEET_COLUMNS) * MAX_DICE + count;
    const cached = this._textures.get(key);
    if (cached) return cached;
    const art = stackArt(count, owner, this._colorBlindMode, mode);
    const canvas = document.createElement('canvas');
    canvas.width = STACK_BOX.width * RESOLUTION;
    canvas.height = STACK_BOX.height * RESOLUTION;
    paint(canvas, art, count, this._sheet, this._fontReady);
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
    const entry = { texture, art, count };
    this._textures.set(key, entry);
    return entry;
  }

  _clearTextures() {
    for (const { texture } of this._textures.values()) texture.destroy(true);
    this._textures.clear();
    this._silhouettes.clear();
  }

  drawAll({ areas, grid }, centers) {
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
      let piece = this._pieces.get(id);
      if (!piece) {
        const sprite = new Sprite({ anchor: ANCHOR });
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

      const { sprite } = piece;
      if (
        sprite.x !== center.x ||
        sprite.y !== center.y ||
        piece.count !== area.dice ||
        piece.owner !== area.owner
      ) {
        sprite.position.set(center.x, center.y);
        sprite.zIndex = center.y;
        piece.count = area.dice;
        piece.owner = area.owner;
        changed = true;
      }
    }
    this._layout(changed);
  }

  _layout(changed = true) {
    if (!this._pieces.size) return;
    let mode = this._displayMode;
    if (mode === 'dice') mode = this._compact ? 'angled' : 'stacks';
    if (mode !== 'number' && !this._sheet) this._loadSheet();
    if (!this._sheet?.complete || !this._sheet.naturalWidth) mode = 'number';
    const style = `${mode}-${this._colorBlindMode}`;
    if (style !== this._style) {
      this._clearTextures();
      this._style = style;
    } else if (!changed) return;

    for (const piece of this._pieces.values()) {
      const { texture, art } = this._texture(piece.owner, piece.count, mode);
      piece.sprite.texture = texture;
      piece.art = art;
    }

    const x = this._scaleX;
    const y = this._scaleY;
    const desired = stackWidth(x, y, mode === 'stacks');
    const sizes = [];
    for (const [id, piece] of this._pieces) {
      const { sprite, art } = piece;
      let scale = desired / art.unit;
      // Keep outer stacks inside the map slot without shrinking the entire board.
      if (this._bounds) {
        const { left, top, width, height } = this._bounds;
        const dx = Math.min(sprite.x - left, left + width - sprite.x) * x;
        const dy = Math.min(sprite.y - top, top + height - sprite.y) * y;
        scale = Math.min(scale, (2 * dx) / art.width, (2 * dy) / art.height);
      }
      // Fit each pair of stacks in screen space, including both columns.
      for (const other of this._pieces.values()) {
        if (other === piece) continue;
        const dx = Math.abs(sprite.x - other.sprite.x) * x;
        const dy = Math.abs(sprite.y - other.sprite.y) * y;
        const room =
          2 * Math.max(dx / (art.width + other.art.width), dy / (art.height + other.art.height));
        scale = Math.min(scale, room - 1 / art.unit);
      }
      scale = Math.max(scale, 1 / art.unit);
      sprite.scale.set(scale / x, scale / y);
      sizes[id] = { width: art.width * scale, height: art.height * scale };
    }
    this._onLayout?.(x, y, sizes);
  }

  destroy() {
    if (this._sheet) {
      this._sheet.onload = null;
      this._sheet.onerror = null;
      this._sheet = null;
    }
    this.container.destroy({ children: true });
    this._pieces.clear();
    this._clearTextures();
  }
}
