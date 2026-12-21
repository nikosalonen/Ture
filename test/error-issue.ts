import {homedir} from 'node:os';
import process from 'node:process';
import test from 'ava';
import {getErrorIssue, isThirdPartyPlugin} from '../main/utils/error-issue';

// Electron adds process.getSystemVersion(); plain Node does not have it.
(process as any).getSystemVersion = () => '26.1';

const ture = 'https://github.com/nikosalonen/Ture';
const saveToDisk = {isBuiltIn: true, repoUrl: ''};
const giphy = {isBuiltIn: false, repoUrl: 'https://github.com/wulkano/kap-giphy'};
const pluginWithoutRepo = {isBuiltIn: false, repoUrl: ''};

test('Ture\'s own errors go to Ture\'s repo', t => {
  const issue = getErrorIssue({title: 'Unhandled Error', stack: 'Error: boom'});

  t.is(issue?.repoUrl, ture);
  t.is(issue?.title, 'Unhandled Error');
  t.regex(issue?.body ?? '', /\*\*macOS version:\*\* {4}26\.1/);
  t.regex(issue?.body ?? '', /\*\*Ture version:\*\* {5}0\.0\.0\n/);
});

// Save to Disk failing on a full disk is Ture's bug, not a plugin author's.
test('built-in plugin errors go to Ture\'s repo', t => {
  const issue = getErrorIssue({title: 'Save failed', stack: 'Error: ENOSPC', plugin: saveToDisk});

  t.is(issue?.repoUrl, ture);
  t.notRegex(issue?.body ?? '', /fork of Kap/);
  t.false(isThirdPartyPlugin(saveToDisk));
});

test('third-party plugin errors go to the plugin\'s repo and say what Ture is', t => {
  const issue = getErrorIssue({title: 'Upload failed', stack: 'Error: 401', plugin: giphy});

  t.is(issue?.repoUrl, 'https://github.com/wulkano/kap-giphy');
  t.regex(issue?.body ?? '', /\*\*Ture version:\*\* {5}0\.0\.0 \(a fork of Kap\)/);
  t.true(isThirdPartyPlugin(giphy));
});

test('a third-party plugin without a GitHub repo gets no issue', t => {
  t.is(getErrorIssue({title: 'Upload failed', stack: 'Error: 401', plugin: pluginWithoutRepo}), undefined);
});

test('the issue hides the home folder', t => {
  const stack = `Error: ENOENT: no such file or directory, open '${homedir()}/Movies/Kaptures/clip.mp4'`;
  const body = getErrorIssue({title: 'Export failed', stack})?.body ?? '';

  t.true(body.includes('open \'~/Movies/Kaptures/clip.mp4\''));
  t.false(body.includes(homedir()));
});

test('a long stack is shortened so the link stays under GitHub\'s limit', t => {
  const longStack = 'x'.repeat(5000);
  const body = getErrorIssue({title: 'Error', stack: longStack})?.body ?? '';

  t.false(body.includes('x'.repeat(2001)));
  t.true(body.includes('x'.repeat(2000)));
  t.true(body.includes('Copy Error has the full text'));

  const issueUrl = new URL(`${ture}/issues/new`);
  issueUrl.searchParams.set('title', 'Error');
  issueUrl.searchParams.set('body', body);
  t.true(issueUrl.href.length < 8000);
});

test('a stack at the limit is kept whole', t => {
  const body = getErrorIssue({title: 'Error', stack: 'x'.repeat(2000)})?.body ?? '';

  t.true(body.includes('x'.repeat(2000)));
  t.false(body.includes('shortened'));
});
