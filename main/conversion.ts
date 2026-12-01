import fs from 'node:fs';
import {app} from 'electron';
import {EventEmitter} from 'node:events';
import hash from 'object-hash';
import PCancelable from 'p-cancelable';
import prettyBytes from 'pretty-bytes';
import type TypedEventEmitter from 'typed-emitter';
import {Format, type ConversionOptions} from './common/types';
import {getTimelineDuration} from './common/timeline';
import type {Video} from './video';
import {convertTo} from './converters';
import {notify} from './utils/notifications';
import {renderTimeline} from './converters/timeline';
import {renderRedactions} from './converters/redaction';
import {copyFilesToClipboard} from './utils/clipboard';

// A conversion object describes the process of converting a video or recording
// using ffmpeg that can then be shared multiple times using Share plugins
export default class Conversion extends (EventEmitter as new () => TypedEventEmitter<ConversionEvents>) {
  static conversionMap = new Map<string, Conversion>();

  static get all() {
    return this.conversionMap.values().toArray();
  }

  readonly id: string;
  finalSize?: string | undefined;
  convertedFilePath?: string | undefined;

  get canCopy() {
    return Boolean(this.convertedFilePath && [Format.gif, Format.apng, Format.mp4].includes(this.format));
  }

  private conversionProcess?: PCancelable<string> | undefined;

  constructor(
    public readonly video: Video,
    public readonly format: Format,
    public readonly options: ConversionOptions,
  ) {
    super();

    this.id = hash({
      filePath: video.filePath,
      format,
      options,
    });

    Conversion.conversionMap.set(this.id, this);
  }

  static fromId(id: string) {
    return this.conversionMap.get(id);
  }

  static getOrCreate(video: Video, format: Format, options: ConversionOptions) {
    const id = hash({
      filePath: video.filePath,
      format,
      options,
    });

    return this.fromId(id) ?? new Conversion(video, format, options);
  }

  copy = async () => {
    // Nothing to copy until the export has finished.
    if (!this.convertedFilePath) {
      return;
    }

    await copyFilesToClipboard([this.convertedFilePath]);
    notify({
      body: 'The file has been copied to the clipboard',
      title: app.name,
    });
  };

  async filePathExists() {
    if (!this.convertedFilePath) {
      return false;
    }

    try {
      await fs.promises.access(this.convertedFilePath, fs.constants.F_OK);
      return true;
    } catch {
      return false;
    }
  }

  filePath = async () => {
    if (!this.conversionProcess) {
      this.start();
    }

    try {
      this.convertedFilePath = await this.conversionProcess;
      this.emit('completed');
      this.calculateFileSize(this.convertedFilePath);
      return this.convertedFilePath!;
    } catch (error) {
      // Ensure we re-try the conversion if it fails
      this.conversionProcess = undefined;
      if (!(error as any)?.isCanceled) {
        this.emit('error', error as any);
      }

      throw error;
    }
  };

  cancel = () => {
    if (!this.conversionProcess?.isCanceled && !this.convertedFilePath) {
      this.conversionProcess?.cancel();
    }
  };

  private readonly onConversionProgress = (action: string, progress: number, estimate?: string) => {
    const text = estimate ? `${action} — ${estimate} remaining` : `${action}…`;
    this.emit('progress', text, Math.max(Math.min(progress, 1), 0));
  };

  private readonly calculateFileSize = async (filePath?: string) => {
    if (!filePath) {
      return;
    }

    try {
      const {size} = await fs.promises.stat(filePath);
      this.finalSize = prettyBytes(size);
      this.emit('file-size', this.finalSize);
    } catch (error) {
      console.warn('[conversion] failed to read converted file size', {filePath, error});
    }
  };

  private readonly start = () => {
    this.conversionProcess = PCancelable.fn(async (onCancel: PCancelable.OnCancelFunction) => {
      const {startTime: initialStartTime, endTime: initialEndTime} = this.options;
      let inputPath = this.video.filePath;
      let startTime = initialStartTime;
      let endTime = initialEndTime;
      const redactions = this.options.redactions ?? [];
      const hasAudio = Boolean(this.options.hasAudio && !this.options.shouldMute);

      if (this.options.clips?.length) {
        const timelineProcess = renderTimeline({
          inputPath,
          clips: this.options.clips,
          redactions,
          hasAudio,
          onProgress: (progress, estimate) => this.onConversionProgress('Applying edits', progress, estimate),
        });
        onCancel(() => timelineProcess.cancel());
        inputPath = await timelineProcess;
        startTime = 0;
        endTime = getTimelineDuration(this.options.clips);
      } else if (redactions.length > 0) {
        const redactionProcess = renderRedactions({
          inputPath,
          redactions,
          hasAudio,
          duration: initialEndTime,
          onProgress: (progress, estimate) => this.onConversionProgress('Hiding areas', progress, estimate),
        });
        onCancel(() => redactionProcess.cancel());
        inputPath = await redactionProcess;
      }

      const conversionProcess = convertTo(
        this.format,
        {
          ...this.options,
          inputPath,
          startTime,
          endTime,
          defaultFileName: this.video.title,
          onProgress: this.onConversionProgress,
          onCancel: () => {
            this.emit('cancel');
          },
        },
        this.video.encoding,
      );
      onCancel(() => conversionProcess.cancel());
      return conversionProcess;
    })();
  };
}

type ConversionEvents = {
  progress: (text: string, percentage: number) => void;
  error: (error: Error) => void;
  cancel: () => void;
  completed: () => void;
  'file-size': (size: string) => void;
};
