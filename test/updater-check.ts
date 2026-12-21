import process from 'node:process';
import ava from 'ava';
import sinon from 'sinon';
import type * as Updater from '../main/updater';

const test = ava.serial;

// Replace got before the updater loads it.
const fakeGot = sinon.stub();
require.cache[require.resolve('got')] = {exports: fakeGot} as unknown as NodeJS.Module;
const {checkForUpdates, updaterState} = require('../main/updater') as typeof Updater;

// The test mock from test/mocks/electron.ts, typed loosely so tests can swap its fakes.
const electron: any = require('electron');

// Got 11 keeps the status code on error.response.
const httpError = (statusCode: number) => Object.assign(new Error(`Response code ${statusCode}`), {response: {statusCode}});

test.beforeEach(() => {
  fakeGot.reset();
  electron.dialog.showMessageBox = sinon.fake.resolves({response: 0});
  updaterState.clear();
});

// GitHub answers 404 for releases/latest until a repository has a release.
test('a repository without releases counts as up to date', async t => {
  fakeGot.rejects(httpError(404));

  await checkForUpdates({silent: false});

  t.is(electron.dialog.showMessageBox.lastArg.message, 'You’re up to date');
});

test('other errors still report a failed check', async t => {
  fakeGot.rejects(httpError(500));

  await checkForUpdates({silent: false});

  t.is(electron.dialog.showMessageBox.lastArg.message, 'Update Check Failed');
});

// Given got 9's `json: true`, got 11 sends `true` as a JSON body and throws,
// so every update check would fail.
test('asks got to parse the reply as JSON', async t => {
  fakeGot.rejects(httpError(404));

  await checkForUpdates();

  t.is(fakeGot.firstCall.args[1].responseType, 'json');
});

test('a newer release offers the update', async t => {
  /* eslint-disable @typescript-eslint/naming-convention -- GitHub API field names */
  fakeGot.resolves({body: {tag_name: 'v99.0.0', assets: []}});
  /* eslint-enable @typescript-eslint/naming-convention */

  await checkForUpdates({silent: false});

  t.is(electron.dialog.showMessageBox.lastArg.message, 'Update Available');
});

// Electron adds process.getSystemVersion(); plain Node does not have it.
const givenMacosVersion = (version: string) => {
  (process as any).getSystemVersion = () => version;
};

/* eslint-disable @typescript-eslint/naming-convention -- GitHub API field names */
const releaseNeedingMacos26 = {tag_name: 'v99.0.0', body: '<!-- kap-minimum-macos: 26.0 -->', assets: []};
/* eslint-enable @typescript-eslint/naming-convention */

test('a manual check explains when the newer release needs a newer macOS', async t => {
  givenMacosVersion('15.4.1');
  fakeGot.resolves({body: releaseNeedingMacos26});

  await checkForUpdates({silent: false});

  const {message, detail} = electron.dialog.showMessageBox.lastArg;
  t.is(message, 'Update Needs a Newer macOS');
  t.is(detail, 'Ture 99.0.0 needs macOS 26.0 or later. This Mac has macOS 15.4.1, so keep using Ture 0.0.0.');
});

test('the automatic check stays quiet when the newer release needs a newer macOS', async t => {
  givenMacosVersion('15.4.1');
  fakeGot.resolves({body: releaseNeedingMacos26});

  await checkForUpdates();

  t.true(electron.dialog.showMessageBox.notCalled);
});

test('a newer release offers the update when this Mac meets its minimum macOS', async t => {
  givenMacosVersion('26.1');
  fakeGot.resolves({body: releaseNeedingMacos26});

  await checkForUpdates();

  t.is(electron.dialog.showMessageBox.lastArg.message, 'Update Available');
});

/* eslint-disable @typescript-eslint/naming-convention -- GitHub API field names */
const release99 = {tag_name: 'v99.0.0', assets: []};
const release100 = {tag_name: 'v100.0.0', assets: []};
/* eslint-enable @typescript-eslint/naming-convention */

const ignoreThisVersionButton = 3;

test('Ignore This Version stops the automatic check from offering that release', async t => {
  givenMacosVersion('26.1');
  fakeGot.resolves({body: release99});
  electron.dialog.showMessageBox = sinon.fake.resolves({response: ignoreThisVersionButton});

  await checkForUpdates();

  t.is(electron.dialog.showMessageBox.lastArg.buttons[ignoreThisVersionButton], 'Ignore This Version');
  t.is(updaterState.get('ignoredVersion'), '99.0.0');

  electron.dialog.showMessageBox = sinon.fake.resolves({response: 0});
  await checkForUpdates();

  t.true(electron.dialog.showMessageBox.notCalled);
});

test('Not Now doesn\'t ignore the release', async t => {
  givenMacosVersion('26.1');
  fakeGot.resolves({body: release99});

  await checkForUpdates();

  t.is(electron.dialog.showMessageBox.lastArg.message, 'Update Available');
  t.is(updaterState.get('ignoredVersion'), '');
});

test('Check for Updates still offers an ignored release', async t => {
  givenMacosVersion('26.1');
  updaterState.set('ignoredVersion', '99.0.0');
  fakeGot.resolves({body: release99});

  await checkForUpdates({silent: false});

  t.is(electron.dialog.showMessageBox.lastArg.message, 'Update Available');
});

test('a release newer than the ignored one is offered again', async t => {
  givenMacosVersion('26.1');
  updaterState.set('ignoredVersion', '99.0.0');
  fakeGot.resolves({body: release100});

  await checkForUpdates();

  t.is(electron.dialog.showMessageBox.lastArg.message, 'Update Available');
});
