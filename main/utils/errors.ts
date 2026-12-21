import process from 'node:process';
import path from 'node:path';
import {homedir} from 'node:os';
import {app} from 'electron';
import ensureError from 'ensure-error';
import cleanStack from 'clean-stack';
import {windowManager} from '../windows/manager';
import {tildifyText} from '../common/tildify';
import type {InstalledPlugin} from '../plugins/plugin';
import {copyTextToClipboard} from './clipboard';
import {openNewGitHubIssue} from './github-issue';
import {getDisplayedMacosVersion} from './system-version';
import {REPO_URL} from './repository';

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

// GitHub refuses new-issue links longer than about 8,000 characters, and URL
// encoding can make a stack trace three times longer. The top of the stack is
// the part that helps, so the issue gets that and Copy Error has the rest.
const maxStackLengthInIssue = 2000;

const shortenForIssue = (text: string) => text.length > maxStackLengthInIssue
  ? `${text.slice(0, maxStackLengthInIssue)}\n… (shortened to fit in a link. Copy Error has the full text.)`
  : text;

const getIssueBody = (title: string, errorStack: string, {isPluginError}: {isPluginError: boolean}) => {
  // Plugin issues go to the plugin's own repo. Its authors know Kap, so say what Ture is.
  const appVersion = isPluginError ? `${app.getVersion()} (a fork of Kap)` : app.getVersion();

  return `
**macOS version:**    ${getDisplayedMacosVersion()}
**Ture version:**     ${appVersion}

\`\`\`
${title}

${shortenForIssue(tildifyText(errorStack, homedir()))}
\`\`\`

<!-- If you have additional information, enter it below. -->
`;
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

  // Plugin errors go to the plugin's repo, if its package.json names one on
  // GitHub. All other errors go to Ture's.
  const issueRepoUrl = plugin ? plugin.repoUrl : REPO_URL;
  const openIssueButton = issueRepoUrl && {
    label: 'Open Issue',
    action() {
      openNewGitHubIssue({
        repoUrl: issueRepoUrl,
        title,
        body: getIssueBody(title, detail, {isPluginError: Boolean(plugin)}),
      });
    },
  };

  return windowManager.dialog?.open({
    title,
    detail,
    cancelId: 0,
    defaultId: openIssueButton ? 2 : 0,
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
