/* eslint-disable @stylistic/array-element-newline -- each ffmpeg flag stays on one line with its value */

import {BrowserWindow, dialog} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {execa} from 'execa';
import tempy from 'tempy';
import type {Video} from '../video';
import type {VideoRedactions} from '../common/types';
import {getRedactionFilters} from '../converters/redaction';
import {getSteadyFramesFilter} from '../converters/utils';
import {generateTimestampedName} from './timestamped-name';
import ffmpegPath from './ffmpeg-path';

const getBase64 = async (imagePath: string) => {
  const image = await fs.promises.readFile(imagePath);
  return `data:image/jpeg;base64,${image.toString('base64')}`;
};

// The first frame of the video, with `redactions` hidden when given.
export const generatePreviewImage = async (filePath: string, redactions?: VideoRedactions): Promise<{path: string; data: string} | undefined> => {
  const previewPath = tempy.file({extension: '.jpg'});

  try {
    await execa(ffmpegPath, [
      '-ss', '0',
      '-i', filePath,
      ...(redactions?.areas.length
        ? ['-filter_complex', getRedactionFilters(redactions, '0:v', 'preview').join(';'), '-map', '[preview]']
        : []),
      '-t', '1',
      '-vframes', '1',
      '-f', 'image2',
      previewPath,
    ]);
  } catch {
    return;
  }

  try {
    return {
      path: previewPath,
      data: await getBase64(previewPath),
    };
  } catch {
    return {
      path: previewPath,
      data: '',
    };
  }
};

// How exactly a snapshot finds its moment, in steps per second. Recordings have at most 60 frames per second.
const snapshotStepsPerSecond = 200;

// Ffmpeg writes to a temporary file first. A failed snapshot then leaves nothing at the chosen path,
// and a file the user chose to replace is only replaced once the snapshot is ready. Writing straight
// to an existing file made ffmpeg wait forever for an answer to its own "Overwrite?" question.
export const saveSnapshot = async (video: Video, time: number, redactions?: VideoRedactions) => {
  const {filePath: outputPath} = await dialog.showSaveDialog(BrowserWindow.getFocusedWindow()!, {
    defaultPath: generateTimestampedName('Snapshot', '.jpg'),
  });

  if (!outputPath) {
    return;
  }

  const snapshotPath = tempy.file({extension: path.extname(outputPath) || '.jpg'});
  // The frame on screen at `time` can be much older, since recordings only have a frame where the screen
  // changed. So this repeats the frames up to `time`, and a second more so that rounding can't leave a gap.
  const onScreenFilter = `${getSteadyFramesFilter(snapshotStepsPerSecond, time + 1)},trim=start=0`;

  try {
    await execa(ffmpegPath, [
      // Seeking before the input is fast, since ffmpeg only reads from the keyframe before `time`. The
      // frames from there to `time` get negative times. `-noaccurate_seek` keeps them, since the last of
      // them is the one on screen.
      '-noaccurate_seek',
      '-ss', time.toString(),
      '-i', video.filePath,
      '-filter_complex', [
        `[0:v]${onScreenFilter}[onScreen]`,
        ...getRedactionFilters(redactions ?? {width: 0, height: 0, areas: []}, 'onScreen', 'snapshot'),
      ].join(';'),
      '-map', '[snapshot]',
      '-vframes', '1',
      snapshotPath,
    ]);
    await fs.promises.copyFile(snapshotPath, outputPath);
  } finally {
    await fs.promises.rm(snapshotPath, {force: true});
  }
};
