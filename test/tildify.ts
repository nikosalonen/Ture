import test from 'ava';
import tildify, {tildifyText} from '../main/common/tildify';

const home = '/Users/kap';

test('paths inside the home folder start with ~', t => {
  t.is(tildify('/Users/kap/Movies/Kaptures', home), '~/Movies/Kaptures');
  t.is(tildify('/Users/kap', home), '~');
  t.is(tildify('/Users/kap/Movies/Kaptures', `${home}/`), '~/Movies/Kaptures');
});

test('other paths stay as they are', t => {
  t.is(tildify('/Volumes/Media/Kaptures', home), '/Volumes/Media/Kaptures');
  t.is(tildify('/Users/kapture/Movies', home), '/Users/kapture/Movies');
  t.is(tildify('/Users', home), '/Users');
});

test('an unknown or root home folder changes nothing', t => {
  t.is(tildify('/Users/kap/Movies', ''), '/Users/kap/Movies');
  t.is(tildify('/Users/kap/Movies', '/'), '/Users/kap/Movies');
});

test('tildifyText shortens every home folder path in a block of text', t => {
  const text = [
    'Error: ENOENT: no such file or directory, open \'/Users/kap/Movies/Kaptures/clip.mp4\'',
    '    at Object.openSync (node:fs:573:18)',
    '    at /Users/kap/dev/ture/main/export.ts:10:5',
  ].join('\n');

  t.is(tildifyText(text, home), [
    'Error: ENOENT: no such file or directory, open \'~/Movies/Kaptures/clip.mp4\'',
    '    at Object.openSync (node:fs:573:18)',
    '    at ~/dev/ture/main/export.ts:10:5',
  ].join('\n'));
});

test('tildifyText leaves other paths and unknown home folders alone', t => {
  t.is(tildifyText('/Users/kapture/Movies and /Users/kap.old', home), '/Users/kapture/Movies and /Users/kap.old');
  t.is(tildifyText('home is /Users/kap', home), 'home is ~');
  t.is(tildifyText('/Users/kap/Movies', ''), '/Users/kap/Movies');
  t.is(tildifyText('/Users/kap/Movies', '/'), '/Users/kap/Movies');
  t.is(tildifyText('/Users/k.p/Movies and /Users/kxp/Movies', '/Users/k.p'), '~/Movies and /Users/kxp/Movies');
});

test('tildifyText handles a home folder with a trailing slash and paths inside brackets', t => {
  t.is(tildifyText('    at run (/Users/kap/dev/ture/main/export.ts:10:5)', `${home}/`), '    at run (~/dev/ture/main/export.ts:10:5)');
});
