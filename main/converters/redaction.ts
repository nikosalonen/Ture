import tempy from 'tempy';
import PCancelable from 'p-cancelable';
import {
  minimumRedactionStrength,
  type RedactionMode,
  type VideoRedaction,
  type VideoRedactions,
} from '../common/types';
import {convert} from './process';
import {getSteadyFramesFilter} from './utils';

type Size = Pick<VideoRedactions, 'width' | 'height'>;

// Gives each edge of the area as an ffmpeg expression in the stored frame's pixels.
//
// The areas are measured at the size the editor shows the video at. When a video's pixels aren't
// square, its stored frame has another size, so each edge is scaled with the frame size that ffmpeg
// sees (`iw` and `ih`, or `main_w` and `main_h` in overlay).
//
// Most videos are yuv420, which stores color once per 2x2 block of pixels. On such video, overlay
// rounds its position down to an even pixel and drawbox only half hides the color at an odd edge.
// So each area grows outward to even edges, which keeps every edge pixel hidden.
const getEdges = ({x, y, width, height}: VideoRedaction, shown: Size, frameWidth: string, frameHeight: string) => {
  const left = `2*floor(${x}*${frameWidth}/${shown.width}/2)`;
  const top = `2*floor(${y}*${frameHeight}/${shown.height}/2)`;
  const right = `2*ceil(${x + width}*${frameWidth}/${shown.width}/2)`;
  const bottom = `2*ceil(${y + height}*${frameHeight}/${shown.height}/2)`;

  return {
    left, top, width: `${right}-${left}`, height: `${bottom}-${top}`,
  };
};

const getEffect = (mode: Exclude<RedactionMode, 'box'>, strength: number) => mode === 'pixelate'
  ? `pixelize=w=${Math.round(strength)}:h=${Math.round(strength)}:m=avg`
  : `gblur=sigma=${strength}`;

const isPositive = (value: number) => Number.isFinite(value) && value > 0;

const getProblem = ({x, y, width, height, mode, strength}: VideoRedaction, shown: Size) => {
  if (!isPositive(shown.width) || !isPositive(shown.height)) {
    return 'the video size is unknown';
  }

  if (!Number.isFinite(x) || !Number.isFinite(y) || !isPositive(width) || !isPositive(height)) {
    return 'its position or size is not a number above zero';
  }

  if (x < 0 || y < 0 || x + width > shown.width || y + height > shown.height) {
    return 'it reaches outside the video';
  }

  if (mode !== 'box' && mode !== 'pixelate' && mode !== 'blur') {
    return `"${String(mode)}" is not a way to hide an area`;
  }

  // Too weak a strength would export the area still readable, so it fails like any other problem.
  return mode !== 'box' && !(Number.isFinite(strength) && strength >= minimumRedactionStrength)
    ? `its strength is not a number of at least ${minimumRedactionStrength}`
    : undefined;
};

// Builds filter_complex steps that hide each area of the `input` stream and name the result `output`.
// Labels are given without brackets, for example '0:v'. Later areas are drawn over earlier ones.
// An area that can't be hidden throws instead of being skipped, since skipping it would export it unhidden.
export const getRedactionFilters = ({areas, ...shown}: VideoRedactions, input: string, output: string): string[] => {
  if (areas.length === 0) {
    return [`[${input}]null[${output}]`];
  }

  for (const redaction of areas) {
    const problem = getProblem(redaction, shown);
    if (problem) {
      throw new Error(`Can't hide the area ${JSON.stringify(redaction)}: ${problem}`);
    }
  }

  return areas.flatMap((redaction, index) => {
    const from = index === 0 ? input : `redact${index}`;
    const to = index === areas.length - 1 ? output : `redact${index + 1}`;
    const area = getEdges(redaction, shown, 'iw', 'ih');

    if (redaction.mode === 'box') {
      return [`[${from}]drawbox=x='${area.left}':y='${area.top}':w='${area.width}':h='${area.height}':color=black:t=fill[${to}]`];
    }

    // Growing to even edges can reach one pixel past a frame with an odd size, so crop stops at the
    // frame's edge. exact=1 keeps crop from rounding that odd size back down, which would leave the
    // last column or row visible.
    const position = getEdges(redaction, shown, 'main_w', 'main_h');
    const crop = `crop=x='${area.left}':y='${area.top}':w='min(${area.width},iw-${area.left})':h='min(${area.height},ih-${area.top})':exact=1`;
    return [
      `[${from}]split[redactBase${index}][redactSource${index}]`,
      `[redactSource${index}]${crop},${getEffect(redaction.mode, redaction.strength)}[redactPatch${index}]`,
      `[redactBase${index}][redactPatch${index}]overlay=x='${position.left}':y='${position.top}':format=auto[${to}]`,
    ];
  });
};

export const videoEncodingArgs = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18'];

// Hides the areas in every frame from `startTime` to `endTime` and keeps only that part, so the result
// starts at 0. It cuts after reading the input instead of seeking in it (`-ss` before `-i`), since seeking
// would skip the frame that is on screen at `startTime` when the screen changed before that.
// With `keepAudio`, the source's audio is kept if it has any. The editor's own guess at whether the
// video has audio isn't used here, so a wrong guess can't drop the sound.
export const renderRedactions = PCancelable.fn(async ({
  inputPath,
  redactions,
  keepAudio,
  startTime,
  endTime,
  fps,
  onProgress,
}: {
  inputPath: string;
  redactions: VideoRedactions;
  keepAudio: boolean;
  startTime: number;
  endTime: number;
  fps: number;
  onProgress: (progress: number, estimate?: string) => void;
}, onCancel: PCancelable.OnCancelFunction) => {
  const outputPath = tempy.file({extension: 'mp4'});
  const duration = endTime - startTime;

  const process = convert(outputPath, {onProgress, startTime: 0, endTime: duration}, [
    '-i',
    inputPath,
    '-ss',
    startTime.toString(),
    '-t',
    duration.toString(),
    '-filter_complex',
    [
      `[0:v]${getSteadyFramesFilter(fps, endTime)},trim=start=${startTime}:end=${endTime}[exported]`,
      ...getRedactionFilters(redactions, 'exported', 'vout'),
    ].join(';'),
    '-map',
    '[vout]',
    ...(keepAudio ? ['-map', '0:a?', '-c:a', 'aac'] : []),
    ...videoEncodingArgs,
    outputPath,
  ]);
  onCancel(() => process.cancel());
  return process;
});
