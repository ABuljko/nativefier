import {
  dialog,
  BrowserWindow,
  DidCreateWindowDetails,
  Event,
  InputEvent,
  WebContents,
  HandlerDetails,
} from 'electron';

import { linkIsInternal, nativeTabsSupported, openExternal } from './helpers';
import * as log from './loggingHelper';
import {
  getDefaultWindowOptions,
  injectCSS,
  sendParamsOnDidFinishLoad,
  setProxyRules,
  showNavigationBlockedMessage,
} from './windowHelpers';
import { WindowOptions } from '../../../shared/src/options/model';

type NewWindowHandlerResult = ReturnType<
  Parameters<WebContents['setWindowOpenHandler']>[0]
>;

function isAboutBlank(url: string): boolean {
  return url.split('#')[0] === 'about:blank';
}

export function onNewWindow(
  options: WindowOptions,
  details: HandlerDetails,
  parent?: BrowserWindow,
): NewWindowHandlerResult {
  log.debug('onNewWindow', {
    details,
  });
  return onNewWindowHelper(
    options,
    details,
    nativeTabsSupported() ? undefined : parent,
  );
}

export function onNewWindowHelper(
  options: WindowOptions,
  details: HandlerDetails,
  parent?: BrowserWindow,
): NewWindowHandlerResult {
  log.debug('onNewWindowHelper', {
    options,
    details,
  });
  try {
    if (
      !linkIsInternal(
        options.targetUrl,
        details.url,
        options.internalUrls,
        options.strictInternalUrls,
      )
    ) {
      if (options.blockExternalUrls) {
        showNavigationBlockedMessage(
          `Navigation to external URL blocked by options: ${details.url}`,
        ).catch((err: unknown) => {
          log.error('showNavigationBlockedMessage', err);
        });
        return { action: 'deny' };
      } else {
        openExternal(details.url).catch((err: unknown) => {
          log.error('openExternal', err);
        });
        return { action: 'deny' };
      }
    }
    // What Chromium opens in place of a URL it refused to open
    if (details.url === 'about:blank#blocked') {
      return { action: 'deny' };
    }
    const windowOptions = getDefaultWindowOptions(options);
    // Leave the popup's size and position to window.open()'s features
    delete windowOptions.x;
    delete windowOptions.y;
    delete windowOptions.width;
    delete windowOptions.height;
    // Denying and opening a window of our own would leave the page with a null
    // window.open() result, which breaks sign-in popups and redirect links
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        ...windowOptions,
        parent: isAboutBlank(details.url) ? parent : undefined,
      },
    };
  } catch {
    return { action: 'deny' };
  }
}

export function onDidCreateWindow(
  options: WindowOptions,
  setupWindow: (options: WindowOptions, window: BrowserWindow) => void,
  opener: BrowserWindow,
  window: BrowserWindow,
  details: DidCreateWindowDetails,
): void {
  log.debug('onDidCreateWindow', { details });
  setupWindow(options, window);
  if (nativeTabsSupported() && !isAboutBlank(details.url)) {
    opener.addTabbedWindow(window);
    if (details.disposition !== 'foreground-tab') {
      opener.focus();
    }
  }
}

/**
 * Resolves to true when the navigation was kept out of the app: opened in the
 * default browser, or blocked by --block-external-urls.
 */
export async function onWillNavigate(
  options: WindowOptions,
  event: Event,
  urlToGo: string,
): Promise<boolean> {
  log.debug('onWillNavigate', urlToGo);
  if (
    !linkIsInternal(
      options.targetUrl,
      urlToGo,
      options.internalUrls,
      options.strictInternalUrls,
    )
  ) {
    event.preventDefault();
    if (options.blockExternalUrls) {
      await showNavigationBlockedMessage(
        `Navigation to external URL blocked by options: ${urlToGo}`,
      );
    } else {
      await openExternal(urlToGo);
    }
    return true;
  }
  return false;
}

export function onWillPreventUnload(
  event: Event & { sender?: WebContents },
): void {
  log.debug('onWillPreventUnload', event);

  const webContents = event.sender;
  if (!webContents) {
    return;
  }

  const browserWindow =
    BrowserWindow.fromWebContents(webContents) ??
    BrowserWindow.getFocusedWindow();
  if (browserWindow) {
    const choice = dialog.showMessageBoxSync(browserWindow, {
      type: 'question',
      buttons: ['Proceed', 'Stay'],
      message:
        'You may have unsaved changes, are you sure you want to proceed?',
      title: 'Changes you made may not be saved.',
      defaultId: 0,
      cancelId: 1,
    });
    if (choice === 0) {
      event.preventDefault();
    }
  }
}

export function setupNativefierWindow(
  options: WindowOptions,
  window: BrowserWindow,
): void {
  if (options.proxyRules) {
    setProxyRules(window, options.proxyRules);
  }

  injectCSS(window);

  // A click or key press means someone is using the window, even on about:blank
  let userActed = false;
  const onInput = (_event: Event, input: InputEvent): void => {
    if (
      ['mouseDown', 'rawKeyDown', 'keyDown', 'touchStart'].includes(input.type)
    ) {
      userActed = true;
      window.webContents.off('input-event', onInput);
    }
  };
  window.webContents.on('input-event', onInput);

  window.webContents.on('will-navigate', (event) => {
    onWillNavigate(options, event, event.url)
      .then((keptOut) => {
        if (!keptOut || userActed || window.isDestroyed()) {
          return;
        }
        // A popup the page opened only to send the user to that external page
        const currentUrl = window.webContents.getURL();
        if (!currentUrl || isAboutBlank(currentUrl)) {
          window.close();
        }
      })
      .catch((err) => {
        log.error('window.webContents.on.will-navigate ERROR', err);
      });
  });
  window.webContents.on('will-prevent-unload', onWillPreventUnload);

  sendParamsOnDidFinishLoad(options, window);
}
