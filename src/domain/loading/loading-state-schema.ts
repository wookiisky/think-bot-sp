import { z } from 'zod';

import { buildLoadingStorageKey } from '../../shared/storage-keys';

/** 主请求结束后，独立分支仍可能在生成。 */
export const hasActiveLoading = (loading: {
  promptTabStatus: string;
  branchStates: readonly { status: string }[];
} | null | undefined): boolean =>
  !!loading && (loading.promptTabStatus === 'loading' || loading.branchStates.some((branch) => branch.status === 'loading'));

const branchStateSchema = z.object({
  branchId: z.string().min(1),
  /** 整轮结束后，独立分支用自己的会话和消息恢复；旧记录缺省。 */
  sessionId: z.string().min(1).optional(),
  /** 分支所属的助手消息，不一定是最后一轮。 */
  messageId: z.string().min(1).optional(),
  status: z.enum(['loading', 'cancelled', 'error']),
  modelId: z.string().min(1),
  startedAt: z.number().int().nonnegative().nullable().default(null),
});

export const loadingStateRecordSchema = z
  .object({
    id: z.string().min(1),
    normalizedUrl: z.string().min(1),
    promptTabId: z.string().min(1).refine((value) => !value.includes(':'), {
      message: 'promptTabId cannot contain ":"',
    }),
    sessionId: z.string().min(1),
    promptTabStatus: z.enum(['idle', 'loading', 'cancelled', 'error']),
    startedAt: z.number().int().nonnegative().nullable().default(null),
    branchStates: z.array(branchStateSchema),
    resumeTarget: z
      .object({
        messageId: z.string().min(1),
        branchId: z.string().min(1).optional(),
      })
      .nullable(),
    cancelRequested: z.boolean(),
    updatedAt: z.number().int().nonnegative(),
  })
  .superRefine((value, ctx) => {
    if (value.id !== buildLoadingStorageKey(value.normalizedUrl, value.promptTabId)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'loading id must match normalizedUrl and promptTabId',
        path: ['id'],
      });
    }

    const uniqueBranchIds = new Set(value.branchStates.map((item) => item.branchId));
    if (uniqueBranchIds.size !== value.branchStates.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: 'branchStates branchId must be unique',
        path: ['branchStates'],
      });
    }
  });

/** 创建单个 promptTab 的主 loading 记录。 */
export const createLoadingState = ({
  normalizedUrl,
  promptTabId,
  sessionId,
  messageId,
  startedAt = null,
  now = Date.now(),
}: {
  normalizedUrl: string;
  promptTabId: string;
  sessionId: string;
  /** 主请求的助手消息；支持在其他轮次新增分支时继续恢复主请求。 */
  messageId?: string;
  /** 主请求的大模型调用开始时间。 */
  startedAt?: number | null;
  now?: number;
}) =>
  loadingStateRecordSchema.parse({
    id: buildLoadingStorageKey(normalizedUrl, promptTabId),
    normalizedUrl,
    promptTabId,
    sessionId,
    promptTabStatus: 'loading',
    startedAt,
    branchStates: [],
    resumeTarget: messageId ? { messageId } : null,
    cancelRequested: false,
    updatedAt: now,
  });
