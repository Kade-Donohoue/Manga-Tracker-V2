import { settings } from './settings';
import { Browser, BrowserContext, chromium } from 'patchright';

import { createLogger } from './logger';
import { onShutdown } from './lifecycle';

const log = createLogger('server');

let browserContext: BrowserContext | null = null;
let browser: Browser | null = null;

onShutdown('browser', async () => {
  await browserContext?.close();
  await browser?.close();
});

export async function getBrowser() {
  if (!browserContext) {
    browser = await chromium.launch({
      headless: settings.browser.headless,
      channel: 'chrome',
    });
    log.debug('Browser started');

    browserContext = await browser.newContext();

    await browserContext.newPage();
  }

  // browser.on('targetcreated', async (target) => {
  //   if (target.type() !== 'page') return;

  //   const page = await target.page();
  //   if (!page) return;

  //   await page.evaluateOnNewDocument(() => {
  //     window.open = () => null;
  //   });
  // });

  return browserContext;
}
