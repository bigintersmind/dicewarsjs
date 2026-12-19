import { stackArt, STACK_BOX } from '../renderer/stackArt.js';

/** Decorative copy of a stack. Its containing matchup announces the counts. */
export function StackIcon({ count, owner, colorBlind = false, numberOnly = false }) {
  const { layers, label } = stackArt(count, owner, colorBlind, numberOnly);
  const { x, y, width, height } = STACK_BOX;
  return (
    <svg
      aria-hidden="true"
      viewBox={`${x} ${y} ${width} ${height}`}
      fill="none"
      stroke-linecap="round"
      stroke-linejoin="round"
      stroke-width="1.7"
    >
      {layers.map(layer => (
        <g transform={`translate(0 ${layer.y})`}>
          {layer.paths.map(({ d, fill, stroke, width: weight, opacity }) => (
            <path d={d} stroke={stroke} stroke-width={weight} fill={fill} opacity={opacity} />
          ))}
        </g>
      ))}
      <text
        x={label.x}
        y={label.y}
        font-family="Lilita One, sans-serif"
        font-size={label.size}
        font-weight="400"
        text-anchor="middle"
        paint-order="stroke"
        fill={label.fill}
        stroke={label.stroke}
      >
        {count}
      </text>
    </svg>
  );
}
