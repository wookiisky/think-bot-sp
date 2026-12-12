import type { ExtractionMethod } from '../../domain/page/page-schema';
import { normalizePageUrl } from '../../domain/page/page-schema';
import type { CollectPageSourceInput, PageSource } from './page-source';
import type { Logger } from '../logger/logger';

type ExtractionLogger = Pick<Logger, 'info' | 'warn' | 'error'>;

type ExtractionInput = {
  /** 浏览器标签页 id。 */
  tabId: number;
  /** 页面 URL。 */
  pageUrl: string;
  /** 当前提取方法。 */
  method: ExtractionMethod;
  /** 首次提取时采用的页面正文开关。 */
  includePageContentByDefault: boolean;
  /** Jina 可选 API Key。 */
  jinaApiKey: string;
  /** Jina 响应模板。 */
  jinaResponseTemplate: string;
};

type SavedExtractionResult = {
  /** 页面归一化 URL。 */
  normalizedUrl: string;
  /** 页面原始 URL。 */
  url: string;
  /** 页面标题。 */
  title: string;
  /** 页面 favicon。 */
  faviconUrl: string;
  /** 正文内容。 */
  content: string;
  /** 实际使用的提取方法。 */
  extractionMethod: ExtractionMethod;
};

type ExtractionDependencies = {
  /** 结构化日志。 */
  logger: ExtractionLogger;
  /** 页面源采集器。 */
  contentSource: {
    collect: (...args: [CollectPageSourceInput]) => Promise<PageSource>;
  };
  /** Jina 客户端。 */
  jinaClient: {
    extract: (...args: [string, { apiKey?: string; responseTemplate?: string }?]) => Promise<string>;
  };
  /** 页面仓储。 */
  pageRepository: {
    saveExtractionResult: (input: SavedExtractionResult & {
      /** 仓储仅在创建页面时应用默认值。 */
      includePageContentByDefault: boolean;
    }) => Promise<SavedExtractionResult>;
  };
};

/** 创建提取服务，按指定方法提取并写回对应方法缓存。 */
export const createExtractionService = (dependencies: ExtractionDependencies) => {
  const { logger, contentSource, jinaClient, pageRepository } = dependencies;

  return {
    /** 采集页面内容并写回页面仓储。 */
    async extractPage(input: ExtractionInput): Promise<SavedExtractionResult> {
      const pageSource = await contentSource.collect({ tabId: input.tabId, method: input.method });
      const normalizedUrl = normalizePageUrl(pageSource.url);
      const page = {
        normalizedUrl,
        url: pageSource.url,
        faviconUrl: pageSource.faviconUrl,
        includePageContentByDefault: input.includePageContentByDefault,
      };

      logger.info('extraction.started', {
        browserTabId: input.tabId,
        normalizedUrl,
        method: input.method,
        titleLength: pageSource.title.length,
        hasFavicon: pageSource.faviconUrl.length > 0,
      });

      if (input.method === 'readability') {
        const parsed = pageSource.readability;
        if (!parsed?.content.trim()) {
          logger.warn('extraction.readability_failed', {
            browserTabId: input.tabId,
            normalizedUrl,
            reason: parsed ? 'empty_content' : 'parser_failed',
          });
          throw new Error('readability extraction failed');
        }

        return pageRepository.saveExtractionResult({
          ...page,
          title: parsed.title.trim() || pageSource.title,
          content: parsed.content,
          extractionMethod: 'readability',
        });
      }

      logger.info('extraction.jina_started', {
        browserTabId: input.tabId,
        normalizedUrl,
        hasApiKey: input.jinaApiKey.trim().length > 0,
      });
      const content = await jinaClient.extract(pageSource.url, {
        apiKey: input.jinaApiKey,
        responseTemplate: input.jinaResponseTemplate,
      });
      return pageRepository.saveExtractionResult({
        ...page,
        title: pageSource.title,
        content,
        extractionMethod: 'jina',
      });
    },
  };
};
