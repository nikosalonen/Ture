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

export const getVideoMetadata = async (path: string): Promise<{
  duration: number;
  encoding: string;
  fps: number;
  size: {width: number; height: number};
  hasAudio: boolean;
}> => {
  try {
    await execa(ffmpegPath, ['-i', path]);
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
