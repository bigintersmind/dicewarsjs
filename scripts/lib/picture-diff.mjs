// Both functions run inside a Chrome page, which can already read and write PNGs.

/**
 * Count the pixels that differ at all and find the box around them.
 * @param {Uint32Array} before - One number per pixel
 * @param {Uint32Array} after
 * @param {number} width
 */
export function changedArea(before, after, width) {
  const area = { pixels: 0, left: width, top: Infinity, right: 0, bottom: 0 };
  before.forEach((pixel, i) => {
    if (pixel === after[i]) return;
    const x = i % width;
    const y = Math.floor(i / width);
    area.pixels++;
    area.left = Math.min(area.left, x);
    area.top = Math.min(area.top, y);
    area.right = Math.max(area.right, x + 1);
    area.bottom = Math.max(area.bottom, y + 1);
  });
  return area;
}

/**
 * Put the changed part of two same-sized pictures next to each other, followed by the
 * changed pixels in pink. The page needs changedArea as a global.
 * @param {string[]} pictures - Before and after, as base64 PNGs
 * @returns {Promise<{ pixels: number, picture?: string }>}
 */
export async function drawChange(pictures) {
  const canvasOf = (width, height) => {
    const canvas = Object.assign(document.createElement('canvas'), { width, height });
    return canvas.getContext('2d', { willReadFrequently: true });
  };
  const [before, after] = await Promise.all(
    pictures.map(async base64 => {
      const image = new Image();
      image.src = `data:image/png;base64,${base64}`;
      await image.decode();
      const context = canvasOf(image.width, image.height);
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, image.width, image.height);
    })
  );
  const { width, height } = before;
  const colors = image => new Uint32Array(image.data.buffer);
  const { pixels, ...box } = changedArea(colors(before), colors(after), width);
  if (!pixels) return { pixels };

  // Each number is a pixel's alpha, blue, green and red bytes. Fade what stayed the same.
  const old = colors(before);
  const marks = new ImageData(width, height);
  colors(marks).set(
    colors(after).map((color, i) =>
      color === old[i] ? ((color >>> 2) & 0x3f3f3f3f) | 0xc0c0c0c0 : 0xff8000ff
    )
  );

  const margin = 60;
  const gap = 12;
  const left = Math.max(0, box.left - margin);
  const top = Math.max(0, box.top - margin);
  const w = Math.min(width, box.right + margin) - left;
  const h = Math.min(height, box.bottom + margin) - top;
  // Stack wide pictures, so the result isn't shrunk to fit a window.
  const [dx, dy] = w > h ? [0, h + gap] : [w + gap, 0];
  const sheet = canvasOf(w + 2 * dx, h + 2 * dy);
  sheet.fillStyle = 'gray';
  sheet.fillRect(0, 0, w + 2 * dx, h + 2 * dy);
  [before, after, marks].forEach((image, i) =>
    sheet.putImageData(image, i * dx - left, i * dy - top, left, top, w, h)
  );
  return { pixels, picture: sheet.canvas.toDataURL().split(',')[1] };
}
