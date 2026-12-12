import type { ExtensionConfig } from '../../domain/config/config-schema';
import { describeError, type Logger } from '../logger/logger';
import {
  hasUsableExtractionCache,
  pageRecordSchema,
  rebuildPageContentFromExtractionCache,
} from '../../domain/page/page-schema';
import type { ExtractionCaches, PageRecord } from '../../domain/page/page-schema';
import { SYNC_SNAPSHOT_SCHEMA_VERSION } from '../../shared/schema-version';
import { isSyncConversationVisible, mergePromptTabClearHistory, toPortableSyncSnapshot, type SyncLocalProtection } from '../../domain/sync/sync-record-state';
import type { SyncSnapshot, SyncTombstone } from '../../domain/sync/sync-snapshot-schema';
import { createGistSyncProvider } from './gist-sync-provider';
import { createWebdavSyncProvider } from './webdav-sync-provider';
import { createSyncTranslator, type SyncTranslator } from './sync-copy';

type SyncConnectionResult = {
  /** provider 名称。 */
  provider: 'gist' | 'webdav';
  /** 连接结果。 */
  ok: true;
  /** 展示给用户的结果文案。 */
  message: string;
};

type SyncNowResult = {
  /** provider 名称。 */
  provider: 'gist' | 'webdav';
  /** 最近同步时间。 */
  lastSyncAt: number;
  /** 快照大小。 */
  snapshotBytes: number;
};

type SyncTestProvider = {
  /** 测试连接。 */
  testConnection(sync: ExtensionConfig['sync']): Promise<SyncConnectionResult>;
  /** 执行同步。 */
  syncNow(config: ExtensionConfig): Promise<SyncNowResult>;
};

type SyncRepository = {
  /** 捕获远端读取前的本地版本。 */
  getRevision(): Promise<number>;
  /** 在存储事务中合并快照，保护网络请求期间的本地变更。 */
  mergeSnapshot(merge: (local: SyncSnapshot, protection: SyncLocalProtection) => SyncSnapshot, sinceRevision: number): Promise<SyncSnapshot>;
  /** 在同步成功后回写本地状态。 */
  markSyncCompleted(input: { snapshotVersion: number; lastSyncAt: number }): Promise<void>;
};

/** 在请求前校验同步开关，并使用当前操作的语言报告错误。 */
const ensureSyncEnabled = (sync: ExtensionConfig['sync'], t: SyncTranslator) => {
  if (!sync.enabled || sync.provider === 'none') {
    throw new Error(t('sync.message.disabled'));
  }
};

/** 取最近一次同步时间，忽略空值。 */
const resolveLatestTimestamp = (...values: Array<number | null | undefined>) =>
  values.reduce<number | null>((latest, value) => (value == null ? latest : Math.max(latest ?? 0, value)), null);

/** 按 `updatedAt` 合并对象集合；并列时优先保留本地对象。 */
const mergeRecordsByUpdatedAt = <T extends { updatedAt: number }>(
  localRecords: T[],
  remoteRecords: T[],
  getKey: (record: T) => string,
) => {
  const merged = new Map<string, T>();

  for (const record of remoteRecords) {
    merged.set(getKey(record), record);
  }

  for (const record of localRecords) {
    const key = getKey(record);
    const current = merged.get(key);
    if (!current || record.updatedAt >= current.updatedAt) {
      merged.set(key, record);
    }
  }

  return Array.from(merged.values());
};

/** 合并页面级墓碑；相同 URL 只保留更晚删除时间。 */
const mergeTombstones = (localTombstones: SyncTombstone[], remoteTombstones: SyncTombstone[]) => {
  const tombstones = new Map<string, SyncTombstone>();

  for (const tombstone of [...remoteTombstones, ...localTombstones]) {
    const current = tombstones.get(tombstone.normalizedUrl);
    if (!current || tombstone.deletedAt > current.deletedAt) {
      tombstones.set(tombstone.normalizedUrl, tombstone);
    }
  }

  return Array.from(tombstones.values()).sort((left, right) => left.normalizedUrl.localeCompare(right.normalizedUrl));
};

const extractionMethods = ['readability', 'jina'] as const;

const pickNewerExtractionCache = (
  localCache: ExtractionCaches[(typeof extractionMethods)[number]] | undefined,
  remoteCache: ExtractionCaches[(typeof extractionMethods)[number]] | undefined,
) => {
  if (!hasUsableExtractionCache(localCache)) {
    return hasUsableExtractionCache(remoteCache) ? remoteCache : undefined;
  }
  if (!hasUsableExtractionCache(remoteCache)) {
    return localCache;
  }
  return localCache.updatedAt >= remoteCache.updatedAt ? localCache : remoteCache;
};

const mergeExtractionCaches = (localPage: PageRecord | null, remotePage: PageRecord | null): ExtractionCaches => {
  const nextCaches: ExtractionCaches = {};

  for (const method of extractionMethods) {
    const cache = pickNewerExtractionCache(localPage?.extractionCaches[method], remotePage?.extractionCaches[method]);
    if (cache) {
      nextCaches[method] = cache;
    }
  }

  return nextCaches;
};

/** 合并页面主记录后，按方法时间合并缓存并重建当前正文镜像。 */
const mergePageRecords = (localPages: PageRecord[], remotePages: PageRecord[], protection: SyncLocalProtection) => {
  const localByUrl = new Map(localPages.map((page) => [page.normalizedUrl, page]));
  const remoteByUrl = new Map(remotePages.map((page) => [page.normalizedUrl, page]));
  const keys = new Set([...localByUrl.keys(), ...remoteByUrl.keys()]);

  return Array.from(keys).flatMap((normalizedUrl) => {
    const localPage = localByUrl.get(normalizedUrl) ?? null;
    const remotePage = remoteByUrl.get(normalizedUrl) ?? null;
    if (protection.pageUrls.has(normalizedUrl)) {
      // 本地已删则不重新导入。保护页面时仅跳过活动或刚写入标签的远端清空时间。
      if (!localPage) return [];
      return {
        ...localPage,
        promptTabStates: mergePromptTabClearHistory(localPage, remotePage, protection.conversationIds),
      };
    }
    const basePage = localPage && remotePage ? (localPage.updatedAt >= remotePage.updatedAt ? localPage : remotePage) : (localPage ?? remotePage);
    if (!basePage) {
      throw new Error(`page not found during sync merge: ${normalizedUrl}`);
    }

    return pageRecordSchema.parse(
      rebuildPageContentFromExtractionCache({
        ...basePage,
        promptTabStates: mergePromptTabClearHistory(basePage, basePage === localPage ? remotePage : localPage),
        extractionCaches: mergeExtractionCaches(localPage, remotePage),
      }),
    );
  });
};

/** 先按对象时间合并，再统一应用墓碑删除语义。 */
const mergeSyncSnapshots = ({
  localSnapshot,
  remoteSnapshot,
  protection,
  now,
}: {
  /** 当前本地导出的完整快照。 */
  localSnapshot: SyncSnapshot;
  /** 远端已存在的完整快照。 */
  remoteSnapshot: SyncSnapshot | null;
  /** 请求期间本地改动或仍在生成的记录。 */
  protection: SyncLocalProtection;
  /** 当前时间。 */
  now: () => number;
}): SyncSnapshot => {
  if (!remoteSnapshot) {
    return {
      ...localSnapshot,
      exportedAt: now(),
      lastSyncAt: resolveLatestTimestamp(localSnapshot.lastSyncAt, localSnapshot.config.sync.lastSyncAt),
    };
  }

  // 本地正在编辑或生成时，仅忽略与本次建页冲突的删除；更早的墓碑仍要阻止其他设备恢复旧会话。
  const protectedPages = new Map(localSnapshot.pages
    .filter((page) => protection.pageUrls.has(page.normalizedUrl))
    .map((page) => [page.normalizedUrl, page.createdAt]));
  const mergedTombstones = mergeTombstones(
    localSnapshot.tombstones,
    remoteSnapshot.tombstones.filter((item) => {
      const createdAt = protectedPages.get(item.normalizedUrl);
      return createdAt === undefined || item.deletedAt < createdAt;
    }),
  );
  const tombstoneMap = new Map(mergedTombstones.map((item) => [item.normalizedUrl, item.deletedAt]));
  const mergedPages = mergePageRecords(localSnapshot.pages, remoteSnapshot.pages, protection)
    .filter((page) => {
      const deletedAt = tombstoneMap.get(page.normalizedUrl);
      return deletedAt == null || page.updatedAt > deletedAt;
    })
    .sort((left, right) => left.normalizedUrl.localeCompare(right.normalizedUrl));
  const visiblePages = new Map(mergedPages.map((page) => [page.normalizedUrl, page]));
  const isVisible = (conversation: SyncSnapshot['conversations'][number]) =>
    isSyncConversationVisible(conversation, visiblePages.get(conversation.normalizedUrl), tombstoneMap.get(conversation.normalizedUrl));
  const mergedConversations = mergeRecordsByUpdatedAt(
    localSnapshot.conversations.filter(isVisible),
    remoteSnapshot.conversations.filter((conversation) => !protection.conversationIds.has(conversation.id) && isVisible(conversation)),
    (conversation) => conversation.id,
  )
    .sort((left, right) => left.id.localeCompare(right.id));
  const mergedLastSyncAt = resolveLatestTimestamp(
    localSnapshot.lastSyncAt,
    remoteSnapshot.lastSyncAt,
    localSnapshot.config.sync.lastSyncAt,
    remoteSnapshot.config.sync.lastSyncAt,
  );
  const configWinner =
    localSnapshot.config.updatedAt >= remoteSnapshot.config.updatedAt ? localSnapshot.config : remoteSnapshot.config;

  return {
    schemaVersion: SYNC_SNAPSHOT_SCHEMA_VERSION,
    snapshotVersion: Math.max(localSnapshot.snapshotVersion, remoteSnapshot.snapshotVersion),
    exportedAt: now(),
    config: {
      ...configWinner,
      sync: {
        ...configWinner.sync,
        lastSyncAt: mergedLastSyncAt,
      },
    },
    pages: mergedPages,
    conversations: mergedConversations,
    tombstones: mergedTombstones,
    lastSyncAt: mergedLastSyncAt,
  };
};

/** 创建同步服务。 */
export const createSyncService = ({
  fetchImpl = fetch,
  now = () => Date.now(),
  testProvider,
  getTestProvider,
  syncRepository,
  logger: injectedLogger,
}: {
  fetchImpl?: typeof fetch;
  now?: () => number;
  testProvider?: SyncTestProvider | null;
  /** 按调用时机解析测试 provider，避免 service worker 启动后注入失效。 */
  getTestProvider?: () => SyncTestProvider | null;
  /** 同步快照仓储。 */
  syncRepository: SyncRepository;
  /** 结构化日志。 */
  logger?: Pick<Logger, 'info' | 'warn' | 'error'>;
}) => {
  const logger = injectedLogger ?? { info: () => undefined, warn: () => undefined, error: () => undefined };

  /** 统一解析当前可用的测试 provider。 */
  const resolveTestProvider = () => getTestProvider?.() ?? testProvider ?? null;
  /** 解析当前真实 provider。 */
  const resolveProvider = (sync: ExtensionConfig['sync'], t: SyncTranslator) =>
    sync.provider === 'gist' ? createGistSyncProvider(fetchImpl, t) : createWebdavSyncProvider(fetchImpl, t);

  const performSync = async (config: ExtensionConfig) => {
    const t = createSyncTranslator(config.basic.language);
    ensureSyncEnabled(config.sync, t);

    const activeTestProvider = resolveTestProvider();
    if (activeTestProvider) {
      return activeTestProvider.syncNow(config);
    }

    const provider = resolveProvider(config.sync, t);
    const revision = await syncRepository.getRevision();
    logger.info('sync.started', { provider: config.sync.provider, revision, lastSyncAt: config.sync.lastSyncAt });
    const remote = await provider.readSnapshot(config.sync);
    // 旧版上传的快照仍可能含有其他设备的 loading。
    const remoteSnapshot = remote ? toPortableSyncSnapshot(remote) : null;
    logger.info('sync.remote_loaded', {
      provider: config.sync.provider,
      remoteSnapshotVersion: remoteSnapshot?.snapshotVersion ?? null,
      remotePages: remoteSnapshot?.pages.length ?? 0,
      remoteConversations: remoteSnapshot?.conversations.length ?? 0,
      remoteTombstones: remoteSnapshot?.tombstones.length ?? 0,
      remoteLastSyncAt: remoteSnapshot?.lastSyncAt ?? null,
    });
    const nextSnapshot = await syncRepository.mergeSnapshot(
      (localSnapshot, protection) => mergeSyncSnapshots({ localSnapshot, remoteSnapshot, protection, now }), revision,
    );
    const lastSyncAt = now();
    const finalSnapshot = {
      ...nextSnapshot,
      lastSyncAt,
      config: {
        ...nextSnapshot.config,
        sync: {
          ...nextSnapshot.config.sync,
          lastSyncAt,
        },
      },
    };
    const baseResult = await provider.syncNow(config.sync, toPortableSyncSnapshot(finalSnapshot));

    await syncRepository.markSyncCompleted({
      snapshotVersion: finalSnapshot.snapshotVersion,
      lastSyncAt,
    });

    return {
      ...baseResult,
      lastSyncAt,
    };
  };

  let syncQueue = Promise.resolve();

  return {
    /** 测试当前同步配置。 */
    async testConnection(sync: ExtensionConfig['sync'], language: ExtensionConfig['basic']['language'] = 'zh-CN') {
      const t = createSyncTranslator(language);
      ensureSyncEnabled(sync, t);

      const activeTestProvider = resolveTestProvider();
      if (activeTestProvider) {
        return activeTestProvider.testConnection(sync);
      }

      try {
        const result = await resolveProvider(sync, t).testConnection(sync);
        logger.info('sync.connection_tested', { provider: sync.provider, ok: result.ok });
        return result;
      } catch (error) {
        logger.error('sync.connection_failed', { provider: sync.provider, reason: describeError(error) });
        throw error;
      }
    },

    /** 同步任务串行，但远端 I/O 不占用本地存储队列。 */
    syncNow(config: ExtensionConfig) {
      const startedAt = now();
      const result = syncQueue.then(() => performSync(config)).then(
        (outcome) => {
          logger.info('sync.completed', {
            provider: outcome.provider,
            durationMs: Math.max(0, now() - startedAt),
            snapshotBytes: outcome.snapshotBytes,
            lastSyncAt: outcome.lastSyncAt,
          });
          return outcome;
        },
        (error: unknown) => {
          logger.error('sync.failed', {
            provider: config.sync.provider,
            durationMs: Math.max(0, now() - startedAt),
            reason: describeError(error),
          });
          throw error;
        },
      );
      syncQueue = result.then(() => undefined, () => undefined);
      return result;
    },
  };
};
