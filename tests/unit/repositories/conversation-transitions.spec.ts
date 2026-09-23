import { describe, expect, it, vi } from 'vitest';

import { createChromeLocalAdapter } from '../../../src/repositories/chrome-local-adapter';
import { createConversationRepository } from '../../../src/repositories/conversation-repository';
import { buildConversationStorageKey } from '../../../src/shared/storage-keys';
import { createFakeStorageArea } from '../../helpers/fake-storage';

const target = { normalizedUrl: 'https://example.com', promptTabId: 'chat', messageId: 'assistant-1' };

const setup = async () => {
  const storage = createFakeStorageArea();
  const repo = createConversationRepository(createChromeLocalAdapter(storage));
  await repo.appendAssistantMessage({
    ...target, initialBranches: [{ id: 'primary', modelId: 'model-1', modelLabel: 'Primary', isPrimary: true }],
    selectedBranchId: 'primary', now: 1,
  });
  return { storage, repo };
};

describe('conversation transitions persistence', () => {
  it('连续 chunk 复用已验证历史记录，失败写入不污染缓存或已返回快照', async () => {
    const { storage, repo } = await setup();
    await repo.appendAssistantMessage({
      ...target, messageId: 'assistant-2',
      initialBranches: [{ id: 'latest', modelId: 'model-1', modelLabel: 'Latest', isPrimary: true }],
      selectedBranchId: 'latest', now: 2,
    });
    const before = await repo.getConversation(target.normalizedUrl, target.promptTabId);
    const set = vi.spyOn(storage, 'set').mockRejectedValueOnce(new Error('write failed'));
    await expect(repo.appendAssistantBranchChunk({ ...target, branchId: 'primary', chunk: 'lost', now: 3 })).rejects.toThrow('write failed');
    await expect(repo.getConversation(target.normalizedUrl, target.promptTabId)).resolves.toBe(before);
    const next = await repo.appendAssistantChunk({ ...target, chunk: 'first', now: 4 });
    const final = await repo.appendAssistantBranchChunk({ ...target, branchId: 'primary', chunk: ' second', now: 5 });
    expect(set).toHaveBeenCalledTimes(3);
    expect(final.messages[0]?.content).toBe('first second');
    expect(before?.messages[0]?.content).toBe('');
    expect(next.messages[0]?.content).toBe('first');
    expect(final.messages[1]).toBe(before?.messages[1]);
    expect(final.lastAssistantState).toEqual(before?.lastAssistantState);
    const coldRepo = createConversationRepository(createChromeLocalAdapter(storage));
    await expect(coldRepo.getConversation(target.normalizedUrl, target.promptTabId)).resolves.toEqual(final);
  });

  it('未知存储数据仍在读取边界完整校验，非法历史结构不会被 chunk 保存', async () => {
    const { storage, repo } = await setup();
    const adapter = createChromeLocalAdapter(storage);
    const key = buildConversationStorageKey(target.normalizedUrl, target.promptTabId);
    const saved = await repo.getConversation(target.normalizedUrl, target.promptTabId);
    await adapter.set({ [key]: { ...saved, messages: [saved!.messages[0], saved!.messages[0]] } });
    const set = vi.spyOn(storage, 'set');
    await expect(repo.appendAssistantBranchChunk({ ...target, branchId: 'primary', chunk: 'text', now: 2 })).rejects.toThrow('message id must be unique');
    expect(set).not.toHaveBeenCalled();
  });

  it('分支流更新同时持久化助手镜像与摘要', async () => {
    const { repo } = await setup();
    await repo.appendAssistantBranchChunk({ ...target, branchId: 'primary', chunk: 'answer', now: 2 });
    await repo.finishAssistantBranch({ ...target, branchId: 'primary', durationMs: 10, now: 3 });
    const saved = await repo.getConversation(target.normalizedUrl, target.promptTabId);
    expect(saved?.messages[0]).toMatchObject({ content: 'answer', status: 'done' });
    expect(saved?.lastAssistantState).toEqual({ messageId: 'assistant-1', summary: 'answer', status: 'done' });
  });

  it('终态、缺失分支与非法分支 id 均不触发写入，后续操作仍正常', async () => {
    const { storage, repo } = await setup();
    await repo.finishAssistantBranch({ ...target, branchId: 'primary', durationMs: 10, now: 2 });
    const snapshot = storage.dump();
    const set = vi.spyOn(storage, 'set');
    await expect(repo.appendAssistantBranchChunk({ ...target, branchId: 'primary', chunk: 'late', now: 3 })).rejects.toThrow('already terminal');
    await expect(repo.finishAssistantMessage({ ...target, durationMs: 11, now: 3 })).rejects.toThrow('already terminal');
    await expect(repo.selectAssistantBranch({ ...target, branchId: 'missing', now: 3 })).rejects.toThrow('not found');
    await expect(repo.appendAssistantBranch({ ...target, branchId: 'primary', modelId: 'model-2', modelLabel: 'Duplicate', now: 3 })).rejects.toThrow('branch id must be unique');
    expect(set).not.toHaveBeenCalled();
    expect(storage.dump()).toEqual(snapshot);
    await repo.restartAssistantBranch({ ...target, branchId: 'primary', now: 4 });
    expect(set).toHaveBeenCalledOnce();
  });
});
