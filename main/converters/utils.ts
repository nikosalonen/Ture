import prettyMilliseconds from 'pretty-ms';
import {timestampToMilliseconds} from '../common/time';

export type ConvertOptions = {
  inputPath: string;
  outputPath: string;
  shouldCrop: boolean;
  startTime: number;
  endTime: number;
  width: number;
  height: number;
  fps: number;
  shouldMute: boolean;
  onCancel: () => void;
  onProgress: (action: string, progress: number, estimate?: string) => void;
  editService?: {
    pluginName: string;
    serviceTitle: string;
  };
};

export const makeEven = (number: number) => 2 * Math.round(number / 2);

export const areDimensionsEven = ({width, height}: {width: number; height: number}) => width % 2 === 0 && height % 2 === 0;

// Recordings only have a frame where the screen changed. This ffmpeg filter repeats the frames, also
// after the last one, so it has to come before any cut. Otherwise a still part has no frames and gets
// lost. Needs an output that ends at `endTime`, since it adds more than enough frames.
export const getSteadyFramesFilter = (fps: number, endTime: number) => `fps=${fps},tpad=stop_mode=clone:stop_duration=${endTime}`;

export const extractProgressFromStderr = (stderr: string, conversionStartTime: number, durationMs: number) => {
  const conversionDuration = Date.now() - conversionStartTime;
  const data = stderr.trim();

  const speed = Number.parseFloat(/speed=\s*(-?\d+(?:,\d+)*(?:\.\d+(?:e\d+)?)?)/.exec(data)?.[1] ?? '0');
  const processedMs = timestampToMilliseconds(/time=\s*(\d\d:\d\d:\d\d.\d\d)/.exec(data)?.[1]);

  if (speed > 0) {
    const progress = processedMs / durationMs;

    // Wait 2 seconds in the conversion for speed to be stable
    // Either 2 seconds of the video or 15 seconds real time (for super slow conversion like AV1)
    if (processedMs > 2 * 1000 || conversionDuration > 15 * 1000) {
      const msRemaining = (durationMs - processedMs) / speed;

      return {
        progress,
        estimate: prettyMilliseconds(Math.max(msRemaining, 1000), {compact: true}),
      };
    }

    return {progress};
  }

  return undefined;
};

type ArgType = string[] | string | {args: string[]; if: boolean};

// Resolve conditional args
//
// conditionalArgs(['default', 'args'], {args: ['ignore', 'these'], if: false});
// => ['default', 'args']
export const conditionalArgs = (...args: ArgType[]): string[] => args.flatMap(arg => {
  if (typeof arg === 'string') {
    return [arg];
  }

  if (Array.isArray(arg)) {
    return arg;
  }

  return arg.if ? arg.args : [];
});
