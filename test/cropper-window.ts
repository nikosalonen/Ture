import test from 'ava';
import type * as ElectronMock from './mocks/electron';
import type * as WindowManagerMock from './mocks/window-manager';
import {mockImport} from './helpers/mocks';

type Cropper = {open: () => Promise<void>; isOpen: () => boolean};

const electron = require('electron') as typeof ElectronMock;

mockImport('../utils/routes', 'routes');
mockImport('../common/settings', 'settings');
mockImport('../common/system-permissions', 'system-permissions');
const {windowManager} = mockImport('./manager', 'window-manager') as typeof WindowManagerMock;

let cropper: Cropper;
(windowManager as any).setCropper = (newCropper: Cropper) => {
  cropper = newCropper;
};

require('../main/windows/cropper');

const send = (emitter: {on: typeof electron.app.on}, name: string, ...args: any[]) => {
  for (const call of emitter.on.getCalls()) {
    const [event, listener] = call.args;
    if (event === name) {
      listener(...args);
    }
  }
};

// Opening waits until the page of each new window tells that it listens, so answer for the page.
const openCropper = async () => {
  const opening = cropper.open();
  await new Promise(resolve => {
    setImmediate(resolve);
  });

  for (const {webContents} of electron.BrowserWindow.getAllWindows()) {
    send(electron.ipcMain, 'cropper-renderer-ready', {sender: webContents});
  }

  await opening;
};

test('the cropper opens again after a canceled quit and leaves nothing of the old one behind', async t => {
  await openCropper();
  t.true(cropper.isOpen());

  // The user can cancel the quit after this event, and then the app goes on.
  send(electron.app, 'before-quit');

  t.false(cropper.isOpen());
  t.is(electron.BrowserWindow.getAllWindows().length, 0);
  // Otherwise the old subscription closes the next cropper when the user switches to another Space.
  t.true(electron.systemPreferences.unsubscribeWorkspaceNotification.calledOnceWithExactly(1));
  t.true(electron.ipcMain.removeListener.notCalled);

  await openCropper();
  t.true(cropper.isOpen());
  t.is(electron.BrowserWindow.getAllWindows().length, 1);
});
