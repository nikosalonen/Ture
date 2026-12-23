import test from 'ava';

const loadSettings = () => {
  const settingsPath = require.resolve('../main/common/settings');
  delete require.cache[settingsPath];
  return require(settingsPath).settings;
};

// Every start of the app loads the module once, on top of the settings file from the last run.
test('shortcuts that the user turned off stay off after a restart', t => {
  const settings = loadSettings();
  t.true(settings.get('enableShortcuts'));

  settings.set('enableShortcuts', false);

  t.false(loadSettings().get('enableShortcuts'));
});

test('an old setting that turned the shortcut off still turns shortcuts off once', t => {
  const oldSettings = loadSettings();
  oldSettings.set('enableShortcuts', true);
  oldSettings.set('recordKeyboardShortcut', false);

  const settings = loadSettings();
  t.false(settings.get('enableShortcuts'));

  settings.set('enableShortcuts', true);
  t.true(loadSettings().get('enableShortcuts'));
});
