import test from 'ava';
import {execa} from 'execa';
import type {RedactionMode, VideoRedaction} from '../main/common/types';
import {getRedactionFilters} from '../main/converters/redaction';

const ffmpegPath = require('ffmpeg-static') as string;

const frameWidth = 64;
const frameHeight = 48;

type FrameOptions = {
  width?: number;
  height?: number;
  // The stored frame's pixel aspect ratio, for example '4/3'.
  sar?: string;
  // The size the editor shows the frame at, which the areas are measured in. Defaults to the stored size.
  shownSize?: {width: number; height: number};
  // Gives each pixel's strongest color channel instead of its brightness, so color left in a dark pixel shows.
  colors?: boolean;
};

// Renders one frame of ffmpeg's colorful test pattern through the filters and returns its brightness values.
const renderFrame = async (redactions: VideoRedaction[], {
  width = frameWidth,
  height = frameHeight,
  sar = '1',
  shownSize = {width, height},
  colors = false,
}: FrameOptions = {}) => {
  const channels = colors ? 3 : 1;
  const filters = [...getRedactionFilters({...shownSize, areas: redactions}, '0:v', 'redacted'), `[redacted]format=${colors ? 'rgb24' : 'gray'}[result]`];
  const {stdout} = await execa(ffmpegPath, [
    '-hide_banner',
    '-f',
    'lavfi',
    '-i',
    // Testsrc2 rounds odd sizes down to even ones, so the pattern is cropped to the size instead.
    `testsrc2=s=64x48:d=1,format=yuv420p,crop=w=${width}:h=${height}:x=0:y=0:exact=1,setsar=${sar}`,
    '-filter_complex',
    filters.join(';'),
    '-map',
    '[result]',
    '-frames:v',
    '1',
    '-f',
    'rawvideo',
    '-',
  ], {encoding: 'buffer'});

  return (x: number, y: number) => {
    const start = ((y * width) + x) * channels;
    const pixel = [...stdout.subarray(start, start + channels)];
    if (pixel.length < channels) {
      throw new Error(`Pixel ${x},${y} is outside the ${width}x${height} frame`);
    }

    return Math.max(...pixel);
  };
};

// An area with odd edges. Grown to even edges it covers x 2–11 and y 4–11.
const area = {
  x: 3, y: 5, width: 9, height: 7,
};
const isInGrownArea = (x: number, y: number) => x >= 2 && x < 12 && y >= 4 && y < 12;

const forEachPixel = (callback: (x: number, y: number) => void, width = frameWidth, height = frameHeight) => {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      callback(x, y);
    }
  }
};

test('without areas the stream passes through', t => {
  t.deepEqual(getRedactionFilters({width: frameWidth, height: frameHeight, areas: []}, '0:v', 'out'), ['[0:v]null[out]']);
});

const frameSize = {width: frameWidth, height: frameHeight};
const getFilters = (areas: VideoRedaction[], shownSize = frameSize) => () =>
  getRedactionFilters({...shownSize, areas}, '0:v', 'out');

test('an area that cannot be hidden fails instead of being skipped', t => {
  t.throws(getFilters([{
    ...area, width: 0, mode: 'box', strength: 1,
  }]));
  t.throws(getFilters([{
    ...area, height: -4, mode: 'box', strength: 1,
  }]));
  t.throws(getFilters([{
    ...area, x: NaN, mode: 'box', strength: 1,
  }]));
  t.throws(getFilters([{...area, mode: 'blur', strength: 0}]));
  t.throws(getFilters([{...area, mode: 'smudge' as RedactionMode, strength: 4}]));
});

test('a pixelate or blur too weak to hide text fails', t => {
  // Pixelate with 1 pixel blocks barely changes the frame, so text stays readable.
  t.throws(getFilters([{...area, mode: 'pixelate', strength: 1}]), {message: /strength/});
  t.throws(getFilters([{...area, mode: 'blur', strength: 3.9}]), {message: /strength/});
  t.notThrows(getFilters([{...area, mode: 'pixelate', strength: 4}]));
  // Box ignores strength.
  t.notThrows(getFilters([{...area, mode: 'box', strength: 0}]));
});

test('an area outside the size it was measured in fails', t => {
  t.throws(getFilters([{
    ...area, x: 60, mode: 'box', strength: 1,
  }]));
  t.throws(getFilters([{
    ...area, y: -1, mode: 'box', strength: 1,
  }]));
  t.throws(getFilters([{...area, mode: 'box', strength: 1}], {width: 0, height: 0}));
});

test('every area is hidden when there are several', async t => {
  const second = {
    x: 40, y: 30, width: 12, height: 10,
  };
  const redacted = await renderFrame([
    {...area, mode: 'box', strength: 1},
    {...second, mode: 'box', strength: 1},
  ]);
  const visible: string[] = [];

  forEachPixel((x, y) => {
    const isInSecond = x >= 40 && x < 52 && y >= 30 && y < 40;
    if ((isInGrownArea(x, y) || isInSecond) && redacted(x, y) > 2) {
      visible.push(`${x},${y}`);
    }
  });

  t.deepEqual(visible, []);
});

test('black box covers the whole area and nothing else', async t => {
  const original = await renderFrame([]);
  const redacted = await renderFrame([{...area, mode: 'box', strength: 1}]);
  const visibleInArea: string[] = [];
  const changedOutside: string[] = [];

  forEachPixel((x, y) => {
    if (isInGrownArea(x, y) && redacted(x, y) > 2) {
      visibleInArea.push(`${x},${y}`);
    }

    if (!isInGrownArea(x, y) && redacted(x, y) !== original(x, y)) {
      changedOutside.push(`${x},${y}`);
    }
  });

  t.deepEqual(visibleInArea, []);
  t.deepEqual(changedOutside, []);
});

test('black box leaves no color in the area it covers', async t => {
  // The area has odd edges, where yuv420 video shares each pixel's color with its neighbor.
  const redacted = await renderFrame([{...area, mode: 'box', strength: 1}], {colors: true});
  const colored: string[] = [];

  forEachPixel((x, y) => {
    if (isInGrownArea(x, y) && redacted(x, y) > 2) {
      colored.push(`${x},${y}`);
    }
  });

  t.deepEqual(colored, []);
});

test('pixelate fills the whole area with blocks and leaves the rest alone', async t => {
  const original = await renderFrame([]);
  const redacted = await renderFrame([{...area, mode: 'pixelate', strength: 4}]);
  const outsideBlocks: string[] = [];
  const changedOutside: string[] = [];

  forEachPixel((x, y) => {
    if (isInGrownArea(x, y)) {
      // Blocks start at the grown area's corner (2, 4), so each pixel matches its block's first pixel.
      const blockX = 2 + (Math.floor((x - 2) / 4) * 4);
      const blockY = 4 + (Math.floor((y - 4) / 4) * 4);
      if (redacted(x, y) !== redacted(blockX, blockY)) {
        outsideBlocks.push(`${x},${y}`);
      }
    } else if (redacted(x, y) !== original(x, y)) {
      changedOutside.push(`${x},${y}`);
    }
  });

  t.deepEqual(outsideBlocks, []);
  t.deepEqual(changedOutside, []);
});

test('blur changes an area at the edge of an odd-sized frame and leaves the rest alone', async t => {
  // The area ends at the frame's right edge (x 62). Grown to even edges it would end at x 64,
  // one pixel past the frame, so crop has to stop at the edge.
  const width = 63;
  const height = 47;
  const edgeArea = {
    x: 54, y: 5, width: 9, height: 7,
  };
  const isInGrownEdgeArea = (x: number, y: number) => x >= 54 && y >= 4 && y < 12;
  const original = await renderFrame([], {width, height});
  const redacted = await renderFrame([{...edgeArea, mode: 'blur', strength: 4}], {width, height});
  let changedInArea = 0;
  const changedOutside: string[] = [];

  forEachPixel((x, y) => {
    if (redacted(x, y) === original(x, y)) {
      return;
    }

    if (isInGrownEdgeArea(x, y)) {
      changedInArea++;
    } else {
      changedOutside.push(`${x},${y}`);
    }
  }, width, height);

  t.true(changedInArea > 40, `only ${changedInArea} pixels changed`);
  t.deepEqual(changedOutside, []);
});

test('areas measured on a video with non-square pixels cover the same part of the stored frame', async t => {
  // A 64x48 frame with 4:3 pixels, which the editor shows 85 pixels wide.
  const frame = {sar: '4/3', shownSize: {width: 85, height: 48}};
  // Shown x 40–59 is stored x 30.1–45.2. Grown to even edges, it covers stored x 30–45.
  const shownArea = {
    x: 40, y: 8, width: 20, height: 10,
  };
  const isInStoredArea = (x: number, y: number) => x >= 30 && x < 46 && y >= 8 && y < 18;
  const original = await renderFrame([], frame);

  for (const mode of ['box', 'blur'] as const) {
    const redacted = await renderFrame([{...shownArea, mode, strength: 4}], frame);
    const visibleInArea: string[] = [];
    const changedOutside: string[] = [];

    forEachPixel((x, y) => {
      if (isInStoredArea(x, y) && mode === 'box' && redacted(x, y) > 2) {
        visibleInArea.push(`${x},${y}`);
      }

      if (!isInStoredArea(x, y) && redacted(x, y) !== original(x, y)) {
        changedOutside.push(`${x},${y}`);
      }
    });

    t.deepEqual(visibleInArea, [], `${mode} leaves part of the area visible`);
    t.deepEqual(changedOutside, [], `${mode} changes pixels outside the area`);
  }
});
