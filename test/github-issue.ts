import test from 'ava';
import {getGitHubRepoUrl} from '../main/utils/github-issue';

test('getGitHubRepoUrl reads the forms package.json uses for a GitHub repository', t => {
  const repo = 'https://github.com/wulkano/kap-giphy';

  t.is(getGitHubRepoUrl('git+https://github.com/wulkano/kap-giphy.git'), repo);
  t.is(getGitHubRepoUrl('https://github.com/wulkano/kap-giphy#readme'), repo);
  t.is(getGitHubRepoUrl('https://github.com/wulkano/kap-giphy/'), repo);
  t.is(getGitHubRepoUrl('git@github.com:wulkano/kap-giphy.git'), repo);
  t.is(getGitHubRepoUrl('git://github.com/wulkano/kap-giphy.git'), repo);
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
});
