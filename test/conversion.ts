import fs from 'node:fs';
import ava from 'ava';
import type * as ConversionModule from '../main/conversion';
import type * as EncodingModule from '../main/utils/encoding';
import {Encoding, Format} from '../main/common/types';
import {mockImport} from './helpers/mocks';
import {createMaximumQualityVideo, getPixelFormat, getVideoMetadata} from './helpers/video-utils';

const test = ava.serial;

mockImport('../plugins/service-context', 'service-context');
mockImport('../plugins', 'plugins');
mockImport('../common/settings', 'settings');

// Use require so the modules load after the mocks above. Import statements
// are hoisted and would load them first.
// eslint-disable-next-line @typescript-eslint/naming-convention
const {default: Conversion} = require('../main/conversion') as typeof ConversionModule;
const {convertToH264} = require('../main/utils/encoding') as typeof EncodingModule;

let inputPath: string;

test.before(async () => {
  inputPath = await createMaximumQualityVideo();
});

test.after.always(async () => {
  await fs.promises.rm(inputPath, {force: true});
});

const options = {
  width: 320,
  height: 240,
  fps: 30,
  startTime: 0,
  endTime: 1,
  shouldCrop: true,
  shouldMute: false,
};

const createRecording = () => ({filePath: inputPath, title: 'Recording', encoding: Encoding.proRes422}) as any;

const exportTest = ava.macro({
  async exec(t, format: Format, encoding: string, pixelFormat: string | undefined) {
    const outputPath = await new Conversion(createRecording(), format, options).filePath();
    const metadata = await getVideoMetadata(outputPath);

    t.is(metadata.encoding, encoding);
    t.is(await getPixelFormat(outputPath), pixelFormat);
  },
  title: (_title, format) => `exports a Maximum quality recording as ${format}`,
});

// These recordings are ProRes with more color detail (4:2:2, 10 bit) than most players can show
// in the video formats.
test(exportTest, Format.mp4, 'h264', 'yuv420p');
test(exportTest, Format.hevc, 'hevc', 'yuv420p');
test(exportTest, Format.webm, 'vp9', 'yuv420p');
test(exportTest, Format.av1, 'av1', 'yuv420p');
test(exportTest, Format.gif, 'gif', 'bgra');
test(exportTest, Format.apng, 'apng', 'rgb24');

test('exports a Maximum quality recording with timeline edits', async t => {
  const outputPath = await new Conversion(createRecording(), Format.mp4, {
    ...options,
    hasAudio: true,
    clips: [{
      id: 'clip', startTime: 0, endTime: 0.5, speed: 1,
    }],
  }).filePath();

  t.is(await getPixelFormat(outputPath), 'yuv420p');
});

test('the preview of a Maximum quality recording is H.264 that Chromium can play', async t => {
  const previewPath = await convertToH264(inputPath);

  const metadata = await getVideoMetadata(previewPath);

  t.is(metadata.encoding, 'h264');
  t.is(await getPixelFormat(previewPath), 'yuv420p');
});
