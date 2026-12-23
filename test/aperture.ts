import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import type {Tray} from 'electron';
import ava from 'ava';
import sinon from 'sinon';
import type * as ApertureModule from '../main/aperture';
import type * as SettingsModule from '../main/common/settings';
import type * as RecordingHistoryModule from '../main/recording-history';
import type * as TrayModule from '../main/tray';
import type * as ScreenRecorderModule from '../main/utils/screen-recorder';
import type * as TrackDurationModule from '../main/utils/track-duration';
import type * as VideoModule from '../main/video';
import type * as DialogMock from './mocks/dialog';
import type * as WindowManagerMock from './mocks/window-manager';
import {mockImport} from './helpers/mocks';

// The recorder, the tray and the history are shared, so run the tests one at a time.
const test = ava.serial;

mockImport('electron-better-ipc', 'electron-better-ipc');
mockImport('./native-binary', 'native-binary');
mockImport('./menus/cog', 'cog-menu');
mockImport('./plugins', 'plugins');
mockImport('./plugins/service-context', 'service-context');
const {windowManager} = mockImport('./windows/manager', 'window-manager') as typeof WindowManagerMock;
mockImport('../windows/manager', 'window-manager');
const {showDialog, waitForDialog} = require('./mocks/dialog') as typeof DialogMock;
// Electron adds this. The error dialog needs it for its Open Issue button.
(process as any).getSystemVersion = () => '27.0';

// Use require so the modules load after the mocks above. Import statements
// are hoisted and would load them first.
const {initializeTray} = require('../main/tray') as typeof TrayModule;
const {
  pauseRecording, resumeRecording, startRecording, stopRecording, togglePauseRecording,
} = require('../main/aperture') as typeof ApertureModule;
const {cleanPastRecordings, recordingHistory} = require('../main/recording-history') as typeof RecordingHistoryModule;
const {settings} = require('../main/common/settings') as typeof SettingsModule;
const {getCurrentDurationStart} = require('../main/utils/track-duration') as typeof TrackDurationModule;
// eslint-disable-next-line @typescript-eslint/naming-convention
const {ScreenRecorder} = require('../main/utils/screen-recorder') as typeof ScreenRecorderModule;
// eslint-disable-next-line @typescript-eslint/naming-convention
const {Video} = require('../main/video') as typeof VideoModule;

class FakeTray extends EventEmitter {
  setImage = sinon.fake();
  popUpContextMenu = sinon.fake();
}

const tray = new FakeTray();
initializeTray(tray as unknown as Tray);

const start = async () => {
  await startRecording({
    cropperBounds: {
      x: 0, y: 0, width: 320, height: 240,
    },
    screenBounds: {
      x: 0, y: 0, width: 800, height: 600,
    },
    displayId: 1,
  });
  return recordingHistory.get('activeRecording').filePath;
};

const waitUntil = async (isDone: () => boolean) => {
  while (!isDone()) {
    await new Promise(resolve => {
      setTimeout(resolve, 5);
    });
  }
};

const click = ({altKey = false} = {}) => {
  tray.emit('click', {altKey});
};

const chooseFromMenu = (label: string) => {
  tray.emit('right-click');
  const {template} = tray.popUpContextMenu.lastCall.args[0];
  template.find((item: any) => item.label === label).click();
};

// The tray shows the pause icon and the recording's time stands still, or neither.
const isShownAsPaused = () => {
  const isPauseIcon = path.basename(tray.setImage.lastCall.args[0]) === 'pauseTemplate.png';
  return isPauseIcon === (getCurrentDurationStart() === 0) ? isPauseIcon : undefined;
};

const getHistory = () => recordingHistory.get('recordings').map(({filePath}) => filePath);

test.beforeEach(() => {
  settings.set('recordAudio', false);
  settings.set('recordingQuality', 'standard');
  recordingHistory.clear();
  showDialog.resetHistory();
});

test.afterEach.always(async () => {
  sinon.restore();
  await stopRecording();

  for (const filePath of getHistory()) {
    fs.rmSync(filePath, {force: true});
  }
});

test('a recording whose preview fails is in the history, and the error says where it is', async t => {
  // The fake recorder doesn't write a real video, so ffmpeg can't make an H.264 preview of it.
  settings.set('recordingQuality', 'high');
  sinon.replace(windowManager.editor, 'open', sinon.fake(async (video: VideoModule.Video) => {
    await video.whenPreviewReady();
  }) as any);
  const filePath = await start();

  const errorShown = waitForDialog();
  await stopRecording();

  t.deepEqual(getHistory(), [filePath]);
  t.false(recordingHistory.has('activeRecording'));
  const {title, detail, buttons} = await errorShown;
  t.is(title, 'Could not open the video in the editor');
  t.true(detail.includes(filePath));
  t.true(buttons.some((button: any) => button.label === 'Show in Finder'));

  // Opening it again from the history tries again.
  const secondErrorShown = waitForDialog();
  await Video.getOrCreate({filePath}).openEditorWindow();
  const secondError = await secondErrorShown;
  t.is(secondError.title, title);
  t.is(showDialog.callCount, 2);
});

test('a recording is in the history while its preview is being made', async t => {
  const {promise, resolve: finishOpening} = Promise.withResolvers<void>();
  sinon.replace(windowManager.editor, 'open', sinon.fake.returns(promise));
  const filePath = await start();

  const stopped = stopRecording();
  await waitUntil(() => windowManager.editor.open.called);

  t.deepEqual(getHistory(), [filePath]);

  // A second recording can start before the editor of the first one opens.
  const secondFilePath = await start();
  finishOpening();
  await stopped;
  t.is(recordingHistory.get('activeRecording').filePath, secondFilePath);
  await stopRecording();
  t.deepEqual(getHistory(), [secondFilePath, filePath]);
});

// Quitting deletes the recordings in the history. The editor asks before it discards a new recording, so
// one that never got an editor must not be deleted without a question.
test('quitting keeps a new recording that never opened in the editor', async t => {
  sinon.replace(windowManager.editor, 'open', sinon.fake.rejects(new Error('No preview')));
  const filePath = await start();
  await stopRecording();

  cleanPastRecordings();
  t.true(fs.existsSync(filePath));
  t.deepEqual(getHistory(), [filePath]);

  sinon.restore();
  await Video.getOrCreate({filePath}).openEditorWindow();
  cleanPastRecordings();
  t.false(fs.existsSync(filePath));
  t.deepEqual(getHistory(), []);
});

test('after a failed pause, the tray shows a running recording and a click stops and keeps it', async t => {
  sinon.stub(ScreenRecorder.prototype, 'pause').rejects(new Error('No answer'));
  const filePath = await start();

  const errorShown = waitForDialog();
  click({altKey: true});
  const error = await errorShown;
  t.is(error.title, 'Could not pause the recording');
  await waitUntil(() => isShownAsPaused() === false);

  click();
  await waitUntil(() => getHistory().length > 0);
  t.deepEqual(getHistory(), [filePath]);
});

test('after a failed resume, the tray shows a paused recording and its menu stops and keeps it', async t => {
  sinon.stub(ScreenRecorder.prototype, 'resume').rejects(new Error('No answer'));
  const filePath = await start();
  await pauseRecording();
  t.true(isShownAsPaused());

  const errorShown = waitForDialog();
  click();
  const error = await errorShown;
  t.is(error.title, 'Could not resume the recording');
  t.true(isShownAsPaused());
  // A click tries again.
  const secondErrorShown = waitForDialog();
  click();
  await secondErrorShown;

  chooseFromMenu('Stop');
  await waitUntil(() => getHistory().length > 0);
  t.deepEqual(getHistory(), [filePath]);
});

test('a pause that worked but was reported as failed shows as paused', async t => {
  const {pause} = ScreenRecorder.prototype;
  sinon.replace(ScreenRecorder.prototype, 'pause', async function (this: ScreenRecorderModule.ScreenRecorder) {
    await pause.call(this);
    throw new Error('The answer came too late');
  });
  await start();

  await pauseRecording();
  t.true(isShownAsPaused());

  await resumeRecording();
  await waitUntil(() => isShownAsPaused() === false);
  t.true(showDialog.calledOnce);
});

test('a recorder that does not answer keeps the state the tray showed', async t => {
  const filePath = await start();
  await pauseRecording();
  const isPaused = sinon.stub(ScreenRecorder.prototype, 'isPaused').rejects(new Error('No answer'));

  const errorShown = waitForDialog();
  await togglePauseRecording();
  await errorShown;
  t.true(isShownAsPaused());

  isPaused.restore();
  await togglePauseRecording();
  await waitUntil(() => isShownAsPaused() === false);

  await stopRecording();
  t.deepEqual(getHistory(), [filePath]);
});

test('stopping while a pause still waits for its answer shows no error', async t => {
  const {promise, reject: failPause} = Promise.withResolvers<void>();
  const pause = sinon.stub(ScreenRecorder.prototype, 'pause').returns(promise);
  const filePath = await start();
  const paused = pauseRecording();
  await waitUntil(() => pause.called);

  await stopRecording();
  failPause(new Error('The recorder stopped before "onPause"'));
  await paused;

  t.true(showDialog.notCalled);
  t.deepEqual(getHistory(), [filePath]);
});

test('pausing before the recording has started does nothing', async t => {
  const started = start();
  await pauseRecording();
  await togglePauseRecording();
  await started;

  t.true(showDialog.notCalled);
  await waitUntil(() => isShownAsPaused() === false);
});
