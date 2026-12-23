import path from 'node:path';
import {nativeImage, screen, type NativeImage} from 'electron';
import fs from 'node:fs';
import getFps from './utils/fps';
import {getEncoding, convertToH264} from './utils/encoding';
import {Encoding, type ApertureOptions, type VideoRedactions} from './common/types';
import {generateTimestampedName} from './utils/timestamped-name';
import {generatePreviewImage} from './utils/image-preview';
import {showError} from './utils/errors';
import {windowManager} from './windows/manager';

type VideoOptions = {
  filePath: string;
  title?: string | undefined;
  fps?: number | undefined;
  encoding?: Encoding | undefined;
  previewPath?: string | undefined;
  pixelDensity?: number | undefined;
  isNewRecording?: boolean | undefined;
};

export class Video {
  static all = new Map<string, Video>();

  filePath: string;
  title: string;
  fps?: number | undefined;
  encoding?: Encoding | undefined;
  pixelDensity: number;
  previewPath?: string | undefined;
  dragIcon?: NativeImage;
  isNewRecording = false;
  hasOpenedEditor = false;
  isReady = false;
  previewImage?: {path: string; data: string} | undefined;

  private readonly readyPromise: Promise<void>;
  private previewReadyPromise: Promise<string | undefined> | undefined;
  private openingEditorPromise: Promise<void> | undefined;

  constructor(options: VideoOptions) {
    this.filePath = options.filePath;
    this.title = options.title ?? path.parse(this.filePath).name;
    this.fps = options.fps;
    this.encoding = options.encoding;
    this.pixelDensity = options.pixelDensity ?? 1;
    this.isNewRecording = options.isNewRecording ?? false;
    this.previewPath = options.previewPath;

    Video.all.set(this.filePath, this);

    this.readyPromise = this.collectInfo();
    this.previewReadyPromise = this.preparePreview();
  }

  static fromId(id: string) {
    return this.all.get(id);
  }

  static getOrCreate(options: VideoOptions) {
    return this.fromId(options.filePath) ?? new this(options);
  }

  async getFps() {
    this.fps ??= Math.round(Number.parseFloat((await getFps(this.filePath)) ?? '0'));

    return this.fps;
  }

  async exists() {
    try {
      await fs.promises.access(this.filePath, fs.constants.F_OK);
      return true;
    } catch {
      return false;
    }
  }

  async getEncoding() {
    this.encoding ??= (await getEncoding(this.filePath)) as Encoding;

    return this.encoding;
  }

  async getPreviewPath() {
    if (!await this.exists()) {
      return;
    }

    this.previewPath ??= this.encoding === Encoding.h264 ? this.filePath : (await convertToH264(this.filePath));

    return this.previewPath;
  }

  // `previewImagePath` is the export's own first frame, which hides the same areas as the export.
  getDragIcon({width, height}: {width: number; height: number}, previewImagePath: string | undefined) {
    if (!previewImagePath) {
      return nativeImage.createEmpty();
    }

    const resizeOptions = width > height ? {width: 64} : {height: 64};
    return nativeImage.createFromPath(previewImagePath).resize(resizeOptions);
  }

  async generatePreviewImage(redactions?: VideoRedactions) {
    // Each export can hide other areas, so a preview with hidden areas isn't kept on the video.
    if (redactions?.areas.length) {
      return generatePreviewImage(this.filePath, redactions);
    }

    this.previewImage ??= await generatePreviewImage(this.filePath);

    return this.previewImage;
  }

  async whenReady() {
    return this.readyPromise;
  }

  async whenPreviewReady() {
    this.previewReadyPromise ??= this.preparePreview();
    const pendingPreview = this.previewReadyPromise;
    const previewPath = await pendingPreview;

    // The preview can be a temporary file, and macOS deletes those after a few days. Only the first
    // caller to notice makes it again.
    if (previewPath && this.previewReadyPromise === pendingPreview && !fs.existsSync(previewPath)) {
      this.previewPath = undefined;
      this.previewReadyPromise = this.preparePreview();
    }

    return this.previewReadyPromise;
  }

  // Opens the editor, or shows an error if that fails. Making the preview can take long, and the video can
  // be opened again meanwhile, which must not open a second editor.
  async openEditorWindow() {
    this.openingEditorPromise ??= this.tryToOpenEditorWindow();
    return this.openingEditorPromise;
  }

  private async tryToOpenEditorWindow() {
    try {
      await windowManager.editor?.open(this);
      this.hasOpenedEditor = true;
    } catch (error) {
      showError(error as Error, {
        title: 'Could not open the video in the editor',
        explanation: `The video file is still there, and you can try to open it again:\n${this.filePath}`,
        filePath: this.filePath,
      });
    } finally {
      this.openingEditorPromise = undefined;
    }
  }

  private async preparePreview() {
    try {
      await this.readyPromise;
      return await this.getPreviewPath();
    } catch (error) {
      // The cause can go away, such as a full disk, so the next caller tries again.
      this.previewReadyPromise = undefined;
      throw error;
    }
  }

  private async collectInfo() {
    if (!await this.exists()) {
      return;
    }

    await Promise.all([
      this.getFps(),
      this.getEncoding(),
    ]);

    this.isReady = true;
  }
}

export class Recording extends Video {
  apertureOptions: ApertureOptions;

  constructor(options: VideoOptions & {apertureOptions: ApertureOptions}) {
    const displays = screen.getAllDisplays();
    const pixelDensity = displays.find(display => display.id === options.apertureOptions.screenId)?.scaleFactor;

    super({
      filePath: options.filePath,
      title: options.title ?? generateTimestampedName(),
      fps: options.apertureOptions.fps,
      encoding: options.apertureOptions.videoCodec ?? Encoding.h264,
      pixelDensity,
    });

    this.apertureOptions = options.apertureOptions;
    this.isNewRecording = true;
  }
}
