import type {Area} from '../common/screenshot-canvas';
import type {RedactionMode} from '../common/types';

export type {RedactionMode} from '../common/types';

export const redactionModes: Array<{label: string; title: string; value: RedactionMode}> = [
  {label: 'Pixelate', title: 'Hide the area behind large pixels', value: 'pixelate'},
  {label: 'Blur', title: 'Hide the area behind a blur', value: 'blur'},
  {label: 'Black box', title: 'Cover the area with solid black, the safest choice for passwords and keys', value: 'box'},
];

const createCanvas = (width: number, height: number) => {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
};

// Fills each block with the average color of its pixels. Scaling the canvas down with drawImage
// doesn't work here: Chromium samples a few pixels per block, which gives stark black and white blocks.
const pixelate = (context: CanvasRenderingContext2D, area: Area, blockSize: number) => {
  const image = context.getImageData(area.x, area.y, area.width, area.height);
  const {data, width, height} = image;
  const columns = Math.max(1, Math.round(width / blockSize));
  const rows = Math.max(1, Math.round(height / blockSize));

  for (let row = 0; row < rows; row++) {
    const top = Math.round((row * height) / rows);
    const bottom = Math.round(((row + 1) * height) / rows);

    for (let column = 0; column < columns; column++) {
      const left = Math.round((column * width) / columns);
      const right = Math.round(((column + 1) * width) / columns);
      let red = 0;
      let green = 0;
      let blue = 0;
      let alpha = 0;

      // Weight colors by alpha, so transparent pixels (such as a window shadow's edge) don't darken the block.
      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
          const index = ((y * width) + x) * 4;
          const pixelAlpha = data[index + 3];
          red += data[index] * pixelAlpha;
          green += data[index + 1] * pixelAlpha;
          blue += data[index + 2] * pixelAlpha;
          alpha += pixelAlpha;
        }
      }

      const pixelCount = (right - left) * (bottom - top);
      const color = alpha === 0
        ? [0, 0, 0, 0]
        : [red / alpha, green / alpha, blue / alpha, alpha / pixelCount];

      for (let y = top; y < bottom; y++) {
        for (let x = left; x < right; x++) {
          data.set(color, ((y * width) + x) * 4);
        }
      }
    }
  }

  context.putImageData(image, area.x, area.y);
};

const fillBox = (context: CanvasRenderingContext2D, area: Area) => {
  context.save();
  context.fillStyle = '#000';
  context.fillRect(area.x, area.y, area.width, area.height);
  context.restore();
};

// Blurs only the pixels inside the area. The area's edge pixels are stretched into a margin first,
// so the blur doesn't fade to transparent at the area's edges or pull in pixels from outside it.
const blur = (context: CanvasRenderingContext2D, area: Area, radius: number) => {
  const margin = Math.ceil(radius * 3);
  const {x, y, width, height} = area;
  const padded = createCanvas(width + (margin * 2), height + (margin * 2));
  const paddedContext = padded.getContext('2d');
  if (!paddedContext) {
    // Never leave an area the user asked to hide visible.
    console.error('Could not blur a redacted area, so it is covered with black instead:', area);
    fillBox(context, area);
    return;
  }

  const source = context.canvas;
  const right = x + width - 1;
  const bottom = y + height - 1;
  paddedContext.imageSmoothingEnabled = false;
  paddedContext.drawImage(source, x, y, width, height, margin, margin, width, height);
  // Edges: [source x, source y, source width, source height, target x, target y, target width, target height]
  const edges = [
    [x, y, width, 1, margin, 0, width, margin],
    [x, bottom, width, 1, margin, margin + height, width, margin],
    [x, y, 1, height, 0, margin, margin, height],
    [right, y, 1, height, margin + width, margin, margin, height],
    [x, y, 1, 1, 0, 0, margin, margin],
    [right, y, 1, 1, margin + width, 0, margin, margin],
    [x, bottom, 1, 1, 0, margin + height, margin, margin],
    [right, bottom, 1, 1, margin + width, margin + height, margin, margin],
  ] as const;
  for (const [sx, sy, sw, sh, dx, dy, dw, dh] of edges) {
    paddedContext.drawImage(source, sx, sy, sw, sh, dx, dy, dw, dh);
  }

  context.save();
  context.beginPath();
  context.rect(x, y, width, height);
  context.clip();
  // Clear first. The blurred copy is partly transparent wherever the capture is (window shadows,
  // translucent windows), and drawing it over the original would let the sharp pixels show through.
  context.clearRect(x, y, width, height);
  context.filter = `blur(${radius}px)`;
  context.drawImage(padded, x - margin, y - margin);
  context.restore();
};

// `area` must be in whole canvas pixels. `strength` is the block size for pixelate and the blur radius, in canvas pixels.
export const drawRedaction = (context: CanvasRenderingContext2D, area: Area, mode: RedactionMode, strength: number) => {
  if (area.width <= 0 || area.height <= 0) {
    return;
  }

  if (mode === 'pixelate') {
    pixelate(context, area, Math.max(1, strength));
  } else if (mode === 'blur') {
    blur(context, area, Math.max(1, strength));
  } else {
    fillBox(context, area);
  }
};
