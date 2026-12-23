import {EventEmitter} from 'node:events';
import type {Tray} from 'electron';
import ava from 'ava';
import sinon from 'sinon';
import type * as TrayModule from '../main/tray';
import type * as ApertureMock from './mocks/aperture';
import {mockImport} from './helpers/mocks';

const test = ava.serial;

const {pauseRecording, resumeRecording, stopRecording} = mockImport('./aperture', 'aperture') as typeof ApertureMock;
mockImport('../aperture', 'aperture');
mockImport('./menus/cog', 'cog-menu');
mockImport('./utils/open-files', 'open-files');
mockImport('./windows/manager', 'window-manager');
mockImport('./plugins', 'plugins');

// Use require so the module loads after the mocks above. Import statements
// are hoisted and would load it first.
const {
  initializeTray, resetTray, setPausedTray, setRecordingTray, setStartingTray,
} = require('../main/tray') as typeof TrayModule;

class FakeTray extends EventEmitter {
  setImage = sinon.fake();
  popUpContextMenu = sinon.fake();
}

const tray = new FakeTray();
initializeTray(tray as unknown as Tray);

const click = ({altKey = false} = {}) => {
  tray.emit('click', {altKey});
};

test.beforeEach(() => {
  for (const fake of [pauseRecording, resumeRecording, stopRecording]) {
    fake.resetHistory();
  }

  setStartingTray();
  setRecordingTray();
});

test.afterEach.always(() => {
  resetTray();
});

test('clicking the icon of a paused recording only resumes it', t => {
  // Paused from the menu or with the shortcut, so the recording's own click handler has not run.
  setPausedTray();
  click();

  t.true(resumeRecording.calledOnce);
  t.true(stopRecording.notCalled);
});

test('clicking the icon after a resume stops the recording and does nothing else', t => {
  setPausedTray();
  setRecordingTray();
  click();

  t.true(stopRecording.calledOnce);
  t.true(resumeRecording.notCalled);
});

test('option-clicking the icon pauses the recording', t => {
  click({altKey: true});

  t.true(pauseRecording.calledOnce);
  t.true(stopRecording.notCalled);
});

// A failed pause shows the recording icon again while its animation can still be running.
test('the pause icon stays when the recording icon was shown twice', async t => {
  setRecordingTray();
  setPausedTray();
  tray.setImage.resetHistory();

  // The animation changes the icon every 20 ms.
  await new Promise(resolve => {
    setTimeout(resolve, 100);
  });
  t.true(tray.setImage.notCalled);
});
