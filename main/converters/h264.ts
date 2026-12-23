/* eslint-disable @stylistic/function-call-argument-newline -- each ffmpeg flag stays on one line with its value */
import os from 'node:os';
import fs from 'node:fs';
import PCancelable from 'p-cancelable';
import tempy from 'tempy';
import {settings} from '../common/settings';
import {Format} from '../common/types';
import {compress, convert} from './process';
import {
  areDimensionsEven,
  conditionalArgs,
  getSteadyFramesFilter,
  makeEven,
  type ConvertOptions,
} from './utils';

// Without a cut, the input is the output of an edit plugin, which got a video with steady frames.
const getFramesFilter = ({fps, endTime}: ConvertOptions, isCut: boolean) => isCut ? getSteadyFramesFilter(fps, endTime) : `fps=${fps}`;

// The filter for GIF and APNG. `-s` would resize too, but less sharp.
const getSharpFilter = (options: ConvertOptions) => `${getFramesFilter(options, options.shouldCrop)}${options.shouldCrop ? `,scale=${options.width}:${options.height}:flags=lanczos` : ''}`;

// `time ffmpeg -i original.mp4 -vf fps=30,scale=480:-1::flags=lanczos,palettegen palette.png`
// `time ffmpeg -i original.mp4 -i palette.png -filter_complex 'fps=30,scale=-1:-1:flags=lanczos[x]; [x][1:v]paletteuse' palette.gif`
const convertToGif = PCancelable.fn(async (options: ConvertOptions, onCancel: PCancelable.OnCancelFunction) => {
  const palettePath = tempy.file({extension: 'png'});

  const paletteProcess = convert(palettePath, {}, conditionalArgs(
    '-i', options.inputPath,
    '-vf', `fps=${options.fps}${options.shouldCrop ? `,scale=${options.width}:${options.height}:flags=lanczos` : ''},palettegen`,
    {
      args: [
        '-ss',
        options.startTime.toString(),
        '-to',
        options.endTime.toString(),
      ],
      if: options.shouldCrop,
    },
    palettePath,
  ));

  onCancel(() => {
    paletteProcess.cancel();
  });

  await paletteProcess;

  // Sometimes if the clip is too short or fps too low, the palette is not generated
  const hasPalette = fs.existsSync(palettePath);

  const shouldLoop = settings.get('loopExports');

  const conversionProcess = convert(options.outputPath, {
    onProgress(progress, estimate) {
      options.onProgress('Converting', progress, estimate);
    },
    startTime: options.startTime,
    endTime: options.endTime,
  }, conditionalArgs(
    '-i', options.inputPath,
    {
      args: [
        '-i',
        palettePath,
        '-filter_complex',
        `${getSharpFilter(options)}[x]; [x][1:v]paletteuse`,
      ],
      if: hasPalette,
    },
    {
      args: [
        '-vf',
        getSharpFilter(options),
      ],
      if: !hasPalette,
    },
    '-loop', shouldLoop ? '0' : '-1', // 0 == forever; -1 == no loop
    {
      args: [
        '-ss',
        options.startTime.toString(),
        '-to',
        options.endTime.toString(),
      ],
      if: options.shouldCrop,
    },
    options.outputPath,
  ));

  onCancel(() => {
    conversionProcess.cancel();
  });

  await conversionProcess;

  const compressProcess = compress(options.outputPath, {
    onProgress(progress, estimate) {
      options.onProgress('Compressing', progress, estimate);
    },
    startTime: options.startTime,
    endTime: options.endTime,
  }, [
    '--batch',
    options.outputPath,
  ]);

  onCancel(() => {
    compressProcess.cancel();
  });

  await compressProcess;

  return options.outputPath;
});

// Maximum quality recordings are ProRes with 4:2:2 10-bit color. The encoders would keep that,
// and most players can't show it in MP4, HEVC, WebM or AV1.
const playableColorArgs = ['-pix_fmt', 'yuv420p'];

const shouldCut = (options: ConvertOptions) => options.shouldCrop || !areDimensionsEven(options);

const getVideoFilter = (options: ConvertOptions) => getFramesFilter(options, shouldCut(options));

// eslint-disable-next-line @typescript-eslint/promise-function-async
const convertToMp4 = (options: ConvertOptions) => convert(options.outputPath, {
  onProgress(progress, estimate) {
    options.onProgress('Converting', progress, estimate);
  },
  startTime: options.startTime,
  endTime: options.endTime,
}, conditionalArgs(
  '-i', options.inputPath,
  ...playableColorArgs,
  '-vf', getVideoFilter(options),
  {
    args: ['-an'],
    if: options.shouldMute,
  },
  {
    args: [
      '-s',
      `${makeEven(options.width)}x${makeEven(options.height)}`,
      '-ss',
      options.startTime.toString(),
      '-to',
      options.endTime.toString(),
    ],
    if: shouldCut(options),
  },
  options.outputPath,
));

// Leave one core free for the rest of the app.
const getWebmThreadCount = () => Math.max(os.cpus().length - 1, 1).toString();

// eslint-disable-next-line @typescript-eslint/promise-function-async
const convertToWebm = (options: ConvertOptions) => convert(options.outputPath, {
  onProgress(progress, estimate) {
    options.onProgress('Converting', progress, estimate);
  },
  startTime: options.startTime,
  endTime: options.endTime,
}, conditionalArgs(
  '-i', options.inputPath,
  // https://wiki.webmproject.org/ffmpeg
  // https://trac.ffmpeg.org/wiki/Encode/VP9
  '-threads', getWebmThreadCount(),
  '-deadline', 'good', // `best` is twice as slow and only slighty better
  '-b:v', '1M', // Bitrate (same as the MP4)
  '-codec:v', 'vp9',
  '-codec:a', 'vorbis',
  '-ac', '2', // https://stackoverflow.com/questions/19004762/ffmpeg-covert-from-mp4-to-webm-only-working-on-some-files
  '-strict', '-2', // Needed because `vorbis` is experimental
  ...playableColorArgs,
  '-vf', getVideoFilter(options),
  {
    args: ['-an'],
    if: options.shouldMute,
  },
  {
    args: [
      '-s',
      `${makeEven(options.width)}x${makeEven(options.height)}`,
      '-ss',
      options.startTime.toString(),
      '-to',
      options.endTime.toString(),
    ],
    if: shouldCut(options),
  },
  options.outputPath,
));

// eslint-disable-next-line @typescript-eslint/promise-function-async
const convertToAv1 = (options: ConvertOptions) => convert(options.outputPath, {
  onProgress(progress, estimate) {
    options.onProgress('Converting', progress, estimate);
  },
  startTime: options.startTime,
  endTime: options.endTime,
}, conditionalArgs(
  '-i', options.inputPath,
  ...playableColorArgs,
  '-vf', getVideoFilter(options),
  '-c:v', 'libaom-av1',
  '-c:a', 'libopus',
  '-crf', '34',
  '-b:v', '0',
  '-strict', 'experimental',
  // Enables row-based multi-threading which maximizes CPU usage
  // https://trac.ffmpeg.org/wiki/Encode/AV1
  '-cpu-used', '4',
  '-row-mt', '1',
  '-tiles', '2x2',
  {
    args: ['-an'],
    if: options.shouldMute,
  },
  {
    args: [
      '-s',
      `${makeEven(options.width)}x${makeEven(options.height)}`,
      '-ss',
      options.startTime.toString(),
      '-to',
      options.endTime.toString(),
    ],
    if: shouldCut(options),
  },
  options.outputPath,
));

// eslint-disable-next-line @typescript-eslint/promise-function-async
const convertToHevc = (options: ConvertOptions) => convert(options.outputPath, {
  onProgress(progress, estimate) {
    options.onProgress('Converting', progress, estimate);
  },
  startTime: options.startTime,
  endTime: options.endTime,
}, conditionalArgs(
  '-i', options.inputPath,
  ...playableColorArgs,
  '-vf', getVideoFilter(options),
  '-c:v', 'libx265',
  '-c:a', 'libopus',
  '-preset', 'medium',
  '-tag:v', 'hvc1', // Metadata for macOS
  {
    args: ['-an'],
    if: options.shouldMute,
  },
  {
    args: [
      '-s',
      `${makeEven(options.width)}x${makeEven(options.height)}`,
      '-ss',
      options.startTime.toString(),
      '-to',
      options.endTime.toString(),
    ],
    if: shouldCut(options),
  },
  options.outputPath,
));

// eslint-disable-next-line @typescript-eslint/promise-function-async
const convertToApng = (options: ConvertOptions) => convert(options.outputPath, {
  onProgress(progress, estimate) {
    options.onProgress('Converting', progress, estimate);
  },
  startTime: options.startTime,
  endTime: options.endTime,
}, conditionalArgs(
  '-i', options.inputPath,
  '-vf', getSharpFilter(options),
  // ProRes would give 16 bits per color, which makes the file much larger.
  '-pix_fmt', 'rgb24',
  // Strange for APNG instead of -loop it uses -plays see: https://stackoverflow.com/questions/43795518/using-ffmpeg-to-create-looping-apng
  '-plays', settings.get('loopExports') ? '0' : '1', // 0 == forever; 1 == no loop
  {
    args: ['-an'],
    if: options.shouldMute,
  },
  {
    args: [
      '-ss',
      options.startTime.toString(),
      '-to',
      options.endTime.toString(),
    ],
    if: options.shouldCrop,
  },
  options.outputPath,
));

// eslint-disable-next-line @typescript-eslint/promise-function-async
export const crop = (options: ConvertOptions) => convert(options.outputPath, {
  onProgress(progress, estimate) {
    options.onProgress('Cropping', progress, estimate);
  },
  startTime: options.startTime,
  endTime: options.endTime,
}, conditionalArgs(
  '-i', options.inputPath,
  '-vf', getSteadyFramesFilter(options.fps, options.endTime),
  '-s', `${makeEven(options.width)}x${makeEven(options.height)}`,
  '-ss', options.startTime.toString(),
  '-to', options.endTime.toString(),
  options.outputPath,
));

const converters = new Map([
  [Format.gif, convertToGif],
  [Format.mp4, convertToMp4],
  [Format.hevc, convertToHevc],
  [Format.webm, convertToWebm],
  [Format.apng, convertToApng],
  [Format.av1, convertToAv1],
]);

export default converters;
