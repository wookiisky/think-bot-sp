import { EXTENSION_PAGES } from '../../src/shared/extension-pages';
import { CONFIG_STORAGE_KEY } from '../../src/shared/storage-keys';
import { expect, test } from './helpers/extension-fixture';

test('side panel 先恢复 bootstrap，再在放行后进入提取', async ({ context, extensionId }) => {
  const page = await context.newPage();
  await page.route('https://example.com/', (route) => route.fulfill({
    contentType: 'text/html',
    body: '<html><head><title>Example Domain</title></head><body><article><h1>Example Domain</h1><p>This domain is for use in documentation examples without needing permission.</p><p><a href="https://iana.org/domains/example">Learn more</a></p></article></body></html>',
  }));
  await page.goto('https://example.com/');
  await page.bringToFront();

  const serviceWorker = context.serviceWorkers()[0];
  if (!serviceWorker) {
    throw new Error('未找到扩展 service worker。');
  }

  const tab = await serviceWorker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({
      url: 'https://example.com/',
    });
    if (!tab?.id || !tab.url) {
      throw new Error('未找到提取测试页面对应的 browserTab');
    }
    return {
      id: tab.id,
      url: tab.url,
    };
  });

  await serviceWorker.evaluate(async ({ storageKey }) => {
    await chrome.storage.local.set({
      [storageKey]: {
        version: '2.0.0',
        updatedAt: Date.now(),
        basic: {
          theme: 'system',
          language: 'zh-CN',
          defaultModelId: null,
          systemPrompt: '',
          filterCot: false,
          extractionMethod: 'readability',
          includePageContentByDefault: false,
        },
        models: [],
        quickInputs: [],
        sync: {
          enabled: false,
          provider: 'none',
          gistToken: '',
          gistId: '',
          webdavUrl: '',
          webdavUsername: '',
          webdavPassword: '',
          lastSyncAt: null,
        },
        blacklist: [
          { id: 'example', type: 'domain', pattern: 'example.com', enabled: true, deletedAt: null },
        ],
      },
    });
  }, {
    storageKey: CONFIG_STORAGE_KEY,
  });

  const sidepanel = await context.newPage();
  await sidepanel.goto(
    `chrome-extension://${extensionId}/${EXTENSION_PAGES.sidePanel}?tabId=${tab.id}&pageUrl=${encodeURIComponent(page.url())}`,
  );

  await expect(sidepanel.getByText('当前页面命中黑名单')).toBeVisible();
  await expect(sidepanel.getByTestId('sidebar-extraction-panel')).toContainText('等待放行');

  await sidepanel.getByRole('button', { name: '继续提取' }).click();

  await expect(sidepanel.getByTestId('sidebar-extraction-panel')).toContainText('This domain is for use in documentation examples');
  await expect(sidepanel.getByTestId('sidebar-extraction-panel')).toContainText('[Learn more](https://iana.org/domains/example)');
  await expect(sidepanel.getByRole('button', { name: 'Readability' })).toHaveAttribute('aria-pressed', 'true');

  // 同一 URL 换到另一个浏览器标签，已有正文和页面偏好应保留，但仍须重新确认。
  const second = await context.newPage();
  await second.route(page.url(), (route) => route.fulfill({
    contentType: 'text/html',
    body: '<html><body><article><h1>Second page</h1><p>This is the refreshed article from the second browser tab.</p></article></body></html>',
  }));
  await second.goto(page.url());
  const secondId = await serviceWorker.evaluate(async ({ id, url }) => {
    const tabs = await chrome.tabs.query({ url });
    return tabs.find((item) => item.id !== id)?.id;
  }, tab);
  if (!secondId) throw new Error('未找到第二个测试标签');
  await sidepanel.goto(
    `chrome-extension://${extensionId}/${EXTENSION_PAGES.sidePanel}?tabId=${secondId}&pageUrl=${encodeURIComponent(page.url())}`,
  );
  await expect(sidepanel.getByText('当前页面命中黑名单')).toBeVisible();
  await expect(sidepanel.getByRole('button', { name: '包含页面内容' })).toHaveAttribute('aria-pressed', 'false');
  await sidepanel.getByRole('button', { name: '继续提取' }).click();
  await expect(sidepanel.getByTestId('sidebar-extraction-panel')).toContainText('refreshed article from the second browser tab');
});
