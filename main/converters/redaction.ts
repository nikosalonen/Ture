import tempy from 'tempy';
import PCancelable from 'p-cancelable';
import type {VideoRedaction} from '../common/types';
import {convert} from './process';

type Area = Pick<VideoRedaction, 'x' | 'y' | 'width' | 'height'>;

const alignDown = (value: number) => 2 * Math.floor(value / 2);
const alignUp = (value: number) => 2 * Math.ceil(value / 2);

// Most videos store color once per 2x2 block of pixels (yuv420), and overlay rounds its position
// down to an even pixel. Without growing each area to even edges, its last row and column of
// pixels could stay visible.
export const alignRedactionArea = ({x, y, width, height}: Area): Area => {
  const left = Math.max(0, alignDown(x));
  const top = Math.max(0, alignDown(y));

  return {
    x: left,
    y: top,
    width: alignUp(x + width) - left,
    height: alignUp(y + height) - top,
  };
};

const getEffect = ({mode, strength}: VideoRedaction) => mode === 'pixelate'
  ? `pixelize=w=${Math.max(1, Math.round(strength))}:h=${Math.max(1, Math.round(strength))}:m=avg`
  : `gblur=sigma=${Math.max(1, strength)}`;

// Builds filter_complex steps that hide each area of the `input` stream and name the result `output`.
// Labels are given without brackets, for example '0:v'. Later areas are drawn over earlier ones.
export const getRedactionFilters = (redactions: VideoRedaction[], input: string, output: string): string[] => {
  const visible = redactions.filter(redaction => redaction.width > 0 && redaction.height > 0);

  if (visible.length === 0) {
    return [`[${input}]null[${output}]`];
  }

  return visible.flatMap((redaction, index) => {
    const from = index === 0 ? input : `redact${index}`;
    const to = index === visible.length - 1 ? output : `redact${index + 1}`;
    const {x, y, width, height} = alignRedactionArea(redaction);

    if (redaction.mode === 'box') {
      return [`[${from}]drawbox=x=${x}:y=${y}:w=${width}:h=${height}:color=black:t=fill[${to}]`];
    }

    // Growing to even edges can reach one pixel past a frame with an odd size, so crop stops at the
    // frame's edge. exact=1 keeps crop from rounding its size down.
    return [
      `[${from}]split[redactBase${index}][redactSource${index}]`,
      `[redactSource${index}]crop=x=${x}:y=${y}:w='min(${width},iw-${x})':h='min(${height},ih-${y})':exact=1,${getEffect(redaction)}[redactPatch${index}]`,
      `[redactBase${index}][redactPatch${index}]overlay=x=${x}:y=${y}:format=auto[${to}]`,
    ];
  });
};

export const videoEncodingArgs = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18'];

// Hides the areas in every frame of the whole video. Timing stays the same, so the export's start and
// end times still apply to the result.
export const renderRedactions = PCancelable.fn(async ({
  inputPath,
  redactions,
  hasAudio,
  duration,
  onProgress,
}: {
  inputPath: string;
  redactions: VideoRedaction[];
  hasAudio: boolean;
  duration: number;
  onProgress: (progress: number, estimate?: string) => void;
}, onCancel: PCancelable.OnCancelFunction) => {
  const outputPath = tempy.file({extension: 'mp4'});

  const process = convert(outputPath, {onProgress, startTime: 0, endTime: duration}, [
    '-i',
    inputPath,
    '-filter_complex',
    getRedactionFilters(redactions, '0:v', 'vout').join(';'),
    '-map',
    '[vout]',
    ...(hasAudio ? ['-map', '0:a', '-c:a', 'aac'] : []),
    ...videoEncodingArgs,
    outputPath,
  ]);
  onCancel(() => process.cancel());
  return process;
});
