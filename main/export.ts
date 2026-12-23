import {ipcMain, dialog, app} from 'electron';
import {EventEmitter} from 'node:events';
import path from 'node:path';
import PCancelable, {type CancelError, type OnCancelFunction} from 'p-cancelable';
import type TypedEventEmitter from 'typed-emitter';
import * as ipc from './utils/ipc';
import Conversion from './conversion';
import type {InstalledPlugin} from './plugins/plugin';
import type {ShareService} from './plugins/service';
import {ShareServiceContext} from './plugins/service-context';
import {prettifyFormat} from './utils/formats';
import {setExportMenuItemState} from './menus/utils';
import {Video} from './video';
import {

  ExportStatus,
  Format,
  type ConversionOptions,
  type ExportState,
  type CreateExportOptions,

} from './common/types';
import {showError} from './utils/errors';
import {plugins} from './plugins';
import {askForTargetFilePath} from './plugins/built-in/save-file-plugin';
import {windowManager} from './windows/manager';

export type ExportOptions = {
  plugin: InstalledPlugin;
  service: ShareService;
  extras: Record<string, unknown>;
  title?: string;
};

export default class Export extends (EventEmitter as new () => TypedEventEmitter<ExportEvents>) {
  static exportsMap = new Map<string, Export>();
  static events = new EventEmitter() as TypedEventEmitter<ExportsEvents>;

  static get all() {
    return this.exportsMap.values().toArray();
  }

  readonly createdAt: number = Date.now();
  conversion?: Conversion;
  status: ExportStatus = ExportStatus.inProgress;

  private text = 'Loading…';
  private percentage = 0;

  private context: ShareServiceContext;
  private process?: PCancelable<void>;
  private areOutputActionsDisabled = false;
  private error?: Error | undefined;
  private readonly description: string;
  // The export's own preview, so it hides the same areas as the export.
  private previewImage?: {path: string; data: string} | undefined;
  private readonly previewImageLoading: Promise<void>;

  private readonly _start = PCancelable.fn(async (context: ShareServiceContext, onCancel: OnCancelFunction) => {
    this.error = undefined;
    this.text = 'Loading…';
    const action = this.options.service.action(context) as any;

    onCancel(() => {
      if (action.cancel && typeof action.cancel === 'function') {
        action.cancel();
      }

      context.isCanceled = true;
    });

    try {
      await action;

      // `cancel` has set the status, and a retry may have changed it since.
      if (context.isCanceled) {
        return;
      }

      this.status = ExportStatus.completed;
      this.text = 'Export completed';
      this.emit('updated', this.data);
    } catch (error) {
      this.captureRunError(context, error as Error);
    }
  });

  constructor(
    public readonly video: Video,
    private readonly format: Format,
    private readonly conversionOptions: ConversionOptions,
    private readonly options: ExportOptions,
  ) {
    super();
    Export.addExport(this);
    this.previewImageLoading = this.loadPreviewImage();

    this.description = `${this.conversionOptions.width} x ${this.conversionOptions.height} at ${this.conversionOptions.fps} FPS`;

    this.context = this.createServiceContext();

    setExportMenuItemState(true);
  }

  private get title() {
    return this.options.title ?? this.video.title;
  }

  static addExport = (newExport: Export) => {
    Export.exportsMap.set(newExport.id, newExport);
    Export.events.emit('added', newExport.data);

    newExport.on('updated', state => Export.events.emit('updated', state));
  };

  static fromId(id: string) {
    return this.exportsMap.get(id);
  }

  get id() {
    return this.createdAt.toString();
  }

  get canPreviewExport() {
    return [Format.gif, Format.apng].includes(this.format) && this.finalFilePath !== undefined;
  }

  get finalFilePath() {
    const filePath = this.conversion?.convertedFilePath;

    // If Save To Disk plugin is used, open the file in the final destination, not the temp one
    return filePath && ((this.options.extras['targetFilePath'] as string) ?? filePath);
  }

  // Never rejects. Without a preview, the export shows no image and drags with an empty icon.
  private async loadPreviewImage() {
    try {
      this.previewImage = await this.video.generatePreviewImage(this.conversionOptions.redactions);
      this.emit('updated', this.data);
    } catch (error) {
      console.error('[export] could not load the preview image', {id: this.id, error});
    }
  }

  async getDragIcon() {
    await this.previewImageLoading;
    return this.video.getDragIcon(this.conversionOptions, this.previewImage?.path);
  }

  get data(): ExportState {
    return {
      title: this.title,
      titleWithFormat: `${this.title}.${this.format}`,
      description: this.description,
      canCopy: this.conversion?.canCopy ?? false,
      status: this.status,
      message: this.text,
      progress: this.percentage ?? 0,
      image: this.previewImage?.data,
      id: this.id,
      filePath: this.conversion?.convertedFilePath,
      error: this.error,
      fileSize: this.conversion?.finalSize,
      disableOutputActions: this.areOutputActionsDisabled,
      canPreviewExport: this.canPreviewExport,
      hasHiddenAreas: Boolean(this.conversionOptions.redactions?.areas.length),
    };
  }

  filePath = async ({fileType}: {fileType?: Format} = {}) => {
    if (fileType) {
      this.areOutputActionsDisabled = true;
    }

    const format = fileType ?? this.format;

    this.conversion = Conversion.getOrCreate(this.video, format, this.conversionOptions);
    this.setupConversionListeners();

    return this.conversion.filePath();
  };

  start = async () => {
    const {context} = this;

    try {
      this.process = this._start(context);
      await this.process;
    } catch (error) {
      this.captureRunError(context, error as Error);
    }
  };

  onProgress = (text: string, percentage: number) => {
    if (this.status !== ExportStatus.inProgress) {
      return;
    }

    this.text = text;
    this.percentage = percentage;
    this.emit('updated', this.data);
  };

  cancel = () => {
    this.process?.cancel();
    this.conversion?.cancel();
    this.status = ExportStatus.canceled;
    this.text = 'Export canceled';
    this.context.isCanceled = true;
    this.emit('updated', this.data);
  };

  retry = () => {
    // The old context may be canceled, and the run that used it may still be stopping.
    this.context = this.createServiceContext();
    this.status = ExportStatus.inProgress;
    this.error = undefined;
    this.text = '';
    this.start();
    this.emit('updated', this.data);
  };

  private createServiceContext() {
    const {plugin, extras} = this.options;

    const context: ShareServiceContext = new ShareServiceContext({
      plugin,
      format: this.format,
      prettyFormat: prettifyFormat(this.format),
      defaultFileName: this.title,
      filePath: this.filePath,
      // A plugin can ignore a cancel and go on while a retry runs. Its old run must not change the retry.
      onProgress: (text, percentage) => {
        if (context === this.context) {
          this.onProgress(text, percentage);
        }
      },
      onCancel: () => {
        if (context === this.context) {
          this.cancel();
        }
      },
    });

    // Used for built-in plugins like save-to-disk
    return Object.assign(context, extras);
  }

  private readonly captureError = (error: Error, fromConversion = false) => {
    if ((error as CancelError).isCanceled) {
      this.text = 'Export canceled';
      this.status = ExportStatus.canceled;
    } else {
      this.text = 'Export failed';
      this.status = ExportStatus.failed;

      if (!this.error) {
        this.error = error;
        showError(error, fromConversion ? undefined : {plugin: this.options.plugin});
      }
    }

    this.emit('updated', this.data);
  };

  // The user doesn't need to hear about a run that they canceled, but the log keeps a real failure.
  private readonly captureRunError = (context: ShareServiceContext, error: Error) => {
    if (!context.isCanceled) {
      this.captureError(error);
    } else if (!(error as CancelError).isCanceled) {
      console.error('[export] a canceled export failed', error);
    }
  };

  private readonly captureConversionError = (error: Error) => this.captureError(error, true);

  private readonly setupConversionListeners = () => {
    this.conversion?.once('file-size', () => this.emit('updated', this.data));

    this.conversion?.on('cancel', this.cancel);
    this.conversion?.on('progress', this.onProgress);
    this.conversion?.on('error', this.captureConversionError);
    this.conversion?.on('completed', this.cleanConversionListeners);
  };

  private readonly cleanConversionListeners = () => {
    this.conversion?.removeListener('cancel', this.cancel);
    this.conversion?.removeListener('progress', this.onProgress);
    this.conversion?.removeListener('error', this.captureConversionError);
  };
}

type ExportEvents = {
  updated: (state: ExportState) => void;
};

type ExportsEvents = {
  added: (state: ExportState) => void;
  updated: (state: ExportState) => void;
};

export const setUpExportsListeners = () => {
  ipcMain.on('drag-export', async (event: any, id: string) => {
    const exportMap = Export.exportsMap.get(id);
    const conversion = exportMap?.conversion;

    if (conversion && (await conversion.filePathExists()) && exportMap?.status === ExportStatus.completed) {
      event.sender.startDrag({
        file: exportMap?.finalFilePath ?? conversion.convertedFilePath,
        icon: await exportMap.getDragIcon(),
      });
    }
  });

  ipc.answerRenderer('create-export', async ({
    filePath, conversionOptions, format, plugins: pluginOptions,
  }: CreateExportOptions, window) => {
    const video = Video.fromId(filePath);

    if (!video) {
      throw new Error(`Cannot start export because the source video is unavailable: ${filePath}`);
    }

    const extras: Record<string, any> = {
      appUrl: pluginOptions.share.app?.url,
    };

    if (pluginOptions.share.pluginName === '_saveToDisk') {
      const targetFilePath = await askForTargetFilePath(
        window,
        format,
        video.title,
      );

      if (targetFilePath) {
        extras['targetFilePath'] = targetFilePath;
      } else {
        return;
      }
    }

    const exportPlugin = plugins.sharePlugins.find(plugin => plugin.name === pluginOptions.share.pluginName);

    const exportService = exportPlugin?.shareServices.find(service => service.title === pluginOptions.share.serviceTitle);

    if (!exportPlugin || !exportService) {
      throw new Error(`Cannot start export because the ${pluginOptions.share.serviceTitle} export service is unavailable.`);
    }

    const newExport = new Export(
      video,
      format,
      conversionOptions,
      {
        plugin: exportPlugin,
        service: exportService,
        extras,
        title: extras['targetFilePath'] && path.parse(extras['targetFilePath']).name,
      },
    );

    newExport.start();

    return newExport.id;
  });

  app.on('before-quit', event => {
    if (Export.all.every(exp => exp.status !== ExportStatus.inProgress)) {
      return;
    }

    windowManager.exports?.open();

    const buttonIndex = dialog.showMessageBoxSync({
      type: 'question',
      buttons: [
        'Continue',
        'Quit',
      ],
      defaultId: 0,
      cancelId: 1,
      message: 'Do you want to continue exporting?',
      detail: 'Ture is currently exporting files. If you quit, the export task will be canceled.',
    });

    if (buttonIndex === 0) {
      event.preventDefault();
    }
  });
};
