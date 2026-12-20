import diceArt from './home-dice.webp';

// Each successive size adds a ring of tiles to the same small island.
const TILES = [
  [0, 0],
  [-10, 6],
  [10, 6],
  [0, 12],
  [-10, -6],
  [10, -6],
  [0, -12],
  [-20, 0],
  [20, 0],
  [20, 12],
  [-20, -12],
  [-10, 18],
  [10, -18],
  [-20, 12],
  [20, -12],
];
const TILE_COUNT = { small: 4, medium: 9, large: 15 };
const PALETTE = ['#b197fc', '#a895ff', '#fda78f', '#ffd86f', '#6cd6c5', '#ffd86f', '#b197fc'];

export function MapSizeArt({ size }) {
  return (
    <svg viewBox="-27 -25 54 50" aria-hidden="true">
      {TILES.slice(0, TILE_COUNT[size]).map(([x, y], i) => (
        <path
          key={i}
          transform={`translate(${x} ${size === 'small' ? y - 6 : y})`}
          d="M-5.45-3.1 0-6.2 5.45-3.1 5.45 3.1 0 6.2-5.45 3.1Z"
          stroke="#25213d"
          fill={PALETTE[i % PALETTE.length]}
        />
      ))}
    </svg>
  );
}

export function SetupArt() {
  return (
    <div className="home-art" aria-hidden="true">
      <img src={diceArt} width="1312" height="1199" alt="" draggable={false} />
      <div className="home-wordmark">
        <span>DICE</span>
        <span>WARS</span>
      </div>
      <svg className="home-sparkles" aria-hidden="true" viewBox="0 0 400 420">
        <defs>
          <path
            id="home-spark"
            d="M0-12Q1-1 11 0Q1 1 0 12Q-1 1-11 0Q-1-1 0-12"
            stroke="currentColor"
            stroke-width="2"
            fill="currentColor"
          />
        </defs>
        <use href="#home-spark" transform="translate(77 88) rotate(10) scale(1.4)" />
        <use href="#home-spark" transform="translate(368 132) rotate(10) scale(.9)" />
        <use
          href="#home-spark"
          transform="translate(330 67) rotate(10) scale(.5)"
          color="#fffaf0"
        />
        <use
          href="#home-spark"
          transform="translate(22 241) rotate(10) scale(.9)"
          color="#ffeec9"
        />
        <use href="#home-spark" transform="translate(325 365) rotate(10) scale(1.2)" />
        <use
          href="#home-spark"
          transform="translate(138 37) rotate(10) scale(.55)"
          color="#fffaf0"
        />
        <use
          href="#home-spark"
          transform="translate(391 201) rotate(10) scale(.52)"
          color="#fffaf0"
        />
        <use
          href="#home-spark"
          transform="translate(118 401) rotate(10) scale(.6)"
          color="#d4b1ff"
        />
      </svg>
    </div>
  );
}
