import {spawn, type ChildProcess} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {nativeImage} from 'electron';
import {copyImageToClipboard} from './utils/clipboard';
import {openScreenshotPreview} from './windows/screenshot';

let activeCapture: ChildProcess | undefined;

const getScreenshotPath = () => {
  const timestamp = Date.now();
  return path.join(os.tmpdir(), `kap-screenshot-${timestamp}.png`);
};

// The capture is the unedited original, so don't leave it in the temp folder once nothing needs it.
const deleteCapture = async (filePath: string) => {
  try {
    await fs.promises.rm(filePath, {force: true});
  } catch (error) {
    console.error('Could not delete the temporary screenshot:', error);
  }
};

const openEditor = async (filePath: string) => {
  const screenshotId = randomUUID();
  // Clipboard work runs in one queue, so the editor's clipboard updates wait for this copy.
  copyImageToClipboard(nativeImage.createFromPath(filePath), screenshotId).catch((error: unknown) => {
    console.error('Could not copy the screenshot to the clipboard:', error);
  });
  const kapWindow = await openScreenshotPreview(filePath, screenshotId);
  kapWindow.browserWindow.once('closed', () => {
    void deleteCapture(filePath);
  });
};

export const captureScreenshot = (bounds?: {x: number; y: number; width: number; height: number}) => {
  if (activeCapture) {
    activeCapture.kill();
  }

  const filePath = getScreenshotPath();
  const args = bounds
    ? [
      '-R',
      `${Math.round(bounds.x)},${Math.round(bounds.y)},${Math.round(bounds.width)},${Math.round(bounds.height)}`,
      '-x',
      filePath,
    ]
    : ['-i', '-x', filePath];

  activeCapture = spawn('/usr/sbin/screencapture', args, {stdio: 'ignore'});

  activeCapture.once('exit', code => {
    activeCapture = undefined;

    if (code !== 0) {
      void deleteCapture(filePath);
      return;
    }

    openEditor(filePath).catch((error: unknown) => {
      console.error('Could not open the screenshot editor:', error);
      void deleteCapture(filePath);
    });
  });
};

export const captureScreenshotToClipboard = (bounds?: {x: number; y: number; width: number; height: number}) => {
  if (activeCapture) {
    activeCapture.kill();
  }

  const filePath = getScreenshotPath();
  const args = bounds
    ? ['-R', `${Math.round(bounds.x)},${Math.round(bounds.y)},${Math.round(bounds.width)},${Math.round(bounds.height)}`, '-x', filePath]
    : ['-x', filePath];

  activeCapture = spawn('/usr/sbin/screencapture', args, {stdio: 'ignore'});

  activeCapture.once('exit', code => {
    activeCapture = undefined;

    if (code === 0) {
      // The image is read into memory here, so the file can be deleted right away.
      const image = nativeImage.createFromPath(filePath);
      copyImageToClipboard(image).catch((error: unknown) => {
        console.error('Could not copy the screenshot to the clipboard:', error);
      });
    }

    void deleteCapture(filePath);
  });
};
