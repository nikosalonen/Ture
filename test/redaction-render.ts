import fs from 'node:fs';
import path from 'node:path';
import test from 'ava';
import {execa} from 'execa';
import tempy from 'tempy';
import type {VideoRedaction} from '../main/common/types';
import {renderRedactions} from '../main/converters/redaction';
import {renderTimeline} from '../main/converters/timeline';
import {
  createBrighteningVideo,
  getBrightestPixel,
  getFrameCount,
  getGrayPixel,
  getVideoMetadata,
  stillRecordings,
} from './helpers/video-utils';
import {almostEquals} from './helpers/assertions';

const ffmpegPath = require('ffmpeg-static') as string;

const input = path.resolve(__dirname, 'fixtures', 'input@2x.mp4');
const box: VideoRedaction = {
  x: 101, y: 61, width: 300, height: 200, mode: 'box', strength: 1,
};
// The fixture's pixels are square, so the editor shows it at its stored size.
const fixtureSize = {width: 3358, height: 1874};

// Returns the brightest pixel inside the box (shrunk a little, since video compression blurs its edges)
// in the frame at `time`.
const getBrightestPixelInBox = async (videoPath: string, time: number) => {
  const {size} = await getVideoMetadata(videoPath);
  const {stdout} = await execa(ffmpegPath, [
    '-ss',
    time.toString(),
    '-i',
    videoPath,
    '-frames:v',
    '1',
    '-vf',
    'format=gray',
    '-f',
    'rawvideo',
    '-',
  ], {encoding: 'buffer'});

  let brightest = 0;
  for (let y = box.y + 4; y < box.y + box.height - 4; y++) {
    for (let x = box.x + 4; x < box.x + box.width - 4; x++) {
      brightest = Math.max(brightest, stdout[(y * size.width) + x] ?? 255);
    }
  }

  return brightest;
};

test('renderRedactions hides the area for the whole video and keeps its length and audio', async t => {
  // Two seconds of the fixture, so the test stays quick. Copying the streams instead of encoding them
  // leaves this fixture's video 5 seconds long.
  const shortInput = tempy.file({extension: 'mp4'});
  await execa(ffmpegPath, ['-i', input, '-t', '2', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', shortInput]);
  // The area is bright in the original, so a dark result means it was hidden.
  t.true(await getBrightestPixelInBox(shortInput, 0.2) > 100);

  const outputPath = await renderRedactions({
    inputPath: shortInput,
    redactions: {...fixtureSize, areas: [box]},
    keepAudio: true,
    startTime: 0,
    endTime: 2,
    fps: 30,
    onProgress() {},
  });

  try {
    const metadata = await getVideoMetadata(outputPath);
    t.true(metadata.hasAudio);
    t.true(almostEquals(metadata.duration, 2, 0.15));
    t.true(await getBrightestPixelInBox(outputPath, 0.2) < 30);
    t.true(await getBrightestPixelInBox(outputPath, 1.8) < 30);
  } finally {
    await fs.promises.unlink(outputPath);
    await fs.promises.unlink(shortInput);
  }
});

test('renderRedactions keeps only the exported range', async t => {
  const inputPath = await createBrighteningVideo();
  const outputPath = await renderRedactions({
    inputPath,
    redactions: {
      width: 320,
      height: 240,
      // Odd edges, so the check below covers pixels that sit next to visible ones in the color data.
      areas: [{
        x: 21, y: 21, width: 59, height: 39, mode: 'box', strength: 1,
      }],
    },
    keepAudio: true,
    startTime: 0.5,
    endTime: 1.5,
    fps: 30,
    onProgress() {},
  });

  try {
    const metadata = await getVideoMetadata(outputPath);
    t.true(metadata.hasAudio);
    t.true(almostEquals(metadata.duration, 1, 0.1), `${metadata.duration} s long`);
    // 0.1 s into the result is 0.6 s into the source, which is much brighter than the source at 0.1 s.
    const pixel = await getGrayPixel(outputPath, 200, 150, 0.1);
    t.true(almostEquals(pixel, await getGrayPixel(inputPath, 200, 150, 0.6), 2), `gray ${pixel}`);
    t.true(pixel > await getGrayPixel(inputPath, 200, 150, 0.1) + 30, `gray ${pixel}`);
    // Every pixel of the area, edges included, after the video was encoded.
    const brightest = await getBrightestPixel(outputPath, {
      x: 21, y: 21, width: 59, height: 39,
    }, 0.1);
    t.true(brightest < 20, `brightest pixel in the area is ${brightest}`);
  } finally {
    await fs.promises.unlink(outputPath);
    await fs.promises.unlink(inputPath);
  }
});

test('renderRedactions keeps the still parts of a recording', async t => {
  const inputPath = stillRecordings.h264;
  const outputPath = await renderRedactions({
    inputPath,
    redactions: {
      width: 320,
      height: 240,
      areas: [{
        x: 20, y: 20, width: 60, height: 40, mode: 'box', strength: 1,
      }],
    },
    keepAudio: true,
    startTime: 1,
    endTime: 3,
    fps: 30,
    onProgress() {},
  });

  try {
    t.true(almostEquals(await getFrameCount(outputPath), 60, 1));
    // The screen changes at 2 s, which is 1 s into the result.
    t.true(almostEquals(await getGrayPixel(outputPath, 200, 150, 0.5), await getGrayPixel(inputPath, 200, 150, 0.5), 5));
    t.true(almostEquals(await getGrayPixel(outputPath, 200, 150, 1.5), await getGrayPixel(inputPath, 200, 150, 2), 5));
    t.true(await getGrayPixel(outputPath, 50, 40, 0.5) < 10);
  } finally {
    await fs.promises.unlink(outputPath);
  }
});

test('renderRedactions keeps audio only when asked, and works on a video without audio', async t => {
  const area = {
    x: 20, y: 20, width: 60, height: 40, mode: 'box', strength: 1,
  } as const;
  const silentPath = tempy.file({extension: 'mp4'});
  await execa(ffmpegPath, ['-f', 'lavfi', '-i', 'color=c=gray:s=320x240:r=30:d=1', '-c:v', 'libx264', '-preset', 'ultrafast', silentPath]);
  const withAudioPath = await createBrighteningVideo();
  const render = async (inputPath: string, keepAudio: boolean) => renderRedactions({
    inputPath,
    redactions: {width: 320, height: 240, areas: [area]},
    keepAudio,
    startTime: 0,
    endTime: 1,
    fps: 30,
    onProgress() {},
  });

  const outputs = [await render(silentPath, true), await render(withAudioPath, false)];

  try {
    const metadata = await Promise.all(outputs.map(async outputPath => getVideoMetadata(outputPath)));
    t.deepEqual(metadata.map(({hasAudio}) => hasAudio), [false, false]);
  } finally {
    await Promise.all([...outputs, silentPath, withAudioPath].map(async filePath => fs.promises.unlink(filePath)));
  }
});

test('renderTimeline hides the area in every clip', async t => {
  const outputPath = await renderTimeline({
    inputPath: input,
    hasAudio: false,
    onProgress() {},
    redactions: {
      ...fixtureSize,
      // The pixelated area makes the timeline chain a second filter of another kind. The fixture is one
      // flat gray there, so pixelating changes nothing to check, and only the box is checked.
      areas: [box, {
        ...box, x: 600, mode: 'pixelate', strength: 16,
      }],
    },
    clips: [
      {
        id: 'first', startTime: 0, endTime: 1, speed: 2,
      },
      {
        id: 'last', startTime: 2, endTime: 3, speed: 1,
      },
    ],
  });

  try {
    const metadata = await getVideoMetadata(outputPath);
    t.true(almostEquals(metadata.duration, 1.5, 0.15));
    // One frame from each clip.
    t.true(await getBrightestPixelInBox(outputPath, 0.2) < 30);
    t.true(await getBrightestPixelInBox(outputPath, 1.2) < 30);
  } finally {
    await fs.promises.unlink(outputPath);
  }
});

test('renderTimeline hides the area in a single clip and keeps its audio', async t => {
  const inputPath = await createBrighteningVideo();
  const outputPath = await renderTimeline({
    inputPath,
    hasAudio: true,
    onProgress() {},
    redactions: {
      width: 320,
      height: 240,
      areas: [{
        x: 20, y: 20, width: 60, height: 40, mode: 'box', strength: 1,
      }],
    },
    clips: [{
      id: 'only', startTime: 0.5, endTime: 1.5, speed: 1,
    }],
  });

  try {
    const metadata = await getVideoMetadata(outputPath);
    t.true(metadata.hasAudio);
    t.true(almostEquals(metadata.duration, 1, 0.1), `${metadata.duration} s long`);
    // The area is bright in the source at this point, so a dark pixel means it was hidden.
    t.true(await getGrayPixel(inputPath, 50, 40, 1) > 50);
    t.true(await getGrayPixel(outputPath, 50, 40, 0.5) < 10);
  } finally {
    await fs.promises.unlink(outputPath);
    await fs.promises.unlink(inputPath);
  }
});
