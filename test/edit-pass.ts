import fs from 'node:fs';
import test from 'ava';
import {planEditPass, runEditPass} from '../main/converters/edit-pass';
import {createBrighteningVideo, getGrayPixel, getVideoMetadata} from './helpers/video-utils';
import {almostEquals} from './helpers/assertions';

const box = {
  x: 0, y: 0, width: 10, height: 10, mode: 'box', strength: 1,
} as const;
const redactions = {width: 100, height: 100, areas: [box]};

test('hidden areas without clips get their own pass, which keeps only the exported range', t => {
  t.deepEqual(planEditPass({startTime: 3, endTime: 10, redactions}), {pass: 'redactions', startTime: 0, endTime: 7});
});

test('clips take the timeline pass, which hides the areas too', t => {
  const clips = [
    {
      id: 'a', startTime: 0, endTime: 2, speed: 1,
    },
    {
      id: 'b', startTime: 4, endTime: 8, speed: 2,
    },
  ];

  // Clip a plays 2 s. Clip b is 4 s of the source at double speed, so it plays 2 s.
  t.deepEqual(planEditPass({
    startTime: 3, endTime: 10, clips, redactions,
  }), {pass: 'timeline', startTime: 0, endTime: 4});
});

test('without clips or areas no pass runs and the range stays', t => {
  t.deepEqual(planEditPass({startTime: 3, endTime: 10}), {pass: undefined, startTime: 3, endTime: 10});
  t.deepEqual(planEditPass({
    startTime: 3, endTime: 10, clips: [], redactions: {...redactions, areas: []},
  }), {pass: undefined, startTime: 3, endTime: 10});
});

// These run the passes on a real video, so they check what reaches ffmpeg, not only the plan.
const hiddenArea = {
  x: 20, y: 20, width: 60, height: 40, mode: 'box', strength: 1,
} as const;
const videoRedactions = {width: 320, height: 240, areas: [hiddenArea]};

const runOnBrighteningVideo = async (options: Parameters<typeof runEditPass>[0]['options']) => {
  const sourcePath = await createBrighteningVideo();
  const result = await runEditPass({inputPath: sourcePath, options, onProgress() {}});
  return {sourcePath, ...result};
};

test('runEditPass hides the areas and keeps only the exported range when there are no clips', async t => {
  // The editor's audio flag is false on purpose: the source's audio is kept anyway, unless muted.
  const result = await runOnBrighteningVideo({
    startTime: 0.5, endTime: 1.5, fps: 30, redactions: videoRedactions, shouldMute: false, hasAudio: false,
  });

  try {
    t.not(result.inputPath, result.sourcePath);
    t.like(result, {startTime: 0, endTime: 1});
    const metadata = await getVideoMetadata(result.inputPath);
    t.true(metadata.hasAudio);
    t.true(almostEquals(metadata.duration, 1, 0.1), `${metadata.duration} s long`);
    // The area is bright in the source from 0.5 s on, so a dark pixel means it was hidden.
    t.true(await getGrayPixel(result.inputPath, 50, 40, 0.5) < 10);
    t.true(await getGrayPixel(result.inputPath, 200, 150, 0.5) > 50);
  } finally {
    await fs.promises.unlink(result.inputPath);
    await fs.promises.unlink(result.sourcePath);
  }
});

test('runEditPass hides the areas in the timeline pass', async t => {
  const clips = [{
    id: 'only', startTime: 0.5, endTime: 1.5, speed: 1,
  }];
  const result = await runOnBrighteningVideo({
    startTime: 0, endTime: 2, fps: 30, clips, redactions: videoRedactions, shouldMute: true, hasAudio: true,
  });

  try {
    t.like(result, {startTime: 0, endTime: 1});
    const metadata = await getVideoMetadata(result.inputPath);
    t.false(metadata.hasAudio);
    t.true(await getGrayPixel(result.inputPath, 50, 40, 0.5) < 10);
  } finally {
    await fs.promises.unlink(result.inputPath);
    await fs.promises.unlink(result.sourcePath);
  }
});

test('runEditPass leaves the file and range alone when there is nothing to do', async t => {
  const inputPath = '/not/read.mp4';
  t.deepEqual(await runEditPass({
    inputPath, options: {
      startTime: 3, endTime: 10, fps: 30, shouldMute: false,
    }, onProgress() {},
  }), {inputPath, startTime: 3, endTime: 10});
});
