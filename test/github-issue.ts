import test from 'ava';
import sinon from 'sinon';
import {getGitHubRepoUrl, openNewGitHubIssue} from '../main/utils/github-issue';

// The test mock from test/mocks/electron.ts, typed loosely so tests can swap its fakes.
const electron: any = require('electron');

test('getGitHubRepoUrl reads the forms package.json uses for a GitHub repository', t => {
  const repo = 'https://github.com/wulkano/kap-giphy';

  t.is(getGitHubRepoUrl('git+https://github.com/wulkano/kap-giphy.git'), repo);
  t.is(getGitHubRepoUrl('https://github.com/wulkano/kap-giphy#readme'), repo);
  t.is(getGitHubRepoUrl('https://github.com/wulkano/kap-giphy/'), repo);
  t.is(getGitHubRepoUrl('git@github.com:wulkano/kap-giphy.git'), repo);
  t.is(getGitHubRepoUrl('git://github.com/wulkano/kap-giphy.git'), repo);
  t.is(getGitHubRepoUrl('ssh://git@github.com/wulkano/kap-giphy.git'), repo);
  t.is(getGitHubRepoUrl('github:wulkano/kap-giphy'), repo);
  t.is(getGitHubRepoUrl('wulkano/kap-giphy'), repo);
});

// Issues for a package in a monorepo belong to the monorepo.
test('getGitHubRepoUrl keeps only the owner and repository from deeper links', t => {
  t.is(getGitHubRepoUrl('https://github.com/owner/monorepo/tree/main/packages/kap-plugin'), 'https://github.com/owner/monorepo');
});

test('getGitHubRepoUrl refuses links that are not GitHub repositories', t => {
  t.is(getGitHubRepoUrl(undefined), undefined);
  t.is(getGitHubRepoUrl(''), undefined);
  t.is(getGitHubRepoUrl('https://example.com/kap-plugin'), undefined);
  t.is(getGitHubRepoUrl('https://gitlab.com/owner/kap-plugin'), undefined);
  t.is(getGitHubRepoUrl('https://github.com/owner'), undefined);
  t.is(getGitHubRepoUrl('not a url'), undefined);
  t.is(getGitHubRepoUrl('https://github.com.example.com/owner/kap-plugin'), undefined);
  // A homepage without https:// looks like owner/repo, but GitHub names have no dots.
  t.is(getGitHubRepoUrl('example.com/kap-plugin'), undefined);
});

test.serial('openNewGitHubIssue opens the new issue form with the fields filled in', async t => {
  electron.shell.openExternal = sinon.fake.resolves(undefined);

  await openNewGitHubIssue({repoUrl: 'https://github.com/nikosalonen/Ture', title: 'Crash & burn', body: '**macOS** 26.1'});

  const url = new URL(electron.shell.openExternal.lastArg as string);
  t.is(url.origin + url.pathname, 'https://github.com/nikosalonen/Ture/issues/new');
  t.is(url.searchParams.get('title'), 'Crash & burn');
  t.is(url.searchParams.get('body'), '**macOS** 26.1');
});

test.serial('openNewGitHubIssue refuses links that are not web links', async t => {
  electron.shell.openExternal = sinon.fake.resolves(undefined);
  const consoleError = sinon.stub(console, 'error');

  try {
    await openNewGitHubIssue({repoUrl: 'file:///Applications/Calculator.app'});
  } finally {
    consoleError.restore();
  }

  t.true(electron.shell.openExternal.notCalled);
});

// A rejection would reach the unhandled rejection handler, whose dialog offers Open Issue again.
test.serial('openNewGitHubIssue logs a failure to open the browser instead of throwing', async t => {
  electron.shell.openExternal = sinon.fake.rejects(new Error('No browser'));
  const consoleError = sinon.stub(console, 'error');

  try {
    await t.notThrowsAsync(openNewGitHubIssue({repoUrl: 'https://github.com/nikosalonen/Ture'}));
    t.true(consoleError.calledOnce);
  } finally {
    consoleError.restore();
  }
});
