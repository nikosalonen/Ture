// Returns the home folder without a trailing slash, or '' when it is unknown or "/".
const getUsableHome = (homeDirectory: string) => {
  if (!homeDirectory || homeDirectory === '/') {
    return '';
  }

  return homeDirectory.endsWith('/') ? homeDirectory.slice(0, -1) : homeDirectory;
};

// Shows a path inside the home folder as ~/…, like the tildify package. The
// renderer can't use that package: its bundle replaces node:os with a browser
// version whose homedir() is "/", so nothing was ever shortened.
const tildify = (absolutePath: string, homeDirectory: string) => {
  const home = getUsableHome(homeDirectory);
  if (!home) {
    return absolutePath;
  }

  if (absolutePath === home) {
    return '~';
  }

  return absolutePath.startsWith(`${home}/`) ? `~${absolutePath.slice(home.length)}` : absolutePath;
};

// Shortens every home folder path inside a block of text, such as an error
// message with its stack trace, so it doesn't show the user's account name.
export const tildifyText = (text: string, homeDirectory: string) => {
  const home = getUsableHome(homeDirectory);
  if (!home) {
    return text;
  }

  const escapedHome = home.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`);
  // The lookahead stops /Users/kap from matching inside another name, such as
  // /Users/kapture or /Users/kap-old.
  return text.replaceAll(new RegExp(String.raw`${escapedHome}(?![\w.-])`, 'g'), '~');
};

export default tildify;
