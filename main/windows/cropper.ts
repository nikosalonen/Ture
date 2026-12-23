import {
  BrowserWindow,
  systemPreferences,
  dialog,
  screen,

  app,
  globalShortcut,
  ipcMain,
  type Display,
} from 'electron';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {settings} from '../common/settings';
import {validateCropperBounds} from '../common/cropper-bounds';
import {
  hasMicrophoneAccess,
  ensureMicrophonePermissions,
  openSystemPreferences,
  ensureScreenCapturePermissions,
} from '../common/system-permissions';
import {loadRoute} from '../utils/routes';
import type {MacWindow} from '../utils/windows';
import {windowManager} from './manager';

const croppers = new Map<number, BrowserWindow>();
const readyCroppers = new Set<number>();
const cropperDisplayState = new Map<number, {
  activeDisplayId?: number | undefined;
  display: Display;
  sessionId: number;
}>();
const cropperReadyResolvers = new Map<number, () => void>();
let notificationId: number | undefined;
let isOpen = false;
let openingPromise: Promise<void> | undefined;
let closeShortcutsRegistered = false;
let openSessionId = 0;

const closeShortcutAccelerators = ['Escape'];

const unregisterCloseShortcuts = () => {
  if (!closeShortcutsRegistered) {
    return;
  }

  for (const accelerator of closeShortcutAccelerators) {
    if (globalShortcut.isRegistered(accelerator)) {
      globalShortcut.unregister(accelerator);
    }
  }

  closeShortcutsRegistered = false;
};

const registerCloseShortcuts = () => {
  if (closeShortcutsRegistered) {
    return;
  }

  for (const accelerator of closeShortcutAccelerators) {
    try {
      globalShortcut.register(accelerator, closeAllCroppers);
    } catch (error) {
      console.error('Error registering cropper close shortcut', accelerator, error);
    }
  }

  closeShortcutsRegistered = true;
};

const createCropper = (display: Display, activeDisplayId?: number, sessionId = openSessionId): BrowserWindow => {
  const {id, bounds} = display;
  const {x, y, width, height} = bounds;

  const cropper = new BrowserWindow({
    x,
    y,
    width,
    height,
    hasShadow: false,
    enableLargerThanScreen: true,
    resizable: false,
    movable: false,
    frame: false,
    transparent: true,
    type: 'panel',
    skipTaskbar: true,
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, '..', 'preload.js'),
    },
  });
  cropper.setIgnoreMouseEvents(true);

  loadRoute(cropper, 'cropper').catch((error: unknown) => {
    console.error('[cropper] failed to load renderer route', error);
    closeAllCroppers();
  });

  cropper.setAlwaysOnTop(true, 'screen-saver', 1);

  cropper.webContents.on('did-finish-load', () => {
    cropperDisplayState.set(cropper.id, {activeDisplayId, display, sessionId});
  });

  cropper.webContents.on('before-input-event', (event, input) => {
    if (!(input.type === 'keyDown' && input.key === 'Escape')) {
      return;
    }

    event.preventDefault();
    closeAllCroppers();
  });

  cropper.webContents.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL) => {
    console.error('[cropper] renderer failed to load', {errorCode, errorDescription, url: validatedURL});
    closeAllCroppers();
  });

  cropper.webContents.on('render-process-gone', (_event, details) => {
    console.error('[cropper] render process gone', details);
    closeAllCroppers();
  });

  cropper.webContents.on('unresponsive', () => {
    console.error('[cropper] webContents became unresponsive');
    closeAllCroppers();
  });

  cropper.on('unresponsive', () => {
    console.error('[cropper] window became unresponsive');
    closeAllCroppers();
  });

  // Closing only hides the window, so it opens fast the next time. Quitting destroys the
  // windows instead, which skips this event.
  cropper.on('close', event => {
    event.preventDefault();
    closeAllCroppers();
  });

  cropper.on('closed', () => {
    croppers.delete(id);

    readyCroppers.delete(cropper.id);
    cropperDisplayState.delete(cropper.id);
    cropperReadyResolvers.delete(cropper.id);
  });

  cropperDisplayState.set(cropper.id, {activeDisplayId, display, sessionId});
  croppers.set(id, cropper);
  return cropper;
};

const closeAllCroppers = () => {
  console.log('[cropper] cleanup windows', {sessionId: openSessionId});
  screen.removeAllListeners('display-removed');
  screen.removeAllListeners('display-added');
  unregisterCloseShortcuts();

  for (const cropper of croppers.values()) {
    if (cropper.isDestroyed()) {
      continue;
    }

    cropper.setIgnoreMouseEvents(true);
    cropper.setVisibleOnAllWorkspaces(false);
    cropper.webContents.send('hide');
    cropper.hide();
  }

  isOpen = false;

  if (notificationId === undefined) {
    return;
  }

  systemPreferences.unsubscribeWorkspaceNotification(notificationId);
  notificationId = undefined;
};

const destroyAllCroppers = () => {
  console.log('[cropper] cleanup destroy windows', {sessionId: openSessionId});
  screen.removeAllListeners('display-removed');
  screen.removeAllListeners('display-added');
  unregisterCloseShortcuts();

  for (const [id, cropper] of croppers) {
    cropper.destroy();
    croppers.delete(id);
    readyCroppers.delete(cropper.id);
    cropperDisplayState.delete(cropper.id);
    cropperReadyResolvers.delete(cropper.id);
  }

  isOpen = false;
};

const sendDisplayInfo = (cropper: BrowserWindow, display: Display, activeDisplayId?: number, sessionId = openSessionId) => {
  const {id, bounds} = display;
  const {x, y, width, height} = bounds;
  const isActive = activeDisplayId === id;

  const displayInfo: any = {
    isActive,
    sessionId,
    id,
    x,
    y,
    width,
    height,
  };

  if (isActive) {
    const savedCropper = validateCropperBounds(settings.get('cropper'), {id, width, height});
    if (savedCropper) {
      displayInfo.cropper = savedCropper;
    }
  }

  cropper.webContents.send('display', displayInfo);
};

const waitForCropperReady = async (cropper: BrowserWindow): Promise<void> => {
  if (readyCroppers.has(cropper.id)) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error(`Cropper window ${cropper.id} did not finish loading within 10 seconds`));
    }, 10_000);

    const cleanup = () => {
      clearTimeout(timeout);
      cropper.webContents.removeListener('did-fail-load', handleFailure);
      cropper.webContents.removeListener('render-process-gone', handleGone);
      cropperReadyResolvers.delete(cropper.id);
    };

    const handleReady = () => {
      cleanup();
      resolve();
    };

    const handleFailure = (_event: Electron.Event, errorCode: number, errorDescription: string) => {
      cleanup();
      reject(new Error(`Cropper window ${cropper.id} failed to load (${errorCode}): ${errorDescription}`));
    };

    const handleGone = (_event: Electron.Event, details: Electron.RenderProcessGoneDetails) => {
      cleanup();
      reject(new Error(`Cropper window ${cropper.id} renderer exited: ${details.reason}`));
    };

    cropper.webContents.once('did-fail-load', handleFailure);
    cropper.webContents.once('render-process-gone', handleGone);
    cropperReadyResolvers.set(cropper.id, handleReady);
  });
};

const ensureCroppers = async (activeDisplayId: number, sessionId: number): Promise<void> => {
  const displays = screen.getAllDisplays();
  const currentDisplayIds = new Set(displays.map(d => d.id));

  for (const [displayId, cropper] of croppers) {
    if (currentDisplayIds.has(displayId)) {
      continue;
    }

    cropper.removeAllListeners('close');
    cropper.removeAllListeners('closed');
    cropper.destroy();
    croppers.delete(displayId);
    readyCroppers.delete(cropper.id);
  }

  const newCropperPromises: Array<Promise<void>> = [];

  for (const display of displays) {
    const existing = croppers.get(display.id);

    if (existing && !existing.isDestroyed()) {
      cropperDisplayState.set(existing.id, {activeDisplayId, display, sessionId});
      if (readyCroppers.has(existing.id)) {
        sendDisplayInfo(existing, display, activeDisplayId, sessionId);
      } else {
        newCropperPromises.push(waitForCropperReady(existing));
      }
    } else {
      const cropper = createCropper(display, activeDisplayId, sessionId);
      newCropperPromises.push(waitForCropperReady(cropper));
    }
  }

  if (newCropperPromises.length > 0) {
    await Promise.all(newCropperPromises);
  }
};

const openCropperWindow = async () => {
  if (openingPromise) {
    return openingPromise;
  }

  openingPromise = (async () => {
    try {
      if (isOpen) {
        closeAllCroppers();
        return;
      }

      if (windowManager.editor?.areAnyBlocking()) {
        return;
      }

      const hasScreenPermission = await ensureScreenCapturePermissions();
      if (!hasScreenPermission) {
        return;
      }

      const recordAudio = settings.get('recordAudio');

      if (recordAudio && !hasMicrophoneAccess()) {
        const granted = await ensureMicrophonePermissions(async () => {
          const {response} = await dialog.showMessageBox({
            type: 'warning',
            buttons: ['Open System Settings', 'Continue Without Audio', 'Cancel'],
            defaultId: 1,
            message: 'Ture cannot access the microphone.',
            detail: 'Audio recording is enabled but Ture does not have access to the microphone. Continue without audio, or grant Ture access to the microphone in System Settings.',
            cancelId: 2,
          });

          if (response === 0) {
            openSystemPreferences('Privacy_Microphone');
            return false;
          }

          if (response === 1) {
            settings.set('recordAudio', false);
            return true;
          }

          return false;
        });

        if (!granted) {
          return;
        }
      }

      isOpen = true;
      openSessionId += 1;
      const sessionId = openSessionId;

      // Each cropper takes the mouse once its controls report ready for this session
      // (handleControlsReady). Reset before waiting for the croppers, not after: a cropper
      // that got ready during the wait lost the mouse again, and no area could be drawn on it.
      for (const cropper of croppers.values()) {
        if (!cropper.isDestroyed()) {
          cropper.setIgnoreMouseEvents(true);
        }
      }

      const activeDisplayId = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id;

      await ensureCroppers(activeDisplayId, sessionId);

      for (const cropper of croppers.values()) {
        cropper.setVisibleOnAllWorkspaces(false);
        cropper.showInactive();
      }

      croppers.get(activeDisplayId)?.focus();
      registerCloseShortcuts();
      console.log('[cropper] opened windows', {sessionId, activeDisplayId, count: croppers.size});

      notificationId = (systemPreferences as any).subscribeWorkspaceNotification('NSWorkspaceActiveSpaceDidChangeNotification', () => {
        closeAllCroppers();
      });

      screen.on('display-removed', (_, oldDisplay) => {
        const {id} = oldDisplay;
        const cropper = croppers.get(id);

        if (!cropper) {
          return;
        }

        const wasFocused = cropper.isFocused();

        cropper.removeAllListeners('close');
        cropper.removeAllListeners('closed');
        cropper.destroy();
        croppers.delete(id);
        readyCroppers.delete(cropper.id);

        if (!wasFocused) {
          return;
        }

        const newActiveId = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id;
        croppers.get(newActiveId)?.focus();
      });

      screen.on('display-added', (_, newDisplay) => {
        const cropper = createCropper(newDisplay, undefined, openSessionId);
        cropper.webContents.once('did-finish-load', () => {
          cropper.showInactive();
        });
      });
    } catch (error) {
      console.error('[cropper] failed to open recording overlay', error);
      closeAllCroppers();
      throw error;
    } finally {
      openingPromise = undefined;
    }
  })();

  return openingPromise;
};

const preventDefault = (event: any) => event.preventDefault();

const selectApp = async (window: MacWindow, activateWindow: (window: MacWindow) => Promise<void>) => {
  for (const cropper of croppers.values()) {
    if (!cropper.isDestroyed()) {
      cropper.prependListener('blur', preventDefault);
    }
  }

  await activateWindow(window);

  const {x, y, width, height, ownerName} = window;

  const display = screen.getDisplayMatching({
    x, y, width, height,
  });
  const {id, bounds: {x: screenX, y: screenY}} = display;

  await delay(300);

  for (const cropper of croppers.values()) {
    if (cropper.isDestroyed()) {
      continue;
    }

    cropper.removeListener('blur', preventDefault);
    cropper.webContents.send('blur');
  }

  croppers.get(id)?.focus();

  croppers.get(id)?.webContents.send('select-app', {
    ownerName,
    x: x - screenX,
    y: y - screenY,
    width,
    height,
  });
};

const disableCroppers = () => {
  unregisterCloseShortcuts();

  if (notificationId !== undefined) {
    systemPreferences.unsubscribeWorkspaceNotification(notificationId);
    notificationId = undefined;
  }

  for (const cropper of croppers.values()) {
    if (cropper.isDestroyed()) {
      continue;
    }

    cropper.removeAllListeners('blur');
    cropper.setIgnoreMouseEvents(true);
    cropper.setVisibleOnAllWorkspaces(true);
  }
};

const setRecordingCroppers = () => {
  for (const cropper of croppers.values()) {
    if (!cropper.isDestroyed()) {
      cropper.webContents.send('start-recording');
    }
  }
};

const startRecordingFromCroppers = () => {
  console.log('[cropper] start recording requested from shortcut', {sessionId: openSessionId});
  for (const cropper of croppers.values()) {
    if (!cropper.isDestroyed()) {
      cropper.webContents.send('start-countdown');
    }
  }
};

const sendCountdownToCroppers = (value: number) => {
  for (const cropper of croppers.values()) {
    if (!cropper.isDestroyed()) {
      cropper.webContents.send('countdown', value);
    }
  }
};

const isCropperOpen = () => isOpen;

const handleControlsReady = (event: Electron.IpcMainEvent, payload?: {sessionId?: number}) => {
  const cropper = BrowserWindow.fromWebContents(event.sender);
  if (!isOpen || !cropper || !croppers.values().toArray().includes(cropper) || (payload?.sessionId !== undefined && payload.sessionId !== openSessionId)) {
    return;
  }

  console.log('[cropper] controls ready', {sessionId: openSessionId, rendererSessionId: payload?.sessionId, windowId: cropper.id});
  cropper.setIgnoreMouseEvents(false);
};

const handleRendererReady = (event: Electron.IpcMainEvent, payload?: {sessionId?: number}) => {
  const cropper = BrowserWindow.fromWebContents(event.sender);
  if (!isOpen || !cropper || !croppers.values().toArray().includes(cropper)) {
    return;
  }

  const displayState = cropperDisplayState.get(cropper.id);
  if (!displayState || (typeof payload?.sessionId === 'number' && payload.sessionId !== displayState.sessionId)) {
    return;
  }

  readyCroppers.add(cropper.id);
  sendDisplayInfo(cropper, displayState.display, displayState.activeDisplayId, displayState.sessionId);
  cropperReadyResolvers.get(cropper.id)?.();
  console.log('[cropper] renderer listening', {sessionId: displayState.sessionId, windowId: cropper.id});
};

ipcMain.on('cropper-controls-ready', handleControlsReady);
ipcMain.on('cropper-renderer-ready', handleRendererReady);

// The user can still cancel the quit after this, so the listeners above stay. The next open
// creates new windows.
app.on('before-quit', destroyAllCroppers);

windowManager.setCropper({
  open: openCropperWindow,
  close: closeAllCroppers,
  selectApp,
  setRecording: setRecordingCroppers,
  startRecording: startRecordingFromCroppers,
  isOpen: isCropperOpen,
  disable: disableCroppers,
  sendCountdown: sendCountdownToCroppers,
});
