/* eslint-disable @stylistic/array-element-newline -- each ffmpeg flag stays on one line with its value */

import path from 'node:path';
import {execa} from 'execa';
import tempy from 'tempy';
import {timestampToMilliseconds} from '../common/time';
import ffmpegPath from './ffmpeg-path';

export const getEncoding = async (filePath: string) => {
  try {
    await execa(ffmpegPath, ['-i', filePath]);
    return undefined;
  } catch (error) {
    return /: Video: (.*?) \(/.exec((error as any)?.stderr)?.[1];
  }
};

// The length of the whole file, in seconds.
const getDuration = async (filePath: string) => {
  const {stderr} = await execa(ffmpegPath, ['-i', filePath], {reject: false});
  const duration = /Duration: (\d+:\d\d:\d\d\.\d+)/.exec(stderr)?.[1];
  return duration === undefined ? undefined : timestampToMilliseconds(duration) / 1000;
};

// A frame's length normally comes from the next frame, so ffmpeg guesses the last one. On a recording
// that ends with a still screen, the guess can be seconds off. So this gives the last frame the rest of
// the recording. That needs times in milliseconds, since ffmpeg counts in whole frames by default, and
// frames in the order they play in (`-bf 0`). Repeating frames would work too, but takes much longer.
const getLastFrameArgs = (duration: number) => [
  '-fps_mode', 'vfr',
  '-enc_time_base', '1:1000',
  '-video_track_timescale', '1000',
  '-bf', '0',
  '-bsf:v', String.raw`setts=duration=max(1\,${duration}/TB-PTS)`,
];

export const convertToH264 = async (inputPath: string) => {
  const outputPath = tempy.file({extension: path.extname(inputPath)});
  const duration = await getDuration(inputPath);

  await execa(ffmpegPath, [
    '-i', inputPath,
    // Chromium can't play every kind of H.264, but it plays 4:2:0 color. That needs an even width and height.
    '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p',
    '-vcodec', 'libx264',
    '-crf', '27',
    '-preset', 'veryfast',
    ...(duration === undefined ? [] : getLastFrameArgs(duration)),
    '-c:a', 'copy',
    outputPath,
  ]);

  return outputPath;
};
