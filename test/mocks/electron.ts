import {EventEmitter} from 'node:events';
import process from 'node:process';
import path from 'node:path';
import sinon from 'sinon';
import tempy from 'tempy';

const temporaryDir = tempy.directory();

process.env['TZ'] = 'America/New_York';
(process.versions as any).chrome = '';

export const app = {
  getPath: (name: string) => path.resolve(temporaryDir, name),
  setPath: sinon.fake(),
  isPackaged: false,
  whenReady: sinon.fake.resolves(undefined),
  getVersion: () => '0.0.0',
  focus: sinon.fake(),
  quit: sinon.fake(),
  on: sinon.fake(),
};

let nextWindowId = 1;
const windows: BrowserWindow[] = [];

// Like Electron, emits 'show' and 'hide' with the window as `this` for listeners.
export class BrowserWindow extends EventEmitter {
  readonly id = nextWindowId++;
  readonly webContents = Object.assign(new EventEmitter(), {send: sinon.fake()});
  setIgnoreMouseEvents = sinon.fake();
  setAlwaysOnTop = sinon.fake();
  setVisibleOnAllWorkspaces = sinon.fake();
  loadFile = sinon.fake.resolves(undefined);
  // eslint-disable-next-line @typescript-eslint/naming-convention
  loadURL = sinon.fake.resolves(undefined);
  focus = sinon.fake();
  private visible = false;
  private destroyed = false;

  constructor(readonly options: Record<string, unknown> = {}) {
    super();
    windows.push(this);
  }

  static getAllWindows() {
    return windows.filter(window => !window.isDestroyed());
  }

  static fromWebContents(webContents: unknown) {
    return windows.find(window => window.webContents === webContents) ?? null;
  }

  isDestroyed() {
    return this.destroyed;
  }

  destroy() {
    this.destroyed = true;
    this.emit('closed');
  }

  isVisible() {
    return this.visible;
  }

  show() {
    this.visible = true;
    this.emit('show');
  }

  showInactive() {
    this.show();
  }

  hide() {
    this.visible = false;
    this.emit('hide');
  }
}

// eslint-disable-next-line @typescript-eslint/naming-convention
export const Menu = {
  buildFromTemplate: sinon.fake((template: unknown[]) => ({template})),
  setApplicationMenu: sinon.fake(),
  getApplicationMenu: sinon.fake.returns(null),
};

// The electron-store package registers an IPC handler for renderer stores.
export const ipcMain = {
  on: sinon.fake(),
  removeListener: sinon.fake(),
};

export const shell = {
  showItemInFolder: sinon.fake(),
  openExternal: sinon.fake.resolves(undefined),
};

export const clipboard = {
  writeText: sinon.fake.resolves(undefined),
  write: sinon.fake.resolves(undefined),
  read: sinon.fake.resolves([]),
};

export class ClipboardItem {
  constructor(readonly items: Record<string, unknown>) {}
}

export const systemPreferences = {
  getMediaAccessStatus: sinon.fake.returns('granted'),
  askForMediaAccess: sinon.fake.resolves(true),
  subscribeWorkspaceNotification: sinon.fake((): number => systemPreferences.subscribeWorkspaceNotification.callCount),
  unsubscribeWorkspaceNotification: sinon.fake(),
};

const display = {
  id: 1,
  bounds: {
    x: 0, y: 0, width: 800, height: 600,
  },
};

export const screen = Object.assign(new EventEmitter(), {
  getAllDisplays: () => [display],
  getDisplayNearestPoint: () => display,
  getCursorScreenPoint: () => ({x: 0, y: 0}),
});

export const globalShortcut = {
  register: sinon.fake.returns(true),
  unregister: sinon.fake(),
  isRegistered: () => true,
};

export const dialog = {
  showMessageBox: sinon.fake.resolves({response: 1}),
};

export const desktopCapturer = {
  getSources: sinon.fake.resolves([]),
};

export const remote = {};
