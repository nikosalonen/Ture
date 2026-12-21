import process from 'node:process';
import path from 'node:path';
import {app} from 'electron';
import ensureError from 'ensure-error';
import cleanStack from 'clean-stack';
import {windowManager} from '../windows/manager';
import type {InstalledPlugin} from '../plugins/plugin';
import {copyTextToClipboard} from './clipboard';
import {openNewGitHubIssue} from './github-issue';
import {getErrorIssue, isThirdPartyPlugin} from './error-issue';

const ERRORS_TO_IGNORE = [
  /net::ERR_CONNECTION_TIMED_OUT/,
  /net::ERR_NETWORK_IO_SUSPENDED/,
  /net::ERR_CONNECTION_CLOSED/,
  /net::ERR_INTERNET_DISCONNECTED/,
  /net::ERR_NAME_NOT_RESOLVED/,
  /The operation couldn't be completed/,
];

const shouldIgnoreError = (errorText: string) => ERRORS_TO_IGNORE.some(regex => regex.test(errorText));

const getPrettyStack = (error: Error) => {
  const pluginsPath = path.join(app.getPath('userData'), 'plugins', 'node_modules');
  return cleanStack(error.stack ?? '', {pretty: true, basePath: pluginsPath});
};

export const showError = async (
  error: Error,
  {
    title: customTitle,
    plugin,
  }: {
    title?: string;
    plugin?: InstalledPlugin;
  } = {},
) => {
  await app.whenReady();
  const ensuredError = ensureError(error);
  const title = customTitle ?? ensuredError.name;
  const detail = getPrettyStack(ensuredError);

  console.log(error);
  if (shouldIgnoreError(`${title}\n${detail}`)) {
    return;
  }

  const mainButtons = [
    'Close',
    {
      label: 'Copy Error',
      action() {
        copyTextToClipboard(`${title}\n${detail}`).catch((copyError: unknown) => {
          console.error('Could not copy to the clipboard:', copyError);
        });
      },
    },
  ];

  const issue = getErrorIssue({title, stack: detail, plugin});
  const openIssueButton = issue && {
    label: 'Open Issue',
    async action() {
      await openNewGitHubIssue(issue);
    },
  };

  return windowManager.dialog?.open({
    title,
    detail,
    cancelId: 0,
    // Plugin errors have always made Open Issue the default. Ture's own errors
    // keep Close, so pressing Return on a full disk doesn't open GitHub.
    defaultId: openIssueButton && isThirdPartyPlugin(plugin) ? 2 : 0,
    buttons: [...mainButtons, openIssueButton].filter(Boolean),
  });
};

export const setupErrorHandling = () => {
  process.on('uncaughtException', error => {
    console.error('[main] uncaughtException', error);
    showError(error, {title: 'Unhandled Error'});
  });

  process.on('unhandledRejection', error => {
    console.error('[main] unhandledRejection', error);
    showError(ensureError(error), {title: 'Unhandled Promise Rejection'});
  });
};
