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
  redactions?: VideoRedaction[];
  editService?: EditServiceInfo;
};

export type TimelineClip = {
  id: string;
  startTime: number;
  endTime: number;
  speed: number;
};

export type RedactionMode = 'pixelate' | 'blur' | 'box';

// An area hidden in every frame of the export. The area is in source video pixels. `strength` is the
// block size for pixelate and the blur radius, also in source video pixels.
export type VideoRedaction = {
  x: number;
  y: number;
  width: number;
  height: number;
  mode: RedactionMode;
  strength: number;
};

export enum ExportStatus {
  inProgress = 'inProgress',
  failed = 'failed',
  canceled = 'canceled',
  completed = 'completed',
}
