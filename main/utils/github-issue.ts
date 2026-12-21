import {shell} from 'electron';
import {isSafeExternalUrl} from '../common/external-url';

type IssueOptions = {
  repoUrl: string;
  title?: string;
  body?: string;
};

// Opens GitHub's "new issue" form with the fields filled in. Plugin repo URLs come
// from npm, so only web links may open.
export const openNewGitHubIssue = async ({repoUrl, title, body}: IssueOptions) => {
  try {
    const url = new URL(`${repoUrl}/issues/new`);

    if (title) {
      url.searchParams.set('title', title);
    }

    if (body) {
      url.searchParams.set('body', body);
    }

    if (!isSafeExternalUrl(url.href)) {
      console.error('[github-issue] Refused to open a link that is not a web link:', url.href);
      return;
    }

    await shell.openExternal(url.href);
  } catch (error) {
    // Logged, not thrown: an unhandled rejection shows an error dialog that
    // offers Open Issue again.
    console.error('[github-issue] Could not open the new issue form:', error);
  }
};

// GitHub user and organization names can't contain dots, so example.com/page
// isn't taken for a repository.
const shorthandRepository = /^(?:github:)?([\w-]+)\/([\w\-.]+)$/;

// Turns a link from package.json, such as a repository URL or homepage, into
// https://github.com/owner/repo. Returns undefined when the link isn't on GitHub,
// because only GitHub has the /issues/new form.
export const getGitHubRepoUrl = (link: string | undefined) => {
  if (!link) {
    return undefined;
  }

  const shorthand = shorthandRepository.exec(link);
  const webLink = shorthand
    ? `https://github.com/${shorthand[1]}/${shorthand[2]}`
    : link.replace(/^git\+/, '').replace(/^git@github\.com:/, 'https://github.com/');

  let url: URL;
  try {
    url = new URL(webLink);
  } catch {
    return undefined;
  }

  if (url.hostname !== 'github.com' && url.hostname !== 'www.github.com') {
    return undefined;
  }

  const [owner, repo] = url.pathname.split('/').filter(Boolean);
  return !owner || !repo ? undefined : `https://github.com/${owner}/${repo.replace(/\.git$/, '')}`;
};
