import test from 'ava';
import sinon from 'sinon';
import type * as ExportModule from '../main/export';
import {ExportStatus, Format} from '../main/common/types';
import {mockImport} from './helpers/mocks';

mockImport('electron-better-ipc', 'electron-better-ipc');
mockImport('./windows/manager', 'window-manager');
mockImport('../windows/manager', 'window-manager');

// Use require so the module loads after the mocks above. Import statements
// are hoisted and would load it first.
// eslint-disable-next-line @typescript-eslint/naming-convention
const {default: Export} = require('../main/export') as typeof ExportModule;

const createExport = (action: (context: any) => Promise<void>) => new Export(
  {title: 'Recording', generatePreviewImage: async () => undefined} as any,
  Format.mp4,
  {
    width: 100, height: 100, fps: 30, startTime: 0, endTime: 1, shouldCrop: true, shouldMute: false,
  },
  {
    plugin: {config: {}} as any,
    service: {title: 'Save to Disk', formats: [Format.mp4], action} as any,
    extras: {targetFilePath: '/some/file.mp4'},
  },
);

test('retrying a canceled export runs the service again as an export that is not canceled', async t => {
  const contexts: any[] = [];
  const action = sinon.fake(async (context: any) => {
    contexts.push(context);

    // The first run is still busy when the user cancels it.
    if (contexts.length === 1) {
      await new Promise(() => {});
    }
  });

  const canceledExport = createExport(action);
  canceledExport.start();
  canceledExport.cancel();
  await Promise.resolve();
  t.is(canceledExport.status, ExportStatus.canceled);

  canceledExport.retry();
  await new Promise(resolve => {
    setImmediate(resolve);
  });

  t.is(canceledExport.status, ExportStatus.completed);
  t.false(contexts[1].isCanceled);
  t.is(contexts[1].targetFilePath, '/some/file.mp4');
  // The first run may still be stopping, so it has to stay canceled.
  t.true(contexts[0].isCanceled);
});
