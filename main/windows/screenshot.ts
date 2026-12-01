import {Buffer} from 'node:buffer';
import {dialog, nativeImage, shell} from 'electron';
import fs from 'node:fs';
import {copyImageToClipboard, replaceScreenshotOnClipboard} from '../utils/clipboard';
import KapWindow from './kap-window';

type ScreenshotState = {
  filePath: string;
};

type ScreenshotExport = {
  dataUrl: string;
  format: 'png' | 'jpeg' | 'webp';
};

type ScreenshotSaveResult = {
  filePath?: string;
};

// `screenshotId` tags every clipboard copy of this screenshot, so the editor can tell whether one is still there.
const open = async (filePath: string, screenshotId: string) => {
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

  kapWindow.answerRenderer('screenshot-copy-clipboard', async ({dataUrl}: ScreenshotExport) => {
    await copyImageToClipboard(nativeImage.createFromDataURL(dataUrl), screenshotId);
  });

  // The capture went to the clipboard unedited. When the redactions change, replace it with the edited image,
  // so pasting never shows a hidden area. Leave the clipboard alone if something else was copied since.
  kapWindow.answerRenderer('screenshot-update-clipboard', async ({dataUrl}: {dataUrl: string}) => {
    await replaceScreenshotOnClipboard(nativeImage.createFromDataURL(dataUrl), screenshotId);
  });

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
