import type electron from 'electron';
import {app, BrowserWindow, Menu} from 'electron';
import {once} from 'node:events';
import path from 'node:path';
import * as ipc from '../utils/ipc';
import {customApplicationMenu, defaultApplicationMenu, type MenuModifier} from '../menus/application';
import {loadRoute} from '../utils/routes';
import {setDockVisible} from '../utils/dock';

type KapWindowOptions<State> = {
  route: string;
  waitForMount?: boolean;
  initialState?: State;
  menu?: MenuModifier;
  dock?: boolean;
} & Electron.BrowserWindowConstructorOptions;

// Compatibility path for legacy windows that have not migrated to KapWindow.
app.on('browser-window-focus', (_, window) => {
  if (!KapWindow.fromId(window.id)) {
    Menu.setApplicationMenu(Menu.buildFromTemplate(defaultApplicationMenu()));
  }
});

// Every page asks for its window state when it mounts (pages/_app.tsx). Windows
// that are not KapWindows have none.
ipc.answerRenderer('kap-window-state', () => undefined);

// Has to be named BrowserWindow because of
// https://github.com/electron/electron/blob/master/lib/browser/api/browser-window.ts#L82
export default class KapWindow<State = any> {
  static defaultOptions: Partial<KapWindowOptions<any>> = {
    waitForMount: true,
    dock: false,
    menu: defaultMenu => defaultMenu,
  };

  private static readonly windows = new Map<number, KapWindow>();

  browserWindow: BrowserWindow;
  state?: State | undefined;
  menu: Menu = Menu.buildFromTemplate(defaultApplicationMenu());
  readonly id: number;

  private readonly readyPromise: Promise<void>;
  private readonly cleanupMethods: Array<() => void> = [];
  private readonly options: KapWindowOptions<State>;

  constructor(private readonly props: KapWindowOptions<State>) {
    const {
      route,
      waitForMount,
      initialState,
      ...rest
    } = props;

    this.browserWindow = new BrowserWindow({
      ...rest,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        preload: path.join(__dirname, '..', 'preload.js'),
        ...rest.webPreferences,
      },
      show: false,
    });

    this.id = this.browserWindow.id;
    KapWindow.windows.set(this.id, this);

    this.cleanupMethods = [];
    this.options = {
      ...KapWindow.defaultOptions,
      ...props,
    };

    this.state = initialState;
    this.generateMenu();
    this.readyPromise = this.setupWindow();
  }

  static getAllWindows() {
    return this.windows.values().toArray();
  }

  static fromId(id: number) {
    return this.windows.get(id);
  }

  private static hideDockIfUnused() {
    const hasVisibleDockWindow = this.windows.values().some(window =>
      window.options.dock
      && !window.browserWindow.isDestroyed()
      && window.browserWindow.isVisible(),
    );

    if (!hasVisibleDockWindow) {
      setDockVisible(false);
    }
  }

  get webContents() {
    return this.browserWindow.webContents;
  }

  cleanup = () => {
    KapWindow.windows.delete(this.id);

    for (const method of this.cleanupMethods) {
      method();
    }
  };

  callRenderer = async <T, R>(channel: string, data?: T) => ipc.callRenderer<T, R>(this.browserWindow, channel, data);

  answerRenderer = <T, R>(channel: string, callback: (data: T, window: electron.BrowserWindow) => R) => {
    this.cleanupMethods.push(ipc.answerRenderer(this.browserWindow, channel, callback));
  };

  setState = (partialState: State) => {
    this.state = {
      ...this.state,
      ...partialState,
    };

    ipc.notifyRenderer(this.browserWindow, 'kap-window-state', this.state);
  };

  whenReady = async () => this.readyPromise;

  private readonly generateMenu = () => {
    this.menu = Menu.buildFromTemplate(
      customApplicationMenu(this.options.menu!),
    );
  };

  private async setupWindow() {
    const {waitForMount} = this.options;

    KapWindow.windows.set(this.id, this);

    this.browserWindow.on('show', () => {
      if (this.options.dock) {
        setDockVisible(true);
      }
    });
    // Not `on('hide', KapWindow.hideDockIfUnused)`: Electron calls listeners with
    // the BrowserWindow as `this`, so the method would not find KapWindow.windows.
    this.browserWindow.on('hide', () => {
      KapWindow.hideDockIfUnused();
    });

    // Not on 'close': the user can cancel that, and the window then still needs its handlers.
    this.browserWindow.on('closed', () => {
      this.cleanup();
      KapWindow.hideDockIfUnused();
    });

    this.browserWindow.on('focus', () => {
      this.generateMenu();
      Menu.setApplicationMenu(this.menu);
    });

    // The page asks for its state when it mounts. Pushing it on did-finish-load
    // is too early: React mounts after the load event, so nobody answers yet.
    this.answerRenderer('kap-window-state', () => this.state);

    loadRoute(this.browserWindow, this.props.route);

    if (waitForMount) {
      return new Promise<void>(resolve => {
        this.answerRenderer('kap-window-mount', () => {
          this.reveal();
          resolve();
        });
      });
    }

    await once(this.webContents, 'did-finish-load');
    this.reveal();
  }

  private readonly reveal = () => {
    if (this.options.dock) {
      setDockVisible(true);
    }

    if (!this.browserWindow.isVisible()) {
      this.browserWindow.show();
    }

    this.browserWindow.focus();
  };

  // Use this around any call that causes:
  // TypeError: Object has been destroyed
  // private readonly executeIfNotDestroyed = (callback: () => void) => {
  //   if (!this.browserWindow.isDestroyed()) {
  //     callback();
  //   }
  // };
}
