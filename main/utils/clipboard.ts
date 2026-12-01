import {pathToFileURL} from 'node:url';
import {clipboard, ClipboardItem, type NativeImage} from 'electron';

// Since Electron 45 the clipboard follows the W3C Clipboard API: writes are asynchronous ClipboardItems.

// A private pasteboard type written next to a screenshot's image. Other apps ignore it, and it disappears as
// soon as anything else is copied. Comparing the image itself doesn't work: Electron re-encodes PNGs on read.
const screenshotIdType = 'electron application/osclipboard;format="com.wulkano.kap.screenshot-id"';

// Pass `screenshotId` to tag the copy, so clipboardHoldsScreenshot can tell later whether it is still there.
export const copyImageToClipboard = async (image: NativeImage, screenshotId?: string) => {
  const png = new Blob([new Uint8Array(image.toPNG())], {type: 'image/png'});
  const data: Record<string, Blob | string> = screenshotId
    ? {'image/png': png, [screenshotIdType]: screenshotId}
    : {'image/png': png};

  return clipboard.write([new ClipboardItem(data)]);
};

// True while the clipboard still holds the copy tagged with this screenshot ID, so nothing else was copied since.
export const clipboardHoldsScreenshot = async (screenshotId: string) => {
  const items = await clipboard.read();
  const item = items.find(item => item.types.includes(screenshotIdType));
  if (!item) {
    return false;
  }

  const storedId = await item.getType(screenshotIdType);
  return await storedId.text() === screenshotId;
};

// On macOS, text/uri-list becomes real file references, so Finder and other apps paste the files themselves.
export const copyFilesToClipboard = async (filePaths: string[]) => clipboard.write([
  new ClipboardItem({'text/uri-list': filePaths.map(filePath => pathToFileURL(filePath).href).join('\r\n')}),
]);
