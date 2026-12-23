import fs from 'node:fs';
import {BrowserWindow, dialog} from 'electron';
import test from 'ava';
import sinon from 'sinon';
import tempy from 'tempy';
import type {Video} from '../main/video';
import {generatePreviewImage, saveSnapshot} from '../main/utils/image-preview';
import {createBrighteningVideo, getGrayPixel, stillRecordings} from './helpers/video-utils';
import {almostEquals} from './helpers/assertions';

test('a snapshot hides the areas', async t => {
  const inputPath = await createBrighteningVideo();
  const outputPath = tempy.file({extension: 'jpg'});
  (BrowserWindow as any).getFocusedWindow = () => undefined;
  (dialog as any).showSaveDialog = sinon.fake.resolves({filePath: outputPath});

  try {
    await saveSnapshot({filePath: inputPath} as Video, 1, {
      width: 320,
      height: 240,
      areas: [{
        x: 20, y: 20, width: 60, height: 40, mode: 'box', strength: 1,
      }],
    });

    // The area is bright in the source at 1 s, so a dark pixel means it was hidden.
    t.true(await getGrayPixel(inputPath, 50, 40, 1) > 50);
    t.true(await getGrayPixel(outputPath, 50, 40) < 10);
    // Outside the area, the snapshot matches the source's frame at 1 s.
    t.true(almostEquals(await getGrayPixel(outputPath, 200, 150), await getGrayPixel(inputPath, 200, 150, 1), 4));
  } finally {
    await fs.promises.rm(outputPath, {force: true});
    await fs.promises.unlink(inputPath);
  }
});

test('a snapshot replaces the file the user chose to overwrite', async t => {
  const inputPath = await createBrighteningVideo();
  const outputPath = tempy.file({extension: 'jpg'});
  await fs.promises.writeFile(outputPath, 'an older file');
  (BrowserWindow as any).getFocusedWindow = () => undefined;
  (dialog as any).showSaveDialog = sinon.fake.resolves({filePath: outputPath});

  try {
    await saveSnapshot({filePath: inputPath} as Video, 1);

    // JPEG files start with the bytes FF D8.
    const saved = await fs.promises.readFile(outputPath);
    t.deepEqual([...saved.subarray(0, 2)], [0xFF, 0xD8]);
  } finally {
    await fs.promises.rm(outputPath, {force: true});
    await fs.promises.unlink(inputPath);
  }
});

// The recording has a frame only where the screen changed: at 0 s, 0.5 s and 2 s. It ends at 5 s.
const stillTest = test.macro({
  async exec(t, time: number, frameTime: number) {
    const outputPath = tempy.file({extension: 'jpg'});
    (BrowserWindow as any).getFocusedWindow = () => undefined;
    (dialog as any).showSaveDialog = sinon.fake.resolves({filePath: outputPath});

    try {
      await saveSnapshot({filePath: stillRecordings.h264} as Video, time, {
        width: 320,
        height: 240,
        areas: [{
          x: 20, y: 20, width: 60, height: 40, mode: 'box', strength: 1,
        }],
      });

      t.true(almostEquals(await getGrayPixel(outputPath, 200, 150), await getGrayPixel(stillRecordings.h264, 200, 150, frameTime), 4));
      t.true(await getGrayPixel(outputPath, 50, 40) < 10);
    } finally {
      await fs.promises.rm(outputPath, {force: true});
    }
  },
  title: (_title, time, frameTime) => `a snapshot at ${time} s of a still recording shows the picture from ${frameTime} s`,
});

test(stillTest, 0, 0);
test(stillTest, 0.4, 0);
test(stillTest, 1, 0.5);
test(stillTest, 1.99, 0.5);
test(stillTest, 2, 2);
test(stillTest, 4, 2);

test('the preview image of an export hides its areas', async t => {
  const inputPath = await createBrighteningVideo();
  const preview = await generatePreviewImage(inputPath, {
    width: 320,
    height: 240,
    areas: [{
      x: 20, y: 20, width: 60, height: 40, mode: 'box', strength: 1,
    }],
  });

  try {
    t.truthy(preview);
    t.true(await getGrayPixel(preview!.path, 200, 150) > 30);
    t.true(await getGrayPixel(preview!.path, 50, 40) < 10);
  } finally {
    await fs.promises.rm(preview?.path ?? '', {force: true});
    await fs.promises.unlink(inputPath);
  }
});
