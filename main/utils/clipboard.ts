import {pathToFileURL} from 'node:url';
import {clipboard, ClipboardItem, type NativeImage} from 'electron';

// Since Electron 45 the clipboard follows the W3C Clipboard API: reads and writes are asynchronous.

// A private pasteboard type written next to a screenshot's image. Other apps ignore it, and it disappears as
// soon as anything else is copied. Comparing the image itself doesn't work: Electron re-encodes PNGs on read.
const screenshotIdType = 'electron application/osclipboard;format="com.wulkano.kap.screenshot-id"';

// All clipboard work in the app runs here one step at a time, so a check and the write after it can't
// interleave with another copy, such as a new capture. Copies made by other apps can still land in between.
let clipboardQueue: Promise<unknown> = Promise.resolve();
const queueClipboardWork = async <T>(work: () => Promise<T>): Promise<T> => {
  const result = clipboardQueue.then(work);
  clipboardQueue = result.catch(() => undefined);
  return result;
};

const writeImage = async (image: NativeImage, screenshotId?: string) => {
  const png = new Blob([new Uint8Array(image.toPNG())], {type: 'image/png'});
  const data: Record<string, Blob | string> = screenshotId
    ? {'image/png': png, [screenshotIdType]: screenshotId}
    : {'image/png': png};

  return clipboard.write([new ClipboardItem(data)]);
};

const holdsScreenshot = async (screenshotId: string) => {
  const items = await clipboard.read();
  const item = items.find(item => item.types.includes(screenshotIdType));
  if (!item) {
    return false;
  }

  const storedId = await item.getType(screenshotIdType);
  return await storedId.text() === screenshotId;
};

// Pass `screenshotId` to tag the copy, so replaceScreenshotOnClipboard can tell later whether it is still there.
export const copyImageToClipboard = async (image: NativeImage, screenshotId?: string) => queueClipboardWork(
  async () => writeImage(image, screenshotId),
);

// True while the clipboard still holds the copy tagged with this screenshot ID, so nothing else was copied since.
export const clipboardHoldsScreenshot = async (screenshotId: string) => queueClipboardWork(
  async () => holdsScreenshot(screenshotId),
);

// Replaces the screenshot's tagged copy with `image`. Leaves the clipboard alone, and returns false, if
// something else was copied since.
export const replaceScreenshotOnClipboard = async (image: NativeImage, screenshotId: string) => queueClipboardWork(
  async () => {
    if (!await holdsScreenshot(screenshotId)) {
      return false;
    }

    await writeImage(image, screenshotId);
    return true;
  },
);

export const copyTextToClipboard = async (text: string) => queueClipboardWork(async () => clipboard.writeText(text));

// On macOS, text/uri-list becomes real file references, so Finder and other apps paste the files themselves.
export const copyFilesToClipboard = async (filePaths: string[]) => queueClipboardWork(async () => clipboard.write([
  new ClipboardItem({'text/uri-list': filePaths.map(filePath => pathToFileURL(filePath).href).join('\r\n')}),
]));
