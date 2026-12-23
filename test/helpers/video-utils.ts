import path from 'node:path';
import {execa} from 'execa';
import tempy from 'tempy';
import {timestampToMilliseconds} from '../../main/common/time';

const ffmpegPath = require('ffmpeg-static');

const getDuration = (text: string): number => {
  const durationString = /Duration: ([\d.:]*)/.exec(text)?.[1];
  return timestampToMilliseconds(durationString) / 1000;
};

const getEncoding = (text: string) => /Stream.*Video: (.*?)[ ,]/.exec(text)?.[1];

const getFps = (text: string) => {
  const fpsString = /, ([\d.]+) fps/.exec(text)?.[1];
  return Number.parseFloat(fpsString!);
};

const getSize = (text: string) => {
  const sizeText = /Video:.*?, (\d*x\d*)/.exec(text)?.[1] ?? '';
  const [width = '', height = ''] = sizeText.split('x', 2);
  return {
    width: Number.parseFloat(width),
    height: Number.parseFloat(height),
  };
};

const getHasAudio = (text: string) => /Stream #.*: Audio/.test(text);

export const getVideoMetadata = async (filePath: string): Promise<{
  duration: number;
  encoding: string;
  fps: number;
  size: {width: number; height: number};
  hasAudio: boolean;
}> => {
  try {
    await execa(ffmpegPath, ['-i', filePath]);
  } catch (error) {
    const {stderr} = error as any;
    return {
      duration: getDuration(stderr),
      encoding: getEncoding(stderr)!,
      fps: getFps(stderr),
      size: getSize(stderr),
      hasAudio: getHasAudio(stderr),
    };
  }

  // `ffmpeg -i` with no output file always exits with an error.
  throw new Error('Expected ffmpeg to fail without an output file');
};

// A 320x240 video, two seconds of gray that brightens steadily from mid-dark, with a tone. Each frame shows its own
// time, so a check can tell which part of the source ended up where.
export const createBrighteningVideo = async () => {
  const outputPath = tempy.file({extension: 'mp4'});
  await execa(ffmpegPath, [
    '-f',
    'lavfi',
    '-i',
    'color=c=black:s=320x240:r=60:d=2,format=yuv420p,geq=lum=\'60+T*80\':cb=128:cr=128',
    '-f',
    'lavfi',
    '-i',
    'sine=d=2',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-c:a',
    'aac',
    '-shortest',
    outputPath,
  ]);
  return outputPath;
};

// The brightness of one pixel of a 320 pixel wide image, or of a video's frame at `time`.
export const getGrayPixel = async (filePath: string, x: number, y: number, time?: number) => {
  const {stdout} = await execa(ffmpegPath, [
    ...(time === undefined ? [] : ['-ss', time.toString()]),
    '-i',
    filePath,
    '-frames:v',
    '1',
    '-vf',
    'format=gray',
    '-f',
    'rawvideo',
    '-',
  ], {encoding: 'buffer'});
  return stdout[(y * 320) + x]!;
};

// The brightest pixel inside `area` of a 320 pixel wide video's frame at `time`.
export const getBrightestPixel = async (filePath: string, area: {x: number; y: number; width: number; height: number}, time: number) => {
  const {stdout} = await execa(ffmpegPath, [
    '-ss', time.toString(), '-i', filePath, '-frames:v', '1', '-vf', 'format=gray', '-f', 'rawvideo', '-',
  ], {encoding: 'buffer'});
  let brightest = 0;
  for (let {y} = area; y < area.y + area.height; y++) {
    for (let {x} = area; x < area.x + area.width; x++) {
      brightest = Math.max(brightest, stdout[(y * 320) + x] ?? 255);
    }
  }

  return brightest;
};

// A 4 second video with sound that has only two frames, one at 0 s and one at 2 s, like a
// recording of a screen that changed once.
export const createMostlyStillVideo = async () => {
  const outputPath = tempy.file({extension: 'mp4'});
  await execa(ffmpegPath, [
    '-f',
    'lavfi',
    '-i',
    'testsrc2=s=320x240:r=30:d=4',
    '-f',
    'lavfi',
    '-i',
    'sine=d=4',
    '-vf',
    'select=\'eq(n,0)+eq(n,60)\'',
    '-fps_mode',
    'vfr',
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    outputPath,
  ]);
  return outputPath;
};

// These have the exact layout of the recorder's files, which ffmpeg can't write. They are 5 seconds long,
// have no sound, and have a frame only at 0 s (dark gray), 0.5 s (gray) and 2 s (light gray).
// fixtures/make-still-recordings.swift makes them.
export const stillRecordings = {
  h264: path.resolve(__dirname, '..', 'fixtures', 'still.mp4'),
  hevc: path.resolve(__dirname, '..', 'fixtures', 'still-hevc.mp4'),
  proRes: path.resolve(__dirname, '..', 'fixtures', 'still-prores.mov'),
};

// One second of video with sound in ProRes 422, the codec of Maximum quality recordings.
export const createMaximumQualityVideo = async () => {
  const outputPath = tempy.file({extension: 'mov'});
  await execa(ffmpegPath, [
    '-f',
    'lavfi',
    '-i',
    'testsrc2=s=320x240:r=30:d=1',
    '-f',
    'lavfi',
    '-i',
    'sine=d=1',
    '-c:v',
    'prores_ks',
    '-pix_fmt',
    'yuv422p10le',
    '-c:a',
    'aac',
    outputPath,
  ]);
  return outputPath;
};

// Counts how often a player with a fixed frame rate shows a frame, so gaps count as repeated frames.
// With `isExact`, it counts only the frames that the file has.
export const getFrameCount = async (filePath: string, {isExact = false}: {isExact?: boolean} = {}) => {
  const {stderr} = await execa(ffmpegPath, ['-i', filePath, '-map', '0:v', ...(isExact ? ['-fps_mode', 'passthrough'] : []), '-f', 'null', '-'], {reject: false});
  return Number(stderr.matchAll(/frame=\s*(\d+)/g).toArray().at(-1)?.[1] ?? 0);
};

// Such as 'yuv420p'. The stream line looks like `Video: h264 (High) (avc1 / 0x31637661), yuv420p(progressive), 320x240`.
export const getPixelFormat = async (filePath: string) => {
  const {stderr} = await execa(ffmpegPath, ['-i', filePath], {reject: false});
  return /Video: .*?, ((?:yuv|gbr|rgb|bgr|pal|gray)\w*)/.exec(stderr)?.[1];
};
