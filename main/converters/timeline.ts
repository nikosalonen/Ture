import path from 'node:path';
import tempy from 'tempy';
import PCancelable from 'p-cancelable';
import type {TimelineClip, VideoRedactions} from '../common/types';
import {convert} from './process';
import {getRedactionFilters, videoEncodingArgs} from './redaction';

const atempo = (speed: number) => {
  const filters: string[] = [];
  let remaining = speed;

  while (remaining > 2) {
    filters.push('atempo=2');
    remaining /= 2;
  }

  while (remaining < 0.5) {
    filters.push('atempo=0.5');
    remaining *= 2;
  }

  filters.push(`atempo=${remaining}`);
  return filters.join(',');
};

export const renderTimeline = PCancelable.fn(async ({
  inputPath,
  clips,
  redactions,
  hasAudio,
  onProgress,
}: {
  inputPath: string;
  clips: TimelineClip[];
  redactions?: VideoRedactions | undefined;
  hasAudio: boolean;
  onProgress: (progress: number, estimate?: string) => void;
}, onCancel: PCancelable.OnCancelFunction) => {
  const outputPath = tempy.file({extension: path.extname(inputPath) || 'mp4'});
  const filters: string[] = [];
  const videoInputs: string[] = [];
  const audioInputs: string[] = [];
  let outputDuration = 0;
  let clipSources = clips.map(() => '0:v');

  // Redact once, before the clips are cut, then hand each clip its own copy of the redacted video.
  if (redactions?.areas.length) {
    filters.push(...getRedactionFilters(redactions, '0:v', 'redacted'));
    clipSources = clips.length === 1 ? ['redacted'] : clips.map((_clip, index) => `source${index}`);

    if (clips.length > 1) {
      filters.push(`[redacted]split=${clips.length}${clipSources.map(label => `[${label}]`).join('')}`);
    }
  }

  for (const [index, clip] of clips.entries()) {
    outputDuration += Math.max(0.001, clip.endTime - clip.startTime) / clip.speed;

    // Recordings only have a frame where the screen changed. So repeat the frames (fps), also after
    // the last one (tpad), before cutting. Otherwise a still part has no frames and gets lost.
    const steadyVideo = `fps=60,tpad=stop_mode=clone:stop_duration=${clip.endTime}`;
    filters.push(`[${clipSources[index]}]${steadyVideo},trim=start=${clip.startTime}:end=${clip.endTime},setpts=N/(60*TB*${clip.speed}),fps=60[v${index}]`);
    if (hasAudio) {
      filters.push(`[0:a]atrim=start=${clip.startTime}:end=${clip.endTime},asetpts=PTS-STARTPTS,${atempo(clip.speed)},aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo[a${index}]`);
    }

    videoInputs.push(`[v${index}]`);
    if (hasAudio) {
      audioInputs.push(`[a${index}]`);
    }
  }

  filters.push(
    `${videoInputs.join('')}concat=n=${clips.length}:v=1:a=0[vconcat]`,
    '[vconcat]setpts=N/(60*TB)[vout]',
  );
  if (hasAudio) {
    filters.push(`${audioInputs.join('')}concat=n=${clips.length}:v=0:a=1[aout]`);
  }

  const args = [
    '-i',
    inputPath,
    '-filter_complex',
    filters.join(';'),
    '-map',
    '[vout]',
    ...(hasAudio ? ['-map', '[aout]'] : []),
    // Replaces -vsync 0, which newer ffmpeg versions removed. Needs ffmpeg 5.1 or newer.
    '-fps_mode',
    'passthrough',
    ...videoEncodingArgs,
    ...(hasAudio ? ['-c:a', 'aac'] : []),
    ...(hasAudio ? ['-shortest'] : []),
    '-t',
    outputDuration.toString(),
    outputPath,
  ];

  const process = convert(outputPath, {onProgress}, args);
  onCancel(() => process.cancel());
  return process;
});
