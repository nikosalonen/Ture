import fs from 'node:fs';
import path from 'node:path';
import test from 'ava';
import {execa} from 'execa';
import tempy from 'tempy';
import type {VideoRedaction} from '../main/common/types';
import {renderRedactions} from '../main/converters/redaction';
import {renderTimeline} from '../main/converters/timeline';
import {getVideoMetadata} from './helpers/video-utils';
import {almostEquals} from './helpers/assertions';

const ffmpegPath = require('ffmpeg-static') as string;

const input = path.resolve(__dirname, 'fixtures', 'input@2x.mp4');
const box: VideoRedaction = {
  x: 101, y: 61, width: 300, height: 200, mode: 'box', strength: 1,
};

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
    redactions: [box],
    hasAudio: true,
    duration: 2,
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

test('renderTimeline hides the area in every clip', async t => {
  const outputPath = await renderTimeline({
    inputPath: input,
    hasAudio: false,
    onProgress() {},
    redactions: [box, {
      ...box, x: 600, mode: 'pixelate', strength: 16,
    }],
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
