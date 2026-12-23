import ava from 'ava';
import sinon from 'sinon';
import type * as ExportModule from '../main/export';
import {ExportStatus, Format} from '../main/common/types';
import {mockImport} from './helpers/mocks';

// These tests replace console.error, so run them one at a time.
const test = ava.serial;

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

const settle = async () => new Promise(resolve => {
  setImmediate(resolve);
});

// An export that was canceled and retried while its first run ignores the cancel, like an upload that
// can't be stopped. The test decides when each run ends.
const retryWhileFirstRunContinues = async () => {
  const runs: Array<PromiseWithResolvers<void> & {context: any}> = [];
  const retriedExport = createExport(async (context: any) => {
    const run = {...Promise.withResolvers<void>(), context};
    runs.push(run);
    await run.promise;
  });

  retriedExport.start();
  retriedExport.cancel();
  await settle();
  retriedExport.retry();
  await settle();

  return {retriedExport, firstRun: runs[0]!, secondRun: runs[1]!};
};

test('a canceled run that ends during the retry does not complete the export', async t => {
  const {retriedExport, firstRun, secondRun} = await retryWhileFirstRunContinues();

  firstRun.resolve();
  await settle();
  t.is(retriedExport.status, ExportStatus.inProgress);

  secondRun.resolve();
  await settle();
  t.is(retriedExport.status, ExportStatus.completed);
});

test('a canceled run that fails during the retry is only logged', async t => {
  const logError = sinon.stub(console, 'error');
  try {
    const {retriedExport, firstRun, secondRun} = await retryWhileFirstRunContinues();
    const error = new Error('Upload failed');

    firstRun.reject(error);
    await settle();
    t.is(retriedExport.status, ExportStatus.inProgress);
    t.is(retriedExport.data.error, undefined);
    t.true(logError.getCalls().some(({args}) => args.includes(error)));

    secondRun.resolve();
    await settle();
    t.is(retriedExport.status, ExportStatus.completed);
  } finally {
    logError.restore();
  }
});

test('canceling an export logs nothing', async t => {
  const logError = sinon.stub(console, 'error');
  try {
    const canceledExport = createExport(async () => new Promise(() => {}));
    canceledExport.start();
    canceledExport.cancel();
    await settle();

    t.is(canceledExport.status, ExportStatus.canceled);
    t.true(logError.notCalled);
  } finally {
    logError.restore();
  }
});

test('a canceled run can not cancel the retry or change its progress', async t => {
  const {retriedExport, firstRun, secondRun} = await retryWhileFirstRunContinues();

  secondRun.context.setProgress('Uploading again', 0.1);
  firstRun.context.setProgress('Uploading', 0.9);
  firstRun.context.cancel();
  await settle();

  t.is(retriedExport.status, ExportStatus.inProgress);
  t.like(retriedExport.data, {message: 'Uploading again', progress: 0.1});

  secondRun.context.cancel();
  await settle();
  t.is(retriedExport.status, ExportStatus.canceled);
});
