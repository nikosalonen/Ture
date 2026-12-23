import fs from 'node:fs';
import test from 'ava';
import tempy from 'tempy';
import type * as VideoModule from '../main/video';
import {Encoding} from '../main/common/types';
import {mockImport} from './helpers/mocks';
import {getVideoMetadata, stillRecordings} from './helpers/video-utils';

mockImport('./windows/manager', 'window-manager');

// Use require so the module loads after the mock above. Import statements
// are hoisted and would load it first.
// eslint-disable-next-line @typescript-eslint/naming-convention
const {Video} = require('../main/video') as typeof VideoModule;

// A copy, since a test deletes it.
const copyRecording = async (recording: string) => {
  const filePath = tempy.file({extension: 'mp4'});
  await fs.promises.copyFile(recording, filePath);
  return filePath;
};

test('an H.264 recording is its own preview', async t => {
  const filePath = stillRecordings.h264;

  t.is(await new Video({filePath}).whenPreviewReady(), filePath);
});

test('a deleted preview is made again', async t => {
  const filePath = stillRecordings.hevc;
  const video = new Video({filePath, encoding: Encoding.hevc});
  const oldPreviewPath = await video.whenPreviewReady();
  t.not(oldPreviewPath, filePath);
  t.is(await video.whenPreviewReady(), oldPreviewPath, 'an existing preview is used again');

  // The preview is a temporary file, and macOS deletes those after a few days.
  await fs.promises.unlink(oldPreviewPath!);
  // The editor can be asked for twice before the new preview is ready.
  const [previewPath, samePreviewPath] = await Promise.all([video.whenPreviewReady(), video.whenPreviewReady()]);

  t.is(samePreviewPath, previewPath);
  t.is(video.previewPath, previewPath);
  const {encoding} = await getVideoMetadata(previewPath!);
  t.is(encoding, 'h264');
});

test('a deleted recording has no preview', async t => {
  const filePath = await copyRecording(stillRecordings.h264);
  const video = new Video({filePath});
  await video.whenPreviewReady();

  await fs.promises.unlink(filePath);

  t.is(await video.whenPreviewReady(), undefined);
});
