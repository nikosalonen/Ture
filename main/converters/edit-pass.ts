import PCancelable from 'p-cancelable';
import type {ConversionOptions} from '../common/types';
import {getTimelineDuration} from '../common/timeline';
import {renderTimeline} from './timeline';
import {renderRedactions} from './redaction';

type EditPassPlan = {
  pass: 'timeline' | 'redactions' | undefined;
  startTime: number;
  endTime: number;
};

// Picks the ffmpeg pass that runs before the export's own conversion, and the time range that
// conversion then uses. The timeline pass applies the clips and also hides the areas. Without clips,
// hidden areas need a pass of their own. Both passes write a new file that holds only the exported
// part, so the range then starts at 0.
export const planEditPass = ({
  startTime, endTime, clips, redactions,
}: Pick<ConversionOptions, 'startTime' | 'endTime' | 'clips' | 'redactions'>): EditPassPlan => {
  if (clips?.length) {
    return {pass: 'timeline', startTime: 0, endTime: getTimelineDuration(clips)};
  }

  return redactions?.areas.length
    ? {pass: 'redactions', startTime: 0, endTime: endTime - startTime}
    : {pass: undefined, startTime, endTime};
};

type EditPassOptions = Pick<ConversionOptions, 'startTime' | 'endTime' | 'fps' | 'clips' | 'redactions' | 'hasAudio' | 'shouldMute'>;

// Runs the pass that `planEditPass` picks. Returns the file the export's own conversion reads, and the
// time range to convert from it. Without a pass, that's the original file and range.
export const runEditPass = PCancelable.fn(async ({
  inputPath,
  options,
  onProgress,
}: {
  inputPath: string;
  options: EditPassOptions;
  onProgress: (text: string, progress: number, estimate?: string) => void;
}, onCancel: PCancelable.OnCancelFunction) => {
  const {pass, startTime, endTime} = planEditPass(options);
  const {clips, redactions, shouldMute} = options;

  if (pass === 'timeline') {
    const timelineProcess = renderTimeline({
      inputPath,
      clips: clips!,
      redactions,
      // The timeline's audio filters fail without an audio stream, so they run only when the editor found one.
      hasAudio: Boolean(options.hasAudio && !shouldMute),
      onProgress: (progress, estimate) => onProgress('Applying edits', progress, estimate),
    });
    onCancel(() => timelineProcess.cancel());
    return {inputPath: await timelineProcess, startTime, endTime};
  }

  if (pass === 'redactions') {
    const redactionProcess = renderRedactions({
      inputPath,
      redactions: redactions!,
      keepAudio: !shouldMute,
      startTime: options.startTime,
      endTime: options.endTime,
      fps: options.fps,
      onProgress: (progress, estimate) => onProgress('Hiding areas', progress, estimate),
    });
    onCancel(() => redactionProcess.cancel());
    return {inputPath: await redactionProcess, startTime, endTime};
  }

  return {inputPath, startTime, endTime};
});
