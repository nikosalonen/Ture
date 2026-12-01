import {Buffer} from 'node:buffer';
import ava from 'ava';
import sinon from 'sinon';
import {
  clipboardHoldsScreenshot,
  copyFilesToClipboard,
  copyImageToClipboard,
  copyTextToClipboard,
  replaceScreenshotOnClipboard,
} from '../main/utils/clipboard';

const test = ava.serial;

// The test mock from test/mocks/electron.ts, typed loosely so tests can swap its fakes.
const electron: any = require('electron');

type ClipboardContents = Record<string, Blob | string>;

let clipboardContents: ClipboardContents;

// An in-memory clipboard. A read sees the clipboard as it was when the read started and finishes a moment
// later, like the real asynchronous API, so other clipboard work can run in between.
test.beforeEach(() => {
  clipboardContents = {};
  electron.clipboard.write = sinon.fake(async ([item]: [{items: ClipboardContents}]) => {
    clipboardContents = item.items;
  });
  electron.clipboard.writeText = sinon.fake(async (text: string) => {
    clipboardContents = {'text/plain': text};
  });
  electron.clipboard.read = sinon.fake(async () => {
    const contents = clipboardContents;
    await new Promise(resolve => {
      setImmediate(resolve);
    });
    return [{
      types: Object.keys(contents),
      async getType(type: string) {
        const value = contents[type];
        return typeof value === 'string' ? new Blob([value]) : value;
      },
    }];
  });
});

// eslint-disable-next-line @typescript-eslint/naming-convention -- the NativeImage method name
const fakeImage = (...bytes: number[]) => ({toPNG: () => Buffer.from(bytes)}) as any;
const image = fakeImage(0x89, 0x50, 0x4E, 0x47);
const editedImage = fakeImage(0x89, 0x50, 0x4E, 0x47, 0x01);

const clipboardPng = async () => {
  const blob = clipboardContents['image/png'] as Blob;
  return Buffer.from(await blob.arrayBuffer());
};

test('copying files puts file URLs on the clipboard', async t => {
  await copyFilesToClipboard(['/Users/me/Kap Recording.gif', '/tmp/second.mp4']);

  t.deepEqual(clipboardContents, {
    'text/uri-list': 'file:///Users/me/Kap%20Recording.gif\r\nfile:///tmp/second.mp4',
  });
});

test('copying an image puts its PNG data on the clipboard', async t => {
  await copyImageToClipboard(image);

  t.is((clipboardContents['image/png'] as Blob).type, 'image/png');
  t.deepEqual(await clipboardPng(), image.toPNG());
});

test('a tagged screenshot copy is recognized until something else is copied', async t => {
  await copyImageToClipboard(image, 'screenshot-1');
  t.true(await clipboardHoldsScreenshot('screenshot-1'));
  t.false(await clipboardHoldsScreenshot('screenshot-2'));

  await copyFilesToClipboard(['/tmp/other.png']);
  t.false(await clipboardHoldsScreenshot('screenshot-1'));
});

test('an untagged image copy is not taken for a screenshot', async t => {
  await copyImageToClipboard(image);
  t.false(await clipboardHoldsScreenshot('screenshot-1'));
});

test('replacing a screenshot updates its copy but leaves anything copied since', async t => {
  await copyImageToClipboard(image, 'screenshot-1');
  t.true(await replaceScreenshotOnClipboard(editedImage, 'screenshot-1'));
  t.deepEqual(await clipboardPng(), editedImage.toPNG());
  t.true(await clipboardHoldsScreenshot('screenshot-1'));

  await copyFilesToClipboard(['/tmp/other.png']);
  t.false(await replaceScreenshotOnClipboard(editedImage, 'screenshot-1'));
  t.deepEqual(Object.keys(clipboardContents), ['text/uri-list']);
});

test('replacing a screenshot cannot overwrite a newer capture copied while it checks', async t => {
  await copyImageToClipboard(image, 'older');

  // Started together, as when an older editor updates the clipboard just as a new capture is copied.
  const update = replaceScreenshotOnClipboard(editedImage, 'older');
  const newCapture = copyImageToClipboard(image, 'newer');
  await Promise.all([update, newCapture]);

  t.true(await clipboardHoldsScreenshot('newer'));
});

test('replacing a screenshot cannot overwrite text copied in the app while it checks', async t => {
  await copyImageToClipboard(image, 'screenshot-1');

  // Started together, as when Copy Error is clicked just as the editor updates the clipboard.
  const update = replaceScreenshotOnClipboard(editedImage, 'screenshot-1');
  const textCopy = copyTextToClipboard('Error details');
  await Promise.all([update, textCopy]);

  t.deepEqual(clipboardContents, {'text/plain': 'Error details'});
});

test('a failed clipboard write does not block later ones', async t => {
  electron.clipboard.write = sinon.fake.rejects(new Error('Pasteboard unavailable'));
  await t.throwsAsync(copyImageToClipboard(image), {message: 'Pasteboard unavailable'});

  electron.clipboard.write = sinon.fake.resolves(undefined);
  await copyImageToClipboard(image);
  t.true(electron.clipboard.write.calledOnce);
});
