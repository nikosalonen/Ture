import {EventEmitter} from 'node:events';
import test from 'ava';
import sinon from 'sinon';
import type * as SetupRemoteStateModule from '../main/remote-states/setup-remote-state';
import {getChannelNames} from '../main/remote-states/utils';
import type * as BetterIpcMock from './mocks/electron-better-ipc';
import {mockImport} from './helpers/mocks';

const {handlers, ipcMain} = mockImport('electron-better-ipc', 'electron-better-ipc') as typeof BetterIpcMock;

// Use require so the module loads after the mock above. Import statements
// are hoisted and would load it first.
const {default: setupRemoteState} = require('../main/remote-states/setup-remote-state') as typeof SetupRemoteStateModule;

class FakeWindow extends EventEmitter {
  id = 1;
  isDestroyed = () => false;
}

// The editor asks before it discards a recording, and Cancel keeps the window open.
test('a window whose close was canceled keeps getting updates until it closes', async t => {
  let sendUpdate!: (state?: unknown, id?: string) => void;
  const unsubscribe = sinon.fake();

  await setupRemoteState('test', send => {
    sendUpdate = send;
    return {getState: () => 'state', subscribe: () => unsubscribe};
  });

  const window = new FakeWindow();
  const getUpdateCount = () => ipcMain.callRenderer.args.filter(([target, channel]) => target === window && channel === stateUpdated).length;
  const {subscribe, stateUpdated} = getChannelNames('test');
  await handlers.get(subscribe)?.('some-id', window);

  window.emit('close', {preventDefault() {}});
  sendUpdate('new state', 'some-id');
  t.is(getUpdateCount(), 1);
  t.true(unsubscribe.notCalled);

  window.emit('closed');
  sendUpdate('newer state', 'some-id');
  t.is(getUpdateCount(), 1);
  t.true(unsubscribe.calledOnce);
});
