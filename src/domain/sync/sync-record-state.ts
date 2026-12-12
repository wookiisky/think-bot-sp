import { buildConversationKey } from '../conversation/conversation-schema';
import { withConversationMessages } from '../conversation/conversation-state';
import type { PageRecord } from '../page/page-schema';
import type { SyncSnapshot } from './sync-snapshot-schema';

/** 远端读取期间发生的本地变更和仍在运行的会话先于远端合并生效。 */
export type SyncLocalProtection = {
  /** 本地页面主记录及其删除状态优先。 */
  pageUrls: ReadonlySet<string>;
  /** 本地会话及其标签清空时间优先。 */
  conversationIds: ReadonlySet<string>;
};

/** 保留主要页面的运行态，但清空记录跨页面版本单调递增。 */
export const mergePromptTabClearHistory = (
  primary: PageRecord,
  secondary?: PageRecord | null,
  protectedConversationIds?: ReadonlySet<string>,
): PageRecord['promptTabStates'] => {
  const states = new Map(primary.promptTabStates.map((state) => [state.promptTabId, state]));
  for (const state of secondary?.promptTabStates ?? []) {
    if (protectedConversationIds?.has(buildConversationKey(primary.normalizedUrl, state.promptTabId))) continue;
    const current = states.get(state.promptTabId);
    if (!current) {
      if (state.lastClearedAt !== null) states.set(state.promptTabId, state);
    } else if (state.lastClearedAt !== null && (current.lastClearedAt === null || state.lastClearedAt > current.lastClearedAt)) {
      states.set(state.promptTabId, { ...current, lastClearedAt: state.lastClearedAt });
    }
  }
  return [...states.values()];
};

/** 页面重建不恢复已删除消息；页面删除和标签清空都包含同一毫秒的旧消息。 */
export const isSyncConversationVisible = (
  conversation: SyncSnapshot['conversations'][number],
  page: PageRecord | undefined,
  deletedAt: number | undefined,
): boolean => {
  if (!page) return false;
  const clearedAt = page.promptTabStates.find((state) => state.promptTabId === conversation.promptTabId)?.lastClearedAt;
  if (clearedAt == null && deletedAt == null) return true;
  const cutoff = Math.max(clearedAt ?? 0, deletedAt ?? 0);
  return conversation.messages.length > 0
    ? conversation.messages.every((message) => message.createdAt > cutoff)
    : conversation.updatedAt > cutoff;
};

/** 另一台设备没有本机的生成任务。只改传输副本的状态，不推进时间戳，不影响本机续写。 */
export const toPortableSyncSnapshot = (snapshot: SyncSnapshot): SyncSnapshot => ({
  ...snapshot,
  pages: snapshot.pages.map((page) => ({
    ...page,
    promptTabStates: page.promptTabStates.map((state) =>
      state.autoTriggerStatus === 'running' || state.autoTriggerStatus === 'queued'
        ? { ...state, autoTriggerStatus: 'idle' }
        : state),
  })),
  conversations: snapshot.conversations.map((conversation) => {
    let changed = false;
    const messages = conversation.messages.map((message) => {
      if (message.role !== 'assistant' || (message.status !== 'loading' && !message.branches.some((branch) => branch.status === 'loading'))) {
        return message;
      }
      changed = true;
      return {
        ...message,
        status: message.status === 'loading' ? 'cancelled' as const : message.status,
        branches: message.branches.map((branch) => branch.status === 'loading' ? { ...branch, status: 'cancelled' as const } : branch),
      };
    });
    return changed ? withConversationMessages(conversation, messages, conversation.updatedAt) : conversation;
  }),
});
