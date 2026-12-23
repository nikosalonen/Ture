import fs from 'node:fs';
import path from 'node:path';
import test from 'ava';
import {renderTimeline} from '../main/converters/timeline';
import {
  createMostlyStillVideo,
  getFrameCount,
  getGrayPixel,
  getVideoMetadata,
  stillRecordings,
} from './helpers/video-utils';
import {almostEquals} from './helpers/assertions';

test('timeline composes split clips at different speeds with audio', async t => {
  const outputPath = await renderTimeline({
    inputPath: path.resolve(__dirname, 'fixtures', 'input@2x.mp4'),
    hasAudio: true,
    onProgress() {},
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
    t.true(metadata.hasAudio);
    // 1 s at double speed plus 1 s at normal speed.
    t.true(almostEquals(metadata.duration, 1.5, 0.15));
  } finally {
    await fs.promises.unlink(outputPath);
  }
});

// The recorder only writes a frame when the screen changes, so a still part has no frames of its own.
const stillPartTest = test.macro({
  async exec(t, startTime: number, endTime: number) {
    const inputPath = await createMostlyStillVideo();
    const outputPath = await renderTimeline({
      inputPath,
      hasAudio: true,
      onProgress() {},
      clips: [{
        id: 'clip', startTime, endTime, speed: 1,
      }],
    });

    try {
      const frameCount = await getFrameCount(outputPath);
      t.true(almostEquals(frameCount / 60, endTime - startTime, 0.05), `${frameCount} frames`);
    } finally {
      await fs.promises.unlink(inputPath);
      await fs.promises.unlink(outputPath);
    }
  },
  title: (_title, startTime, endTime) => `timeline keeps the full length of a still screen from ${startTime} s to ${endTime} s`,
});

// The screen changes only at 0 s and at 2 s, and the recording ends at 4 s.
test(stillPartTest, 1, 3);
test(stillPartTest, 0.5, 1.5);
test(stillPartTest, 2.5, 3.9);

test('timeline shows the picture that was on screen at each moment of a clip', async t => {
  const inputPath = stillRecordings.h264;
  const outputPath = await renderTimeline({
    inputPath,
    hasAudio: false,
    onProgress() {},
    clips: [
      {
        id: 'slow', startTime: 1, endTime: 3, speed: 1,
      },
      {
        id: 'fast', startTime: 0, endTime: 1, speed: 2,
      },
    ],
  });

  try {
    const [dark, gray, light] = await Promise.all([0, 0.5, 2].map(async time => getGrayPixel(inputPath, 200, 150, time)));
    t.true(dark! + 50 < gray! && gray! + 50 < light!, `gray ${dark}, ${gray} and ${light}`);

    // The screen changes at 2 s, which is 1 s into the first clip. In the second clip, which starts at
    // 2 s and plays at double speed, it changes after 0.25 s.
    for (const [time, expected] of [[0.5, gray], [1.5, light], [2.1, dark], [2.4, gray]] as Array<[number, number]>) {
      const pixel = await getGrayPixel(outputPath, 200, 150, time);
      t.true(almostEquals(pixel, expected, 5), `gray ${pixel} at ${time} s, not ${expected}`);
    }
  } finally {
    await fs.promises.unlink(outputPath);
  }
});
