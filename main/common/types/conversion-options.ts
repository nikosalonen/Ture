import type {App, Format} from './base';

export type CreateExportOptions = {
  filePath: string;
  conversionOptions: ConversionOptions;
  format: Format;
  plugins: {
    share: {
      pluginName: string;
      serviceTitle: string;
      app?: App;
    };
  };
};

export type EditServiceInfo = {
  pluginName: string;
  serviceTitle: string;
};

export type ConversionOptions = {
  startTime: number;
  endTime: number;
  width: number;
  height: number;
  fps: number;
  shouldCrop: boolean;
  shouldMute: boolean;
  hasAudio?: boolean;
  clips?: TimelineClip[];
  redactions?: VideoRedactions;
  editService?: EditServiceInfo;
};

export type TimelineClip = {
  id: string;
  startTime: number;
  endTime: number;
  speed: number;
};

export type RedactionMode = 'pixelate' | 'blur' | 'box';

// The weakest pixelate or blur an export accepts, and where the editor's slider starts. Weaker settings
// leave text readable: pixelate with 1 pixel blocks barely changes the frame.
export const minimumRedactionStrength = 4;

// An area hidden in every frame of the export, measured in pixels of the video as the editor shows it.
// `strength` is the block size for pixelate and the blur's standard deviation (sigma), in pixels of the
// stored frame. Box ignores it.
export type VideoRedaction = {
  x: number;
  y: number;
  width: number;
  height: number;
  mode: RedactionMode;
  strength: number;
};

// `width` and `height` are the size the editor shows the video at, which the areas are measured in.
// When a video's pixels aren't square, the stored frame has a different size, so the filters scale
// each area to it.
export type VideoRedactions = {
  width: number;
  height: number;
  areas: VideoRedaction[];
};

// What the editor sends to save a snapshot of the frame at `time`, in seconds.
export type SaveSnapshotRequest = {
  time: number;
  redactions?: VideoRedactions;
};

export enum ExportStatus {
  inProgress = 'inProgress',
  failed = 'failed',
  canceled = 'canceled',
  completed = 'completed',
}
