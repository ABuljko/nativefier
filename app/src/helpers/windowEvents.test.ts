jest.mock('./helpers');
jest.mock('./windowEvents');
jest.mock('./windowHelpers');

import {
  dialog,
  BrowserWindow,
  DidCreateWindowDetails,
  HandlerDetails,
  WebContents,
} from 'electron';
import { WindowOptions } from '../../../shared/src/options/model';
import { linkIsInternal, openExternal, nativeTabsSupported } from './helpers';

const {
  onDidCreateWindow,
  onNewWindowHelper,
  onWillNavigate,
  onWillPreventUnload,
  setupNativefierWindow,
}: {
  onDidCreateWindow: (
    options: WindowOptions,
    setupWindow: (options: WindowOptions, window: BrowserWindow) => void,
    opener: BrowserWindow,
    window: BrowserWindow,
    details: Partial<DidCreateWindowDetails>,
  ) => void;
  onNewWindowHelper: (
    options: WindowOptions,
    details: Partial<HandlerDetails>,
    parent?: BrowserWindow,
  ) => ReturnType<Parameters<WebContents['setWindowOpenHandler']>[0]>;
  onWillNavigate: (
    options: {
      blockExternalUrls: boolean;
      internalUrls?: string | RegExp;
      targetUrl: string;
    },
    event: unknown,
    urlToGo: string,
  ) => Promise<boolean>;
  onWillPreventUnload: (event: unknown) => void;
  setupNativefierWindow: (
    options: WindowOptions,
    window: BrowserWindow,
  ) => void;
} = jest.requireActual('./windowEvents');
import {
  getDefaultWindowOptions,
  showNavigationBlockedMessage,
} from './windowHelpers';

describe('onNewWindowHelper', () => {
  const originalURL = 'https://medium.com/';
  const internalURL = 'https://medium.com/topics/technology';
  const externalURL = 'https://www.wikipedia.org/wiki/Electron';
  const foregroundDisposition = 'foreground-tab';
  const baseOptions = {
    autoHideMenuBar: true,
    blockExternalUrls: false,
    insecure: false,
    name: 'TEST_APP',
    targetUrl: originalURL,
    zoom: 1.0,
  } as WindowOptions;
  const defaultWindowOptions = { autoHideMenuBar: true, title: 'TEST_APP' };
  const parent = new BrowserWindow();
  const mockShowNavigationBlockedMessage: jest.SpyInstance =
    showNavigationBlockedMessage as jest.Mock;
  const mockGetDefaultWindowOptions: jest.SpyInstance =
    getDefaultWindowOptions as jest.Mock;
  const mockLinkIsInternal: jest.SpyInstance = (
    linkIsInternal as jest.Mock
  ).mockImplementation(() => true);
  const mockOpenExternal: jest.SpyInstance = openExternal as jest.Mock;

  beforeEach(() => {
    mockShowNavigationBlockedMessage
      .mockReset()
      .mockReturnValue(Promise.resolve(undefined));
    mockGetDefaultWindowOptions
      .mockReset()
      .mockReturnValue(defaultWindowOptions);
    mockLinkIsInternal.mockReset().mockReturnValue(true);
    mockOpenExternal.mockReset();
  });

  afterAll(() => {
    mockShowNavigationBlockedMessage.mockRestore();
    mockGetDefaultWindowOptions.mockRestore();
    mockLinkIsInternal.mockRestore();
    mockOpenExternal.mockRestore();
  });

  test('internal urls open in a window with the app window options', () => {
    const result = onNewWindowHelper(
      baseOptions,
      { url: internalURL, disposition: foregroundDisposition },
      parent,
    );

    expect(mockGetDefaultWindowOptions).toHaveBeenCalledWith(baseOptions);
    expect(mockShowNavigationBlockedMessage).not.toHaveBeenCalled();
    expect(mockOpenExternal).not.toHaveBeenCalled();
    expect(result).toEqual({
      action: 'allow',
      overrideBrowserWindowOptions: {
        ...defaultWindowOptions,
        parent: undefined,
      },
    });
  });

  test('leaves size and position to the window.open() features', () => {
    mockGetDefaultWindowOptions.mockReturnValue({
      ...defaultWindowOptions,
      x: 10,
      y: 20,
      width: 1000,
      height: 700,
    });

    const result = onNewWindowHelper(baseOptions, { url: internalURL });

    expect(result).toEqual({
      action: 'allow',
      overrideBrowserWindowOptions: {
        ...defaultWindowOptions,
        parent: undefined,
      },
    });
  });

  test('external urls should be opened externally', () => {
    mockLinkIsInternal.mockReturnValue(false);

    const result = onNewWindowHelper(baseOptions, {
      url: externalURL,
      disposition: foregroundDisposition,
    });

    expect(mockShowNavigationBlockedMessage).not.toHaveBeenCalled();
    expect(mockOpenExternal).toHaveBeenCalledTimes(1);
    expect(result).toEqual({ action: 'deny' });
  });

  test('external urls should be ignored if blockExternalUrls is true', () => {
    mockLinkIsInternal.mockReturnValue(false);
    const options = {
      ...baseOptions,
      blockExternalUrls: true,
    };
    const result = onNewWindowHelper(options, {
      url: externalURL,
    });

    expect(mockShowNavigationBlockedMessage).toHaveBeenCalledTimes(1);
    expect(mockOpenExternal).not.toHaveBeenCalled();
    expect(result).toEqual({ action: 'deny' });
  });

  test.each(['about:blank', 'about:blank#other'])(
    '%s opens a window owned by the opener, so the page keeps its handle',
    (url) => {
      const result = onNewWindowHelper(baseOptions, { url }, parent);

      expect(mockOpenExternal).not.toHaveBeenCalled();
      expect(result).toEqual({
        action: 'allow',
        overrideBrowserWindowOptions: { ...defaultWindowOptions, parent },
      });
    },
  );

  test('about:blank#blocked opens no window', () => {
    const result = onNewWindowHelper(
      baseOptions,
      { url: 'about:blank#blocked' },
      parent,
    );

    expect(mockOpenExternal).not.toHaveBeenCalled();
    expect(result).toEqual({ action: 'deny' });
  });
});

describe('onDidCreateWindow', () => {
  const options = { name: 'TEST_APP' } as WindowOptions;
  const internalURL = 'https://medium.com/topics/technology';
  const mockNativeTabsSupported: jest.SpyInstance =
    nativeTabsSupported as jest.Mock;
  const setupWindow = jest.fn();
  let opener: BrowserWindow;
  let window: BrowserWindow;
  let mockAddTabbedWindow: jest.SpyInstance;
  let mockFocus: jest.SpyInstance;

  beforeEach(() => {
    mockNativeTabsSupported.mockReset().mockReturnValue(false);
    setupWindow.mockReset();
    opener = new BrowserWindow();
    window = new BrowserWindow();
    mockAddTabbedWindow = jest.spyOn(opener, 'addTabbedWindow');
    mockFocus = jest.spyOn(opener, 'focus');
  });

  afterAll(() => {
    mockNativeTabsSupported.mockRestore();
  });

  test('sets up the new window', () => {
    onDidCreateWindow(options, setupWindow, opener, window, {
      url: internalURL,
      disposition: 'foreground-tab',
    });

    expect(setupWindow).toHaveBeenCalledWith(options, window);
    expect(mockAddTabbedWindow).not.toHaveBeenCalled();
  });

  test('adds a foreground tab when tabs are supported', () => {
    mockNativeTabsSupported.mockReturnValue(true);

    onDidCreateWindow(options, setupWindow, opener, window, {
      url: internalURL,
      disposition: 'foreground-tab',
    });

    expect(setupWindow).toHaveBeenCalledWith(options, window);
    expect(mockAddTabbedWindow).toHaveBeenCalledWith(window);
    expect(mockFocus).not.toHaveBeenCalled();
  });

  test('keeps the opener in front for a background tab', () => {
    mockNativeTabsSupported.mockReturnValue(true);

    onDidCreateWindow(options, setupWindow, opener, window, {
      url: internalURL,
      disposition: 'background-tab',
    });

    expect(mockAddTabbedWindow).toHaveBeenCalledWith(window);
    expect(mockFocus).toHaveBeenCalledTimes(1);
  });

  test('keeps about:blank popups out of tabs', () => {
    mockNativeTabsSupported.mockReturnValue(true);

    onDidCreateWindow(options, setupWindow, opener, window, {
      url: 'about:blank',
      disposition: 'new-window',
    });

    expect(setupWindow).toHaveBeenCalledWith(options, window);
    expect(mockAddTabbedWindow).not.toHaveBeenCalled();
  });
});

describe('onWillNavigate', () => {
  const originalURL = 'https://medium.com/';
  const internalURL = 'https://medium.com/topics/technology';
  const externalURL = 'https://www.wikipedia.org/wiki/Electron';

  const mockShowNavigationBlockedMessage: jest.SpyInstance =
    showNavigationBlockedMessage as jest.Mock;
  const mockLinkIsInternal: jest.SpyInstance = linkIsInternal as jest.Mock;
  const mockOpenExternal: jest.SpyInstance = openExternal as jest.Mock;
  const preventDefault = jest.fn();

  beforeEach(() => {
    mockShowNavigationBlockedMessage
      .mockReset()
      .mockReturnValue(Promise.resolve(undefined));
    mockLinkIsInternal.mockReset().mockReturnValue(false);
    mockOpenExternal.mockReset();
    preventDefault.mockReset();
  });

  afterAll(() => {
    mockShowNavigationBlockedMessage.mockRestore();
    mockLinkIsInternal.mockRestore();
    mockOpenExternal.mockRestore();
  });

  test('internal urls should not be handled', async () => {
    mockLinkIsInternal.mockReturnValue(true);
    const options = {
      blockExternalUrls: false,
      targetUrl: originalURL,
    };
    const event = { preventDefault };
    const keptOut = await onWillNavigate(options, event, internalURL);

    expect(mockShowNavigationBlockedMessage).not.toHaveBeenCalled();
    expect(mockOpenExternal).not.toHaveBeenCalled();
    expect(preventDefault).not.toHaveBeenCalled();
    expect(keptOut).toBe(false);
  });

  test('external urls should be opened externally', async () => {
    const options = {
      blockExternalUrls: false,
      targetUrl: originalURL,
    };
    const event = { preventDefault };
    const keptOut = await onWillNavigate(options, event, externalURL);

    expect(mockShowNavigationBlockedMessage).not.toHaveBeenCalled();
    expect(mockOpenExternal).toHaveBeenCalledTimes(1);
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(keptOut).toBe(true);
  });

  test('external urls should be blocked if blockExternalUrls is true', async () => {
    const options = {
      blockExternalUrls: true,
      targetUrl: originalURL,
    };
    const event = { preventDefault };
    const keptOut = await onWillNavigate(options, event, externalURL);

    expect(mockShowNavigationBlockedMessage).toHaveBeenCalledTimes(1);
    expect(mockOpenExternal).not.toHaveBeenCalled();
    expect(preventDefault).toHaveBeenCalledTimes(1);
    expect(keptOut).toBe(true);
  });
});

describe('setupNativefierWindow navigation', () => {
  const options = {
    blockExternalUrls: false,
    targetUrl: 'https://medium.com/',
  } as WindowOptions;
  const externalURL = 'https://www.wikipedia.org/wiki/Electron';
  const mockLinkIsInternal: jest.SpyInstance = linkIsInternal as jest.Mock;
  const mockOpenExternal: jest.SpyInstance = openExternal as jest.Mock;
  let window: BrowserWindow;
  let mockGetURL: jest.SpyInstance;
  let mockClose: jest.SpyInstance;

  const navigate = async (url: string): Promise<void> => {
    window.webContents.emit('will-navigate', {
      url,
      preventDefault: jest.fn(),
    });
    await new Promise((resolve) => setImmediate(resolve));
  };

  beforeEach(() => {
    mockLinkIsInternal.mockReset().mockReturnValue(false);
    mockOpenExternal.mockReset().mockResolvedValue(undefined);
    window = new BrowserWindow();
    mockGetURL = jest.spyOn(window.webContents, 'getURL');
    mockClose = jest.spyOn(window, 'close');
    setupNativefierWindow(options, window);
  });

  afterAll(() => {
    mockLinkIsInternal.mockRestore();
    mockOpenExternal.mockRestore();
  });

  test.each(['about:blank', ''])(
    'closes a popup still on "%s" once its external page opens externally',
    async (currentUrl) => {
      mockGetURL.mockReturnValue(currentUrl);

      await navigate(externalURL);

      expect(mockOpenExternal).toHaveBeenCalledWith(externalURL);
      expect(mockClose).toHaveBeenCalledTimes(1);
    },
  );

  test('keeps a window that already shows a page', async () => {
    mockGetURL.mockReturnValue('https://medium.com/topics/technology');

    await navigate(externalURL);

    expect(mockOpenExternal).toHaveBeenCalledWith(externalURL);
    expect(mockClose).not.toHaveBeenCalled();
  });

  test('keeps a blank popup that navigates to an internal page', async () => {
    mockLinkIsInternal.mockReturnValue(true);
    mockGetURL.mockReturnValue('about:blank');

    await navigate('https://medium.com/login');

    expect(mockOpenExternal).not.toHaveBeenCalled();
    expect(mockClose).not.toHaveBeenCalled();
  });

  test.each(['mouseDown', 'rawKeyDown'])(
    'keeps a blank popup the user worked in (%s), such as a written pop-out',
    async (type) => {
      mockGetURL.mockReturnValue('about:blank');
      window.webContents.emit('input-event', {}, { type });

      await navigate(externalURL);

      expect(mockOpenExternal).toHaveBeenCalledWith(externalURL);
      expect(mockClose).not.toHaveBeenCalled();
    },
  );

  test('still closes a redirect popup the pointer merely moved over', async () => {
    mockGetURL.mockReturnValue('about:blank');
    window.webContents.emit('input-event', {}, { type: 'mouseMove' });

    await navigate(externalURL);

    expect(mockClose).toHaveBeenCalledTimes(1);
  });
});

describe('onWillPreventUnload', () => {
  const mockFromWebContents: jest.SpyInstance = jest
    .spyOn(BrowserWindow, 'fromWebContents')
    .mockImplementation(() => new BrowserWindow());
  const mockShowDialog: jest.SpyInstance = jest.spyOn(
    dialog,
    'showMessageBoxSync',
  );
  const preventDefault: jest.SpyInstance = jest.fn();

  beforeEach(() => {
    mockFromWebContents.mockReset();
    mockShowDialog.mockReset().mockReturnValue(undefined);
    preventDefault.mockReset();
  });

  afterAll(() => {
    mockFromWebContents.mockRestore();
    mockShowDialog.mockRestore();
  });

  test('with no sender', () => {
    const event = {};
    onWillPreventUnload(event);

    expect(mockFromWebContents).not.toHaveBeenCalled();
    expect(mockShowDialog).not.toHaveBeenCalled();
    expect(preventDefault).not.toHaveBeenCalled();
  });

  test('shows dialog and calls preventDefault on ok', () => {
    mockShowDialog.mockReturnValue(0);

    const event = { preventDefault, sender: {} };
    onWillPreventUnload(event);

    expect(mockFromWebContents).toHaveBeenCalledWith(event.sender);
    expect(mockShowDialog).toHaveBeenCalled();
    expect(preventDefault).toHaveBeenCalledWith();
  });

  test('shows dialog and does not call preventDefault on cancel', () => {
    mockShowDialog.mockReturnValue(1);

    const event = { preventDefault, sender: {} };
    onWillPreventUnload(event);

    expect(mockFromWebContents).toHaveBeenCalledWith(event.sender);
    expect(mockShowDialog).toHaveBeenCalled();
    expect(preventDefault).not.toHaveBeenCalled();
  });
});
