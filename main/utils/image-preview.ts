/* eslint-disable @stylistic/array-element-newline -- each ffmpeg flag stays on one line with its value */

import {BrowserWindow, dialog} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {execa} from 'execa';
import tempy from 'tempy';
import type {Video} from '../video';
import type {VideoRedactions} from '../common/types';
import {getRedactionFilters} from '../converters/redaction';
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

  try {
    await execa(ffmpegPath, [
      // Seeking before the input is fast and still exact: ffmpeg decodes from the keyframe before `time`
      // and drops the frames before it.
      '-ss', time.toString(),
      '-i', video.filePath,
      ...(redactions?.areas.length
        ? ['-filter_complex', getRedactionFilters(redactions, '0:v', 'snapshot').join(';'), '-map', '[snapshot]']
        : []),
      '-vframes', '1',
      snapshotPath,
    ]);
    await fs.promises.copyFile(snapshotPath, outputPath);
  } finally {
    await fs.promises.rm(snapshotPath, {force: true});
  }
};
