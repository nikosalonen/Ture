import fs from 'node:fs';
import {BrowserWindow, dialog} from 'electron';
import test from 'ava';
import sinon from 'sinon';
import tempy from 'tempy';
import type {Video} from '../main/video';
import {saveSnapshot} from '../main/utils/image-preview';
import {createBrighteningVideo, getGrayPixel} from './helpers/video-utils';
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
