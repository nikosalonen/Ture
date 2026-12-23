import {app} from 'electron';

export const QUIT_TIMEOUT_MS = 5000;

/**
Runs `cleanUp` when the app quits, and then exits.

It waits for 'will-quit', which Electron sends once every window has closed. 'before-quit' is too early: the user can still cancel after it, for example when the editor asks about an unsaved recording. By then the cleanup would have deleted that recording.
*/
export const cleanUpOnQuit = (cleanUp: () => Promise<void>) => {
  let isCleaningUp = false;

  app.on('will-quit', async event => {
    event.preventDefault();

    if (isCleaningUp) {
      return;
    }

    isCleaningUp = true;

    const forceExit = setTimeout(() => {
      console.log('Force quitting after timeout');
      app.exit(0);
    }, QUIT_TIMEOUT_MS);

    try {
      await cleanUp();
    } finally {
      clearTimeout(forceExit);
      // Not app.quit(), which would ask about running exports a second time.
      app.exit(0);
    }
  });
};
