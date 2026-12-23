import fs from 'node:fs';
import path from 'node:path';
import ava from 'ava';
import {execa} from 'execa';
import tempy from 'tempy';
import type * as ConvertersModule from '../main/converters';
import type * as EncodingModule from '../main/utils/encoding';
import {Format} from '../main/common/types';
import type * as PluginsMock from './mocks/plugins';
import {mockImport} from './helpers/mocks';
import {
  getFrameCount,
  getGrayPixel,
  getVideoMetadata,
  stillRecordings,
} from './helpers/video-utils';
import {almostEquals} from './helpers/assertions';

// The recorder only writes a frame when the screen changes, so a still part has no frames. These
// recordings change at 0.5 s and at 2 s, and end at 5 s.
const test = ava.serial;

mockImport('../plugins/service-context', 'service-context');
const {plugins} = mockImport('../plugins', 'plugins') as typeof PluginsMock;
mockImport('../common/settings', 'settings');

// Use require so the modules load after the mocks above. Import statements
// are hoisted and would load them first.
const ffmpegPath: string = require('ffmpeg-static');
const {convertTo} = require('../main/converters') as typeof ConvertersModule;
const {convertToH264} = require('../main/utils/encoding') as typeof EncodingModule;

const inputPath = stillRecordings.h264;
// The gray of the picture that a player shows at `time`.
const getPixelOnScreen = async (filePath: string, time: number) => {
  const {stdout} = await execa(ffmpegPath, [
    '-i', filePath, '-vf', `fps=20,trim=start=${time},format=gray`, '-frames:v', '1', '-f', 'rawvideo', '-',
  ], {encoding: 'buffer'});
  return stdout[0];
};

const fps = 10;

const exportRange = async (format: Format, startTime: number, endTime: number, editService?: {pluginName: string; serviceTitle: string}) => convertTo(format, {
  inputPath,
  defaultFileName: 'Recording',
  width: 320,
  height: 240,
  fps,
  startTime,
  endTime,
  shouldCrop: true,
  shouldMute: false,
  onProgress() {},
  onCancel() {},
  ...(editService && {editService}),
});

const exportTest = ava.macro({
  async exec(t, format: Format) {
    // The whole recording, a part with a change in it, and two parts without any.
    for (const [startTime, endTime] of [[0, 5], [1, 3], [0.7, 1.7], [3, 4]] as const) {
      const outputPath = await exportRange(format, startTime, endTime);
      const frameCount = await getFrameCount(outputPath);
      t.true(almostEquals(frameCount, (endTime - startTime) * fps, 1), `${startTime} s to ${endTime} s has ${frameCount} frames`);
    }
  },
  title: (_title, format) => `${format} exports keep the still parts of a recording`,
});

test(exportTest, Format.mp4);
test(exportTest, Format.hevc);
test(exportTest, Format.webm);
test(exportTest, Format.av1);
test(exportTest, Format.gif);
test(exportTest, Format.apng);

test('an export shows the picture that was on screen at each moment', async t => {
  const outputPath = await exportRange(Format.mp4, 1, 3);

  // The screen changes at 2 s, which is 1 s into the export.
  t.true(almostEquals(await getGrayPixel(outputPath, 200, 150, 0.5), await getGrayPixel(inputPath, 200, 150, 0.5), 5));
  t.true(almostEquals(await getGrayPixel(outputPath, 200, 150, 1.5), await getGrayPixel(inputPath, 200, 150, 2), 5));
});

test('an edit plugin gets the still parts too', async t => {
  let pluginFrameCount = 0;
  plugins.editPlugins = [{
    name: 'plugin',
    editServices: [{
      title: 'Copy',
      async action({options}: any) {
        pluginFrameCount = await getFrameCount(options.inputPath, {isExact: true});
        await fs.promises.copyFile(options.inputPath, options.outputPath);
      },
    }],
  }];

  try {
    const outputPath = await exportRange(Format.mp4, 3, 4, {pluginName: 'plugin', serviceTitle: 'Copy'});

    t.true(almostEquals(pluginFrameCount, fps, 1));
    t.true(almostEquals(await getFrameCount(outputPath), fps, 1));
  } finally {
    plugins.editPlugins = [];
  }
});

const previewTest = ava.macro({
  async exec(t, sourcePath: string) {
    const previewPath = await convertToH264(sourcePath);

    try {
      const {duration, encoding} = await getVideoMetadata(previewPath);
      t.is(encoding, 'h264');
      t.true(almostEquals(duration, 5, 0.02));
      // Repeating frames would keep the length too, but a long recording would be slow to open.
      t.is(await getFrameCount(previewPath, {isExact: true}), 3);
      // The screen changes at the same moments.
      for (const time of [0.2, 0.7, 1.8, 2.2]) {
        const [pixel, expected] = await Promise.all([previewPath, sourcePath].map(async file => getPixelOnScreen(file, time)));
        t.true(almostEquals(pixel!, expected!, 5), `gray ${pixel} at ${time} s, not ${expected}`);
      }
    } finally {
      await fs.promises.unlink(previewPath);
    }
  },
  title: (_title, sourcePath: string) => `the preview of ${path.basename(sourcePath)} is as long as the recording`,
});

test(previewTest, stillRecordings.hevc);
test(previewTest, stillRecordings.proRes);

test('the preview of a still recording with sound is as long as the recording', async t => {
  const sourcePath = tempy.file({extension: 'mp4'});
  await execa(ffmpegPath, [
    '-i', stillRecordings.hevc, '-f', 'lavfi', '-i', 'sine=d=5', '-c:v', 'copy', '-c:a', 'aac', sourcePath,
  ]);
  const previewPath = await convertToH264(sourcePath);

  try {
    const {duration, hasAudio} = await getVideoMetadata(previewPath);
    t.true(hasAudio);
    t.true(almostEquals(duration, 5, 0.05));
  } finally {
    await fs.promises.unlink(sourcePath);
    await fs.promises.unlink(previewPath);
  }
});
