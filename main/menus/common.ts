import {app, dialog} from 'electron';
import {setTimeout as delay} from 'node:timers/promises';
import {supportedVideoExtensions} from '../common/constants';
import {openFiles} from '../utils/open-files';
import {openNewGitHubIssue} from '../utils/github-issue';
import {getDisplayedMacosVersion} from '../utils/system-version';
import {REPO_URL} from '../utils/repository';
import {windowManager} from '../windows/manager';
import {getCurrentMenuItem, MenuItemId} from './utils';

export const getPreferencesMenuItem = () => ({
  id: MenuItemId.preferences,
  label: 'Preferences…',
  click: async () => windowManager.preferences?.open(),
});

export const getAboutMenuItem = () => ({
  id: MenuItemId.about,
  label: `About ${app.name}`,
  click() {
    windowManager.cropper?.close();
    app.focus();
    app.showAboutPanel();
  },
});

export const getOpenFileMenuItem = () => ({
  id: MenuItemId.openVideo,
  label: 'Open Video…',
  accelerator: 'Command+O',
  async click() {
    windowManager.cropper?.close();

    await delay(200);

    app.focus();
    const {canceled, filePaths} = await dialog.showOpenDialog({
      filters: [{name: 'Videos', extensions: supportedVideoExtensions}],
      properties: ['openFile', 'multiSelections'],
    });

    if (!canceled && filePaths) {
      openFiles(...filePaths);
    }
  },
});

export const getExportHistoryMenuItem = () => ({
  label: 'Export History',
  click: async () => windowManager.exports?.open(),
  enabled: getCurrentMenuItem(MenuItemId.exportHistory)?.enabled ?? false,
  id: MenuItemId.exportHistory,
});

export const getCheckForUpdatesMenuItem = () => ({
  id: MenuItemId.checkForUpdates,
  label: 'Check for Updates…',
  click() {
    const {checkForUpdates} = require('../updater');
    checkForUpdates({silent: false});
  },
});

export const getSendFeedbackMenuItem = () => ({
  id: MenuItemId.sendFeedback,
  label: 'Send Feedback…',
  async click() {
    await openNewGitHubIssue({
      repoUrl: REPO_URL,
      body: getIssueBody(),
    });
  },
});

// Keep this in step with .github/ISSUE_TEMPLATE.md, which people see when they
// open an issue on GitHub.
const getIssueBody = () => `
<!--
Thank you for helping us test Ture. Your feedback helps us make Ture better for everyone!

Before you continue, please search the existing issues to avoid duplicates.
When you're ready to open a new issue, include as much information as possible. You can use the template below for bug reports.

Steps to reproduce:   If applicable, the steps that lead to the problem.
Current behavior:     What Ture does now.
Expected behavior:    What you expected Ture to do.
Workaround:           A workaround, if you found one. (It helps others who run into the same problem!)
-->

**macOS version:**    ${getDisplayedMacosVersion()}
**Ture version:**     ${app.getVersion()}

#### Steps to reproduce

#### Current behavior

#### Expected behavior

#### Workaround

<!-- If you have additional information, enter it below. -->
`;
