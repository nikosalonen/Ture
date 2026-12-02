import type {ConversionOptions} from '../common/types';
import {getTimelineDuration} from '../common/timeline';

type EditPassPlan = {
  pass: 'timeline' | 'redactions' | undefined;
  startTime: number;
  endTime: number;
};

// Picks the ffmpeg pass that runs before the export's own conversion, and the time range that
// conversion then uses. The timeline pass applies the clips and also hides the areas. Without clips,
// hidden areas need a pass of their own. Both passes write a file that holds only the exported part,
// so the range then starts at 0.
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
