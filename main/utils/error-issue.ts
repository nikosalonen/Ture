import {homedir} from 'node:os';
import {app} from 'electron';
import type {InstalledPlugin} from '../plugins/plugin';
import {tildifyText} from '../common/tildify';
import {getDisplayedMacosVersion} from './system-version';
import {REPO_URL} from './repository';

type ErrorPlugin = Pick<InstalledPlugin, 'isBuiltIn' | 'repoUrl'>;

// GitHub rejects new-issue links that are too long, at around 8,000 characters.
// URL encoding makes a stack trace much longer, so the issue gets the top of the
// stack, which is the part that helps. Copy Error has the full text.
const maxStackLengthInIssue = 2000;

const shortenForIssue = (text: string) => text.length > maxStackLengthInIssue
  ? `${text.slice(0, maxStackLengthInIssue)}\n… (shortened to fit in a link. Copy Error has the full text.)`
  : text;

// Built-in plugins, such as Save to Disk, are part of Ture, so their errors count as Ture's.
export const isThirdPartyPlugin = (plugin?: ErrorPlugin) => Boolean(plugin && !plugin.isBuiltIn);

const getIssueBody = (title: string, stack: string, {forPluginRepo}: {forPluginRepo: boolean}) => {
  // Plugin authors know Kap, not Ture, so issues on their repos say what Ture is.
  const appVersion = forPluginRepo ? `${app.getVersion()} (a fork of Kap)` : app.getVersion();

  return `
**macOS version:**    ${getDisplayedMacosVersion()}
**Ture version:**     ${appVersion}

\`\`\`
${title}

${shortenForIssue(tildifyText(stack, homedir()))}
\`\`\`

<!-- If you have additional information, enter it below. -->
`;
};

// The issue that Open Issue opens for an error. Third-party plugin errors go to
// the plugin's GitHub repo, when one can be found. All other errors go to Ture's.
// Returns undefined when there is no repo to send the issue to.
export const getErrorIssue = ({title, stack, plugin}: {title: string; stack: string; plugin?: ErrorPlugin | undefined}) => {
  const forPluginRepo = isThirdPartyPlugin(plugin);
  const repoUrl = forPluginRepo ? plugin!.repoUrl : REPO_URL;

  return repoUrl ? {repoUrl, title, body: getIssueBody(title, stack, {forPluginRepo})} : undefined;
};
