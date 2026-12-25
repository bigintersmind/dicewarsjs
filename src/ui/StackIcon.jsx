import {
  COUNTER_ART,
  SHEET_COLUMNS,
  SHEET_ROWS,
  counterSpot,
  sheetURL,
  stackArt,
  stackColors,
} from '../renderer/stackArt.js';

function Counter({ count, color, x = 0, y = 0, scale = 1 }) {
  const { radius, ring, fill, text, size, baseline } = COUNTER_ART;
  return (
    <g transform={`translate(${x} ${y}) scale(${scale})`}>
      <circle r={radius - ring / 2} fill={fill} stroke={color} stroke-width={ring} />
      <text
        y={baseline}
        font-family="Lilita One, sans-serif"
        font-size={size}
        font-weight="400"
        text-anchor="middle"
        fill={text}
      >
        {count}
      </text>
    </g>
  );
}

/** Decorative piece. The surrounding control or matchup supplies its accessible name. */
export function StackIcon({ count, owner, colorBlind = false, mode = 'dice' }) {
  const color = stackColors(owner, colorBlind).top;
  if (mode === 'number') {
    return (
      <svg aria-hidden="true" viewBox="-20 -20 40 40">
        <Counter count={count} color={color} />
      </svg>
    );
  }
  const art = stackArt(count, owner, colorBlind);
  const { shadows, tiles, row, col, size, height } = art;
  const spot = counterSpot(art);
  const top = -height / 2 - 1;
  const bottom = spot.y + spot.scale * COUNTER_ART.radius + 1;
  const span = bottom - top;
  return (
    <svg aria-hidden="true" viewBox={`${-span / 2} ${top} ${span} ${span}`}>
      {shadows.map(({ x, y, rx, ry }) => (
        <ellipse cx={x} cy={y} rx={rx} ry={ry} fill="#190834" opacity="0.32" />
      ))}
      {tiles.map(({ x, y }) => (
        <svg
          x={x - size / 2}
          y={y - size / 2}
          width={size}
          height={size}
          viewBox={`${col} ${row} 1 1`}
          overflow="hidden"
        >
          <image href={sheetURL} width={SHEET_COLUMNS} height={SHEET_ROWS} />
        </svg>
      ))}
      <Counter count={count} color={color} {...spot} />
    </svg>
  );
}
