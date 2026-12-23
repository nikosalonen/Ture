/* eslint-disable @stylistic/array-element-newline -- each ffmpeg flag stays on one line with its value */

import path from 'node:path';
import {execa} from 'execa';
import tempy from 'tempy';
import ffmpegPath from './ffmpeg-path';

export const getEncoding = async (filePath: string) => {
  try {
    await execa(ffmpegPath, ['-i', filePath]);
    return undefined;
  } catch (error) {
    return /: Video: (.*?) \(/.exec((error as any)?.stderr)?.[1];
  }
};

// `ffmpeg -i original.mp4 -vf … -vcodec libx264 -crf 27 -preset veryfast -c:a copy output.mp4`
export const convertToH264 = async (inputPath: string) => {
  const outputPath = tempy.file({extension: path.extname(inputPath)});

  await execa(ffmpegPath, [
    '-i', inputPath,
    // Chromium needs 4:2:0 color to play H.264, and that needs an even width and height.
    '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p',
    '-vcodec', 'libx264',
    '-crf', '27',
    '-preset', 'veryfast',
    '-c:a', 'copy',
    outputPath,
  ]);

  return outputPath;
};
