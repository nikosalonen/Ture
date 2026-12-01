import test from 'ava';
import {execa} from 'execa';
import type {VideoRedaction} from '../main/common/types';
import {alignRedactionArea, getRedactionFilters} from '../main/converters/redaction';

const ffmpegPath = require('ffmpeg-static') as string;

const frameWidth = 64;
const frameHeight = 48;

// Renders one frame of ffmpeg's colorful test pattern through the filters and returns its brightness values.
const renderFrame = async (redactions: VideoRedaction[], width = frameWidth, height = frameHeight) => {
  const filters = [...getRedactionFilters(redactions, '0:v', 'redacted'), '[redacted]format=gray[gray]'];
  const {stdout} = await execa(ffmpegPath, [
    '-hide_banner',
    '-f',
    'lavfi',
    '-i',
    // Testsrc2 rounds odd sizes down to even ones, so the pattern is cropped to the size instead.
    `testsrc2=s=64x48:d=1,format=yuv420p,crop=w=${width}:h=${height}:x=0:y=0:exact=1`,
    '-filter_complex',
    filters.join(';'),
    '-map',
    '[gray]',
    '-frames:v',
    '1',
    '-f',
    'rawvideo',
    '-',
  ], {encoding: 'buffer'});

  return (x: number, y: number) => {
    const value = stdout[(y * width) + x];
    if (value === undefined) {
      throw new Error(`Pixel ${x},${y} is outside the ${width}x${height} frame`);
    }

    return value;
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

test('areas grow outward to even edges', t => {
  t.deepEqual(alignRedactionArea(area), {
    x: 2, y: 4, width: 10, height: 8,
  });
  t.deepEqual(alignRedactionArea({
    x: 4, y: 6, width: 10, height: 2,
  }), {
    x: 4, y: 6, width: 10, height: 2,
  });
  t.deepEqual(alignRedactionArea({
    x: -1, y: 0.5, width: 3, height: 1,
  }), {
    x: 0, y: 0, width: 2, height: 2,
  });
});

test('without areas the stream passes through', t => {
  t.deepEqual(getRedactionFilters([], '0:v', 'out'), ['[0:v]null[out]']);
  const empty: VideoRedaction = {
    ...area, width: 0, mode: 'box', strength: 1,
  };
  t.deepEqual(getRedactionFilters([empty], '0:v', 'out'), ['[0:v]null[out]']);
});

test('areas are chained in order', t => {
  const filters = getRedactionFilters([
    {...area, mode: 'box', strength: 1},
    {...area, mode: 'blur', strength: 6},
  ], '0:v', 'out');

  t.deepEqual(filters, [
    '[0:v]drawbox=x=2:y=4:w=10:h=8:color=black:t=fill[redact1]',
    '[redact1]split[redactBase1][redactSource1]',
    '[redactSource1]crop=x=2:y=4:w=\'min(10,iw-2)\':h=\'min(8,ih-4)\':exact=1,gblur=sigma=6[redactPatch1]',
    '[redactBase1][redactPatch1]overlay=x=2:y=4:format=auto[out]',
  ]);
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
  const original = await renderFrame([], width, height);
  const redacted = await renderFrame([{...edgeArea, mode: 'blur', strength: 3}], width, height);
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
