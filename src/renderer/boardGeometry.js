import { CELL_HEIGHT, CELL_WIDTH, HEX_INSET, HEX_VERTEX_X, HEX_VERTEX_Y } from './constants.js';

/**
 * Keep one contour per land. Drawing, focus, hints and the attack preview all use
 * these points. Round the corners slightly without changing the grid topology.
 */
export function territoryGeometry(area, border, positions) {
  const vertices = border.slice(0, -1).map(({ cell, dir }) => ({
    x: positions.x[cell] + HEX_VERTEX_X[dir],
    y: positions.y[cell] + HEX_VERTEX_Y[dir],
  }));
  const outline = [];
  for (let i = 0; i < vertices.length; i++) {
    const v = vertices[i];
    const prev = vertices[(i + vertices.length - 1) % vertices.length];
    const next = vertices[(i + 1) % vertices.length];
    // Start, midpoint and end of a quadratic curve around this vertex.
    const ax = (prev.x - v.x) * 0.3;
    const ay = (prev.y - v.y) * 0.3;
    const bx = (next.x - v.x) * 0.3;
    const by = (next.y - v.y) * 0.3;
    outline.push(v.x + ax, v.y + ay, v.x + (ax + bx) / 4, v.y + (ay + by) / 4, v.x + bx, v.y + by);
  }
  return { outline, center: pieceCenter(area, vertices, positions) };
}

// Prefer an interior cell with room for the stack, even on crescent-shaped
// lands. The engine center is still the anchor for keyboard navigation.
function pieceCenter({ cells, centerCell }, vertices, positions) {
  const cx = cell => positions.x[cell] + CELL_WIDTH / 2;
  const cy = cell => positions.y[cell] + CELL_HEIGHT / 2;
  const meanX = cells.reduce((sum, cell) => sum + cx(cell), 0) / cells.length;
  const meanY = cells.reduce((sum, cell) => sum + cy(cell), 0) / cells.length;
  let best = -Infinity;
  let chosen = centerCell;
  for (const cell of cells) {
    const x = cx(cell);
    const y = cy(cell);
    let clearance = Infinity;
    for (const vertex of vertices) {
      clearance = Math.min(clearance, (vertex.x - x) ** 2 + (vertex.y - y) ** 2);
    }
    const score =
      Math.sqrt(clearance) -
      0.32 * Math.hypot(x - meanX, y - meanY) -
      0.17 * Math.hypot(x - cx(centerCell), y - cy(centerCell));
    if (score > best) {
      best = score;
      chosen = cell;
    }
  }
  return { x: cx(chosen), y: cy(chosen) };
}

/** Include the coast and a full stack at every center, so dice never move the map. */
export function boardBounds(geometry) {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const land of geometry) {
    if (!land) continue;
    const { outline, center } = land;
    for (let i = 0; i < outline.length; i += 2) {
      left = Math.min(left, outline[i] - 5);
      right = Math.max(right, outline[i] + 5);
      top = Math.min(top, outline[i + 1] - 5);
      bottom = Math.max(bottom, outline[i + 1] + 12);
    }
    left = Math.min(left, center.x - 22);
    right = Math.max(right, center.x + 22);
    top = Math.min(top, center.y - 36);
    bottom = Math.max(bottom, center.y + 38);
  }
  return { left, top, width: right - left, height: bottom - top };
}

/**
 * Fit the map in its CSS grid cell. Allow a little extra height on portrait
 * screens and width on landscape screens. Pieces and arrows stay undistorted.
 * The nested map transform is retained for preview, attract and replay modes.
 */
export function fitBoard(viewport, bounds, map) {
  const sx = Math.max(1, viewport.width) / bounds.width;
  const sy = Math.max(1, viewport.height) / bounds.height;
  const scaleX = Math.min(sx, sy * 1.32);
  const scaleY = Math.min(sy, sx * 1.4);
  const x = viewport.left + (viewport.width - bounds.width * scaleX) / 2;
  const y = viewport.top + (viewport.height - bounds.height * scaleY) / 2;
  return {
    scaleX: scaleX / map.scale.x,
    scaleY: scaleY / map.scale.y,
    x: x - scaleX * (bounds.left + map.x / map.scale.x),
    y: y - scaleY * (bounds.top + map.y / map.scale.y),
  };
}

/** Exact point-in-hex test, including water just beyond the outside cells. */
export function cellAt(x, y, grid) {
  const row = Math.floor(y / CELL_HEIGHT);
  for (let r = Math.max(0, row - 1); r <= Math.min(row + 1, grid.height - 1); r++) {
    const localX = x - ((r % 2) * CELL_WIDTH) / 2;
    const col = Math.floor(localX / CELL_WIDTH);
    if (col < 0 || col >= grid.width) continue;
    const dx = Math.abs(localX - (col + 0.5) * CELL_WIDTH);
    const dy = Math.abs(y - (r + 0.5) * CELL_HEIGHT);
    // The top/bottom vertex is 3 units outside the cell. At a side it's 3 inside.
    if (dy <= CELL_HEIGHT / 2 + HEX_INSET - (4 * HEX_INSET * dx) / CELL_WIDTH)
      return r * grid.width + col;
  }
  return -1;
}
