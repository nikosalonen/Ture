import {Buffer} from 'node:buffer';
import {dialog, nativeImage, shell} from 'electron';
import fs from 'node:fs';
import {clipboardHoldsScreenshot, copyImageToClipboard} from '../utils/clipboard';
import KapWindow from './kap-window';

type ScreenshotState = {
  filePath: string;
};

type ScreenshotClipboard = {
  // Tags every clipboard copy of this screenshot, so the editor can tell whether one is still there.
  screenshotId: string;
  // The unedited copy made right after the capture. Clipboard work in the editor waits for it.
  initialCopy: Promise<void>;
};

type ScreenshotExport = {
  dataUrl: string;
  format: 'png' | 'jpeg' | 'webp';
};

type ScreenshotSaveResult = {
  filePath?: string;
};

const open = async (filePath: string, {screenshotId, initialCopy}: ScreenshotClipboard) => {
  const kapWindow = new KapWindow<ScreenshotState>({
    title: 'Screenshot',
    width: 1100,
    height: 760,
    minWidth: 760,
    minHeight: 560,
    backgroundColor: '#222222',
    dock: true,
    frame: false,
    route: 'screenshot-preview',
    initialState: {filePath},
  });

  // Runs clipboard work one step at a time, so checking the clipboard and writing to it can't interleave.
  let clipboardQueue: Promise<unknown> = initialCopy;
  const queueClipboardWork = async (work: () => Promise<void>) => {
    const result = clipboardQueue.then(work);
    clipboardQueue = result.catch(() => undefined);
    return result;
  };

  kapWindow.answerRenderer('screenshot-copy-clipboard', async ({dataUrl}: ScreenshotExport) => queueClipboardWork(async () => {
    await copyImageToClipboard(nativeImage.createFromDataURL(dataUrl), screenshotId);
  }));

  // The capture went to the clipboard unedited. When the redactions change, replace it with the edited image,
  // so pasting never shows a hidden area. Leave the clipboard alone if something else was copied since.
  kapWindow.answerRenderer('screenshot-update-clipboard', async ({dataUrl}: {dataUrl: string}) => queueClipboardWork(async () => {
    if (await clipboardHoldsScreenshot(screenshotId)) {
      await copyImageToClipboard(nativeImage.createFromDataURL(dataUrl), screenshotId);
    }
  }));

  kapWindow.answerRenderer('screenshot-save', async ({dataUrl, format}: ScreenshotExport): Promise<ScreenshotSaveResult> => {
    const extension = format === 'jpeg' ? 'jpg' : format;
    const {filePath: outputPath} = await dialog.showSaveDialog(kapWindow.browserWindow, {
      defaultPath: `Screenshot-${Date.now()}.${extension}`,
      filters: [{name: format.toUpperCase(), extensions: [extension]}],
    });

    if (!outputPath) {
      return {};
    }

    const base64 = dataUrl.slice(dataUrl.indexOf(',') + 1);
    await fs.promises.writeFile(outputPath, Buffer.from(base64, 'base64'));

    return {filePath: outputPath};
  });

  kapWindow.answerRenderer('screenshot-show-in-folder', ({filePath: shownFilePath}: {filePath: string}) => {
    shell.showItemInFolder(shownFilePath);
  });

  return kapWindow;
};

export const openScreenshotPreview = open;
