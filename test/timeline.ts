import fs from 'node:fs';
import path from 'node:path';
import test from 'ava';
import {renderTimeline} from '../main/converters/timeline';
import {createMostlyStillVideo, getFrameCount, getVideoMetadata} from './helpers/video-utils';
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
