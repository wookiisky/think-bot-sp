import { describe, expect, it, vi } from 'vitest';

import { buildPageRecord } from '../../../src/domain/page/page-schema';
import { createChromeLocalAdapter } from '../../../src/repositories/chrome-local-adapter';
import { createPageRepository } from '../../../src/repositories/page-repository';
import { buildPageStorageKey } from '../../../src/shared/storage-keys';
import { createFakeStorageArea } from '../../helpers/fake-storage';

describe('page-repository', () => {
  it('页面恢复后只清理过期数据', async () => {
    const storage = createFakeStorageArea();
    const repo = createPageRepository(createChromeLocalAdapter(storage));
    const freshPage = buildPageRecord({ url: 'https://example.com/fresh', now: 100 });
    const expiredPage = { ...buildPageRecord({ url: 'https://example.com/old', now: 100 }), updatedAt: 98, expiresAt: 99 };

    await repo.savePage(freshPage);
    await repo.savePage(expiredPage);

    await repo.cleanupExpiredPages(100);

    await expect(repo.getPage('https://example.com/fresh')).resolves.not.toBeNull();
    await expect(repo.getPage('https://example.com/old')).resolves.toBeNull();
  });

  it('级联删除只影响页面相关 key', async () => {
    const storage = createFakeStorageArea();
    const pageRepo = createPageRepository(createChromeLocalAdapter(storage));

    await pageRepo.savePage(buildPageRecord({ url: 'https://example.com/a', now: 1 }));
    await storage.set({
      'conversation:https://example.com/a:chat': { sentinel: true },
      'conversation:https://example.com/a:extra:chat': { sentinel: true },
      'loading:https://example.com/a:chat': { sentinel: true },
      'loading:https://example.com/a:extra:chat': { sentinel: true },
      'config:extension': { keep: true },
    });

    await pageRepo.deletePage('https://example.com/a');

    expect(storage.dump()['config:extension']).toEqual({ keep: true });
    expect(storage.dump()['conversation:https://example.com/a:chat']).toBeUndefined();
    expect(storage.dump()['loading:https://example.com/a:chat']).toBeUndefined();
    expect(storage.dump()['page:https://example.com/a']).toBeUndefined();
    expect(storage.dump()['conversation:https://example.com/a:extra:chat']).toEqual({ sentinel: true });
    expect(storage.dump()['loading:https://example.com/a:extra:chat']).toEqual({ sentinel: true });
  });

  it('解构后仍可清理过期页面', async () => {
    const storage = createFakeStorageArea();
    const repo = createPageRepository(createChromeLocalAdapter(storage));
    const expiredPage = { ...buildPageRecord({ url: 'https://example.com/old', now: 100 }), updatedAt: 98, expiresAt: 99 };

    await repo.savePage(expiredPage);

    const { cleanupExpiredPages } = repo;
    await expect(cleanupExpiredPages(100)).resolves.toEqual(['https://example.com/old']);
    await expect(repo.getPage('https://example.com/old')).resolves.toBeNull();
  });

  it('提取结果写回时保留旧页面状态并更新时间', async () => {
    const storage = createFakeStorageArea();
    const repo = createPageRepository(createChromeLocalAdapter(storage));
    const existingPage = buildPageRecord({
      url: 'https://example.com/article',
      now: 100,
      promptTabStates: [
        {
          promptTabId: 'chat',
          initializedAt: 100,
          lastAutoTriggerAt: null,
          autoTriggerStatus: 'idle',
          lastClearedAt: null,
        },
      ],
    });

    await repo.savePage({
      ...existingPage,
      title: '旧标题',
      faviconUrl: 'https://example.com/favicon.ico',
      content: '旧内容',
      includePageContent: false,
    });

    const saved = await repo.saveExtractionResult({
      normalizedUrl: 'https://example.com/article',
      url: 'https://example.com/article',
      title: '新标题',
      faviconUrl: 'https://example.com/new.ico',
      content: '新内容',
      extractionMethod: 'jina',
    });

    expect(saved.title).toBe('新标题');
    expect(saved.faviconUrl).toBe('https://example.com/new.ico');
    expect(saved.content).toBe('新内容');
    expect(saved.extractionMethod).toBe('jina');
    expect(saved.extractionCaches.jina).toMatchObject({
      content: '新内容',
    });
    expect(saved.includePageContent).toBe(false);
    expect(saved.promptTabStates).toEqual(existingPage.promptTabStates);
    expect(saved.updatedAt).toBeGreaterThanOrEqual(existingPage.updatedAt);
    expect(saved.expiresAt).toBeGreaterThan(saved.updatedAt);
  });

  it('提取结果为空时不写入页面缓存', async () => {
    const storage = createFakeStorageArea();
    const repo = createPageRepository(createChromeLocalAdapter(storage));

    await expect(
      repo.saveExtractionResult({
        normalizedUrl: 'https://example.com/article',
        url: 'https://example.com/article',
        title: '标题',
        faviconUrl: '',
        content: '   ',
        extractionMethod: 'readability',
      }),
    ).rejects.toThrow(/empty extraction content/i);
    await expect(repo.getPage('https://example.com/article')).resolves.toBeNull();
  });

  it('切换提取方法命中缓存时只更新正文镜像并保留页面元数据', async () => {
    const storage = createFakeStorageArea();
    const repo = createPageRepository(createChromeLocalAdapter(storage));
    await repo.saveExtractionResult({
      normalizedUrl: 'https://example.com/article',
      url: 'https://example.com/article',
      title: '原始标题',
      faviconUrl: 'https://example.com/favicon.ico',
      content: 'Readability 正文',
      extractionMethod: 'readability',
    });
    await repo.saveExtractionResult({
      normalizedUrl: 'https://example.com/article',
      url: 'https://example.com/article',
      title: 'Jina 标题不应覆盖切换',
      faviconUrl: 'https://example.com/jina.ico',
      content: 'Jina 正文',
      extractionMethod: 'jina',
    });
    await repo.updatePageTitle({
      normalizedUrl: 'https://example.com/article',
      title: '用户标题',
    });
    const beforeSelect = await repo.getPage('https://example.com/article');

    const selected = await repo.selectExtractionCache({
      normalizedUrl: 'https://example.com/article',
      method: 'readability',
    });

    expect(selected).toMatchObject({
      hasCachedContent: true,
      content: 'Readability 正文',
      extractionMethod: 'readability',
    });
    expect(selected.page).toMatchObject({
      title: '用户标题',
      faviconUrl: 'https://example.com/jina.ico',
      content: 'Readability 正文',
      extractionMethod: 'readability',
    });
    expect(selected.page?.updatedAt).toBe(beforeSelect?.updatedAt);
  });

  it('切换到缺失缓存的方法时保留页面记录但清空正文镜像', async () => {
    const storage = createFakeStorageArea();
    const repo = createPageRepository(createChromeLocalAdapter(storage));

    await repo.saveExtractionResult({
      normalizedUrl: 'https://example.com/article',
      url: 'https://example.com/article',
      title: '标题',
      faviconUrl: '',
      content: 'Readability 正文',
      extractionMethod: 'readability',
    });
    const before = await repo.getPage('https://example.com/article');

    const selected = await repo.selectExtractionCache({
      normalizedUrl: 'https://example.com/article',
      method: 'jina',
    });

    expect(selected.hasCachedContent).toBe(false);
    expect(selected.page).toMatchObject({
      content: '',
      extractionMethod: 'jina',
      title: '标题',
    });
    expect(selected.page?.updatedAt).toBe(before?.updatedAt);
  });

  it('页面不存在时切换提取方法不创建空页面记录', async () => {
    const storage = createFakeStorageArea();
    const repo = createPageRepository(createChromeLocalAdapter(storage));

    await expect(
      repo.selectExtractionCache({
        normalizedUrl: 'https://example.com/missing',
        method: 'jina',
      }),
    ).resolves.toEqual({
      hasCachedContent: false,
      page: null,
    });
    await expect(repo.getPage('https://example.com/missing')).resolves.toBeNull();
  });

  it('更新页面级 includePageContent 时保留正文和 promptTab 状态', async () => {
    const storage = createFakeStorageArea();
    const repo = createPageRepository(createChromeLocalAdapter(storage));

    await repo.savePage({
      ...buildPageRecord({
        url: 'https://example.com/article',
        now: 100,
        promptTabStates: [
          {
            promptTabId: 'chat',
            initializedAt: 90,
            lastAutoTriggerAt: null,
            autoTriggerStatus: 'idle',
            lastClearedAt: null,
          },
        ],
      }),
      title: '示例页面',
      content: '缓存正文',
      includePageContent: true,
    });

    const saved = await repo.setIncludePageContent({
      normalizedUrl: 'https://example.com/article',
      url: 'https://example.com/article',
      includePageContent: false,
    });

    expect(saved.content).toBe('缓存正文');
    expect(saved.title).toBe('示例页面');
    expect(saved.includePageContent).toBe(false);
    expect(saved.promptTabStates).toEqual([
      {
        promptTabId: 'chat',
        initializedAt: 90,
        lastAutoTriggerAt: null,
        autoTriggerStatus: 'idle',
        lastClearedAt: null,
      },
    ]);
  });

  it('更新 promptTab 状态时保留页面正文和页面级开关', async () => {
    const storage = createFakeStorageArea();
    const repo = createPageRepository(createChromeLocalAdapter(storage));

    await repo.savePage({
      ...buildPageRecord({
        url: 'https://example.com/article',
        now: 100,
      }),
      title: '示例页面',
      content: '缓存正文',
      includePageContent: false,
    });

    const saved = await repo.setPromptTabState({
      normalizedUrl: 'https://example.com/article',
      url: 'https://example.com/article',
      promptTabId: 'quick-1',
      initializedAt: 110,
      lastAutoTriggerAt: 110,
      autoTriggerStatus: 'running',
    });

    expect(saved.title).toBe('示例页面');
    expect(saved.content).toBe('缓存正文');
    expect(saved.includePageContent).toBe(false);
    expect(saved.promptTabStates).toEqual([
      {
        promptTabId: 'quick-1',
        initializedAt: 110,
        lastAutoTriggerAt: 110,
        autoTriggerStatus: 'running',
        lastClearedAt: null,
      },
    ]);
  });

  it('页面列表按 updatedAt 倒序返回', async () => {
    const storage = createFakeStorageArea();
    const repo = createPageRepository(createChromeLocalAdapter(storage));

    await repo.savePage({
      ...buildPageRecord({ url: 'https://example.com/a', now: 1 }),
      title: 'A',
      updatedAt: 10,
      expiresAt: 11,
    });
    await repo.savePage({
      ...buildPageRecord({ url: 'https://example.com/b', now: 1 }),
      title: 'B',
      updatedAt: 30,
      expiresAt: 31,
    });
    await repo.savePage({
      ...buildPageRecord({ url: 'https://example.com/c', now: 1 }),
      title: 'C',
      updatedAt: 20,
      expiresAt: 21,
    });

    await expect(repo.listRecentPages()).resolves.toMatchObject([
      { normalizedUrl: 'https://example.com/b', title: 'B' },
      { normalizedUrl: 'https://example.com/c', title: 'C' },
      { normalizedUrl: 'https://example.com/a', title: 'A' },
    ]);
  });

  it('历史列表只返回摘要，后续仅批量读取修订过的页面值', async () => {
    const storage = createFakeStorageArea();
    const get = vi.spyOn(storage, 'get');
    const adapter = createChromeLocalAdapter(storage);
    const writer = createChromeLocalAdapter(storage);
    const repo = createPageRepository(adapter);
    const body = '大段提取正文'.repeat(64);
    const older = { ...buildPageRecord({ url: 'https://example.com/older', now: 1 }), title: '旧页面', content: body };
    const newer = { ...buildPageRecord({ url: 'https://example.com/newer', now: 2 }), title: '新页面', content: body };
    const olderKey = buildPageStorageKey(older.normalizedUrl);
    const newerKey = buildPageStorageKey(newer.normalizedUrl);
    // 模拟后台启动前已有的页面，修订号尚未记录。
    await storage.set({ [olderKey]: older, [newerKey]: newer });

    const summaries = [
      { normalizedUrl: newer.normalizedUrl, url: newer.url, title: '新页面', faviconUrl: '' },
      { normalizedUrl: older.normalizedUrl, url: older.url, title: '旧页面', faviconUrl: '' },
    ];
    await expect(repo.listRecentPages()).resolves.toEqual(summaries);
    expect(get).toHaveBeenCalledExactlyOnceWith(null);
    get.mockClear();

    await writer.set({ 'conversation:unrelated:chat': true });
    await expect(repo.listRecentPages()).resolves.toEqual(summaries);
    expect(get).not.toHaveBeenCalled();

    const third = { ...buildPageRecord({ url: 'https://example.com/third', now: 3 }), title: '新增页面', content: body };
    const thirdKey = buildPageStorageKey(third.normalizedUrl);
    // 时间戳相同的传入记录也应按存储修订号刷新。
    await writer.set({ [olderKey]: { ...older, title: '已重命名' }, [thirdKey]: third });
    await expect(repo.listRecentPages()).resolves.toMatchObject([
      { title: '新增页面' }, { title: '新页面' }, { title: '已重命名' },
    ]);
    expect(get).toHaveBeenCalledExactlyOnceWith([olderKey, thirdKey]);
    get.mockClear();

    await repo.deletePage(newer.normalizedUrl);
    // 删除方法自身会枚举键，此处只检查更新列表读取了什么。
    get.mockClear();
    await expect(repo.listRecentPages()).resolves.toMatchObject([{ title: '新增页面' }, { title: '已重命名' }]);
    expect(get).toHaveBeenCalledExactlyOnceWith([newerKey]);
    get.mockClear();

    await writer.clear();
    await writer.set({ [newerKey]: newer });
    await expect(repo.listRecentPages()).resolves.toEqual([summaries[0]]);
    expect(get).toHaveBeenCalledOnce();
    expect(get).toHaveBeenCalledWith(expect.arrayContaining([olderKey, newerKey, thirdKey]));
    get.mockClear();

    await expect(repo.listRecentPages()).resolves.toEqual([summaries[0]]);
    expect(get).not.toHaveBeenCalled();
  });

  it('先发起的列表读取结束得更晚时仍保留新修订的摘要', async () => {
    const storage = createFakeStorageArea();
    const adapter = createChromeLocalAdapter(storage);
    const repo = createPageRepository(adapter);
    const page = buildPageRecord({ url: 'https://example.com/article', now: 1 });
    const key = buildPageStorageKey(page.normalizedUrl);
    await repo.savePage({ ...page, title: '旧标题' });

    const read = storage.get;
    let releaseRead = () => {};
    const waitingForWrite = new Promise<void>((resolve) => { releaseRead = resolve; });
    let receiveOldSnapshot = () => {};
    const oldSnapshotReceived = new Promise<void>((resolve) => { receiveOldSnapshot = resolve; });
    const get = vi.spyOn(storage, 'get').mockImplementationOnce(async <T,>(keys: Parameters<typeof read>[0]) => {
      const snapshot = await read<T>(keys);
      receiveOldSnapshot();
      await waitingForWrite;
      return snapshot;
    });

    const earlierList = repo.listRecentPages();
    await oldSnapshotReceived;
    try {
      await adapter.set({ [key]: { ...page, title: '新标题' } });
      await expect(repo.listRecentPages()).resolves.toMatchObject([{ title: '新标题' }]);
    } finally {
      releaseRead();
    }
    await expect(earlierList).resolves.toMatchObject([{ title: '旧标题' }]);
    get.mockClear();

    await expect(repo.listRecentPages()).resolves.toMatchObject([{ title: '新标题' }]);
    expect(get).not.toHaveBeenCalled();
  });

  it('搜索匹配标题、URL 和提取正文', async () => {
    const storage = createFakeStorageArea();
    const repo = createPageRepository(createChromeLocalAdapter(storage));

    await repo.savePage({
      ...buildPageRecord({ url: 'https://example.com/article/alpha', now: 1 }),
      title: 'Alpha 页面',
      content: '普通正文',
      updatedAt: 30,
      expiresAt: 31,
    });
    await repo.savePage({
      ...buildPageRecord({ url: 'https://another.com/notes', now: 1 }),
      title: 'Beta 页面',
      content: 'alpha 内容',
      updatedAt: 20,
      expiresAt: 21,
    });
    await repo.savePage({
      ...buildPageRecord({ url: 'https://third.example.com/alpha-path', now: 1 }),
      title: 'Gamma 页面',
      content: '普通正文',
      updatedAt: 10,
      expiresAt: 11,
    });
    await repo.savePage({
      ...buildPageRecord({ url: 'https://example.com/other', now: 1 }),
      title: 'Delta 页面',
      content: '普通正文',
      updatedAt: 40,
      expiresAt: 41,
    });

    await expect(repo.searchPages('alpha')).resolves.toMatchObject([
      { normalizedUrl: 'https://example.com/article/alpha', title: 'Alpha 页面' },
      { normalizedUrl: 'https://another.com/notes', title: 'Beta 页面' },
      { normalizedUrl: 'https://third.example.com/alpha-path', title: 'Gamma 页面' },
    ]);
  });

  it('更新标题时保留其他字段并刷新 updatedAt', async () => {
    const storage = createFakeStorageArea();
    const repo = createPageRepository(createChromeLocalAdapter(storage));

    await repo.savePage({
      ...buildPageRecord({ url: 'https://example.com/article', now: 100 }),
      title: '旧标题',
      content: '正文',
      includePageContent: false,
      faviconUrl: 'https://example.com/favicon.ico',
    });

    const saved = await repo.updatePageTitle({
      normalizedUrl: 'https://example.com/article',
      title: '新标题',
    });

    expect(saved.title).toBe('新标题');
    expect(saved.content).toBe('正文');
    expect(saved.includePageContent).toBe(false);
    expect(saved.faviconUrl).toBe('https://example.com/favicon.ico');
    expect(saved.updatedAt).toBeGreaterThan(100);
  });

  it('缓存统计区分页面数与可回收键数', async () => {
    const storage = createFakeStorageArea();
    const repo = createPageRepository(createChromeLocalAdapter(storage));

    await repo.savePage(buildPageRecord({ url: 'https://example.com/a', now: 1 }));
    await storage.set({
      'conversation:https://example.com/a:chat': { sentinel: true },
      'loading:https://example.com/a:chat': { sentinel: true },
    });

    await expect(repo.getCacheStats()).resolves.toEqual({
      pageCount: 1,
      entryCount: 3,
      bytes: expect.any(Number),
    });
  });
});
