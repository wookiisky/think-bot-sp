import type { ConversationRecord } from '../../src/domain/conversation/conversation-state';
import { EXTENSION_PAGES } from '../../src/shared/extension-pages';
import { buildConversationStorageKey } from '../../src/shared/storage-keys';
import { HISTORY_PAGES, seedConversationsWorkspace } from './helpers/conversations-workspace-seed';
import { expect, test } from './helpers/extension-fixture';

test('长回答操作栏滚动后保持可视区居中，重新显示、键盘弹层和短回答布局正常', async ({ context, extensionId }) => {
  const worker = context.serviceWorkers()[0];
  if (!worker) throw new Error('未找到扩展 service worker');
  await seedConversationsWorkspace(worker);
  await worker.evaluate(async (key) => {
    const stored = await chrome.storage.local.get(key);
    const conversation = stored[key] as ConversationRecord;
    const message = conversation.messages[0]!;
    const content = Array.from({ length: 80 }, (_, index) => `第 ${index + 1} 段：用于验证长回答滚动时的操作栏位置。`).join('\n\n');
    message.content = content;
    message.branches[0]!.content = content;
    conversation.lastAssistantState!.summary = content;
    await chrome.storage.local.set({ [key]: conversation });
  }, buildConversationStorageKey(HISTORY_PAGES[0].url, 'chat'));

  const page = await context.newPage();
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`chrome-extension://${extensionId}/${EXTENSION_PAGES.conversations}`);
  const branch = page.getByTestId('branch-history-branch-0');
  const actions = page.getByTestId('branch-actions-history-branch-0');
  const viewport = page.getByRole('tabpanel', { name: '聊天', exact: true }).getByTestId('chat-thread-scroll-viewport');
  await expect(branch).toBeVisible();
  await expect(actions).toBeHidden();
  await branch.hover({ position: { x: 20, y: 40 } });
  await expect(actions).toBeVisible();
  await expect(actions).toHaveAttribute('data-action-orientation', 'vertical');

  await viewport.evaluate((element) => { element.scrollTop = 360; });
  await expect.poll(async () => {
    const [bar, view] = await Promise.all([actions.boundingBox(), viewport.boundingBox()]);
    if (!bar || !view) return Infinity;
    return Math.abs(bar.y + bar.height / 2 - (view.y + view.height / 2));
  }).toBeLessThan(3);

  await page.getByTestId('conversations-detail-title').hover();
  await expect(actions).toBeHidden();
  await viewport.evaluate((element) => { element.scrollTop = 680; });
  const view = await viewport.boundingBox();
  if (!view) throw new Error('未找到聊天视口');
  await page.mouse.move(view.x + 25, view.y + 80);
  await expect(actions).toBeVisible();
  await expect.poll(async () => {
    const bar = await actions.boundingBox();
    return bar ? Math.abs(bar.y + bar.height / 2 - (view.y + view.height / 2)) : Infinity;
  }).toBeLessThan(3);

  const expand = actions.getByRole('button', { name: '继续新增分支', exact: true });
  await expand.focus();
  await expand.press('Enter');
  await expect(page.getByRole('button', { name: '历史测试模型', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '历史测试模型', exact: true })).toHaveCount(0);

  await page.getByRole('textbox', { name: '聊天输入' }).fill('保留草稿');
  await page.mouse.move(view.x + 25, view.y + 80);
  await branch.getByRole('button', { name: '打开分支预览', exact: true }).click();
  await expect(page.getByTestId('branch-preview-dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('branch-preview-dialog')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: '聊天输入' })).toHaveValue('保留草稿');

  await page.getByTestId('conversations-page-list').getByRole('button', { name: HISTORY_PAGES[1].title, exact: true }).click();
  const shortBranch = page.getByTestId('branch-history-branch-1');
  const shortActions = page.getByTestId('branch-actions-history-branch-1');
  await expect(shortBranch).toBeVisible();
  await shortBranch.hover();
  await expect(shortActions).toBeVisible();
  await expect(shortActions).toHaveAttribute('data-action-orientation', 'horizontal');
});
