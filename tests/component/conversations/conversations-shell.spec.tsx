import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { DEFAULT_EXTRACTION_PANEL_HEIGHT, createDefaultConfig } from '../../../src/domain/config/config-schema';
import { ConversationsShell } from '../../../src/features/conversations/conversations-shell';

type PortMessageListener = (event: unknown) => void;

/** 触发测试里捕获的 port 消息监听器。 */
const emitPortMessage = (listener: PortMessageListener | null, event: unknown) => {
  if (!listener) {
    throw new Error('port listener not registered');
  }
  listener(event);
};

const quickInputConfig = {
  id: 'quick-review',
  name: '快速审阅',
  prompt: '请快速审阅当前页面。',
  autoTrigger: true,
  modelId: 'model-1',
  parallelModelIds: [],
  order: 0,
  deletedAt: null,
};

const createConversationsApi = (overrides?: Record<string, unknown>) => ({
  listPages: vi.fn().mockResolvedValue({
    type: 'LIST_PAGES_SUCCESS',
    pages: [
      {
        url: 'https://example.com/article-a',
        normalizedUrl: 'https://example.com/article-a',
        title: '页面 A',
        faviconUrl: '',
      },
      {
        url: 'https://example.com/article-b',
        normalizedUrl: 'https://example.com/article-b',
        title: '页面 B',
        faviconUrl: '',
      },
    ],
  }),
  searchPages: vi.fn().mockResolvedValue({
    type: 'SEARCH_PAGES_SUCCESS',
    query: 'B',
    pages: [
      {
        url: 'https://example.com/article-b',
        normalizedUrl: 'https://example.com/article-b',
        title: '页面 B',
        faviconUrl: '',
      },
    ],
  }),
  getPageDetail: vi.fn().mockResolvedValue({
    type: 'GET_PAGE_DETAIL_SUCCESS',
    page: {
      id: 'https://example.com/article-a',
      url: 'https://example.com/article-a',
      normalizedUrl: 'https://example.com/article-a',
      title: '页面 A',
      faviconUrl: '',
      content: '正文 A',
      extractionMethod: 'readability',
      includePageContent: true,
      promptTabStates: [],
      createdAt: 1,
      updatedAt: 2,
      expiresAt: 3,
    },
    conversations: [
      {
        id: 'https://example.com/article-a:chat',
        normalizedUrl: 'https://example.com/article-a',
        promptTabId: 'chat',
        messages: [],
        lastAssistantState: null,
        updatedAt: 1,
      },
    ],
    loadingStates: [],
    activePromptTabId: 'chat',
  }),
  updatePageTitle: vi.fn().mockResolvedValue({
    type: 'UPDATE_PAGE_TITLE_SUCCESS',
    page: {
      id: 'https://example.com/article-a',
      url: 'https://example.com/article-a',
      normalizedUrl: 'https://example.com/article-a',
      title: '页面 A 新标题',
      faviconUrl: '',
      content: '正文 A',
      extractionMethod: 'readability',
      includePageContent: true,
      promptTabStates: [],
      createdAt: 1,
      updatedAt: 4,
      expiresAt: 5,
    },
  }),
  deletePage: vi.fn().mockResolvedValue({
    type: 'DELETE_PAGE_SUCCESS',
    payload: {
      normalizedUrl: 'https://example.com/article-a',
      deleted: true,
      deleteMode: 'soft',
    },
  }),
  getConfig: vi.fn().mockResolvedValue({
    type: 'GET_CONFIG_SUCCESS',
    config: createDefaultConfig({
      models: [
        {
          id: 'model-1',
          name: '模型一',
          provider: 'openai-compatible',
          enabled: true,
          model: 'test-model',
          baseUrl: 'https://api.example.com',
          apiKey: 'key',
          deployment: '',
          tools: [],
          thinkingBudget: null,
          supportsImages: true,
          order: 0,
          deletedAt: null,
        },
      ],
    }),
  }),
  sendChat: vi.fn().mockResolvedValue({
    type: 'SEND_CHAT_SUCCESS',
    payload: {
      sessionId: 'session-1',
      userMessageId: 'user-1',
      messageId: 'assistant-1',
      branchId: 'branch-1',
      modelId: 'model-1',
      modelLabel: '模型一',
    },
  }),
  editUserMessage: vi.fn(),
  retryUserMessage: vi.fn(),
  retryMessage: vi.fn(),
  selectAssistantBranch: vi.fn(),
  expandMessageBranches: vi.fn(),
  stopSession: vi.fn(),
  stopBranch: vi.fn(),
  deleteBranch: vi.fn(),
  clearTabConversation: vi.fn(),
  exportConversation: vi.fn(),
  connectStream: vi.fn(() => ({
    disconnect: vi.fn(),
    onMessage: {
      addListener: vi.fn(),
      removeListener: vi.fn(),
    },
  })),
  openSourcePage: vi.fn().mockResolvedValue(undefined),
  openSettingsPage: vi.fn().mockResolvedValue(undefined),
  ...overrides,
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('ConversationsShell', () => {
  it('首屏加载历史列表并恢复右侧工作台', async () => {
    const api = createConversationsApi();

    render(<ConversationsShell api={api} />);

    await waitFor(() => expect(api.listPages).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('conversations-shell').className).toContain('overflow-hidden');
    expect(screen.queryByText('历史对话')).toBeNull();
    expect(await screen.findByText('页面 A')).toBeVisible();
    expect(await screen.findByText('正文 A')).toBeVisible();
    expect(api.listPages).toHaveBeenCalledTimes(1);
    const pageItems = screen.getAllByTestId('conversations-page-item');
    const firstPageItem = pageItems[0];
    if (!firstPageItem) {
      throw new Error('first page item not found');
    }
    expect(firstPageItem).toHaveClass('gap-1.5', 'px-2', 'py-1');
    expect(within(firstPageItem).getByText('页面 A')).toHaveClass('text-xs', 'leading-4');
    expect(within(screen.getByTestId('conversations-page-list')).queryByText('https://example.com/article-a')).toBeNull();
    expect(screen.getByTestId('conversations-shell').className).not.toContain('bg-[linear-gradient');
    expect(screen.getByTestId('conversations-sidebar-resize-handle')).toHaveClass(
      'w-0.5',
      'self-stretch',
      'bg-muted-foreground/35',
      'hover:bg-primary',
    );
    const detailHeader = screen.getByTestId('conversations-detail-header');
    expect(detailHeader).toHaveClass('px-2', 'py-1.5');
    expect(screen.getByTestId('conversations-detail-title')).toHaveClass('text-base');
    expect(within(detailHeader).getByText('https://example.com/article-a')).toHaveClass('text-xs');
    expect(screen.getByRole('tabpanel').className).toContain('min-w-0');
    expect(screen.getByRole('tab', { name: '聊天' })).toBeVisible();
    expect(screen.getByTestId('conversations-extraction-panel')).toHaveStyle({ height: `${DEFAULT_EXTRACTION_PANEL_HEIGHT}px` });
  });

  it('配置为 dark 时在根节点应用深色主题', async () => {
    const api = createConversationsApi({
      getConfig: vi.fn().mockResolvedValue({
        type: 'GET_CONFIG_SUCCESS',
        config: createDefaultConfig({
          basic: {
            ...createDefaultConfig().basic,
            theme: 'dark',
          },
        }),
      }),
    });

    render(<ConversationsShell api={api} />);

    const shell = await screen.findByTestId('conversations-shell');
    await waitFor(() => expect(shell).toHaveAttribute('data-theme', 'dark'));
    expect(shell).toHaveAttribute('data-resolved-theme', 'dark');
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    expect(document.documentElement).toHaveAttribute('data-resolved-theme', 'dark');
    expect(document.documentElement).toHaveClass('dark');
  });

  it('支持搜索过滤历史页面', async () => {
    const user = userEvent.setup();
    const api = createConversationsApi();

    render(<ConversationsShell api={api} />);

    const searchInput = await screen.findByLabelText('搜索历史页面');
    expect(searchInput).toHaveAttribute('placeholder', '搜索');
    await user.type(searchInput, 'B');

    await waitFor(() => expect(api.searchPages).toHaveBeenCalledWith('B'));
  });

  it('支持拖拽调整提取区高度', async () => {
    const api = createConversationsApi({
      getConfig: vi.fn().mockResolvedValue({
        type: 'GET_CONFIG_SUCCESS',
        config: createDefaultConfig({
          basic: {
            ...createDefaultConfig().basic,
            extractionPanelHeight: 280,
          },
        }),
      }),
    });

    render(<ConversationsShell api={api} />);

    const extractionPanel = await screen.findByTestId('conversations-extraction-panel');
    await waitFor(() => {
      expect(extractionPanel).toHaveStyle({ height: '280px' });
    });
    expect(screen.getByTestId('conversations-extraction-resize-handle')).toHaveClass(
      'h-0.5',
      'w-full',
      'bg-muted-foreground/35',
      'hover:bg-primary',
    );

    fireEvent.pointerDown(screen.getByTestId('conversations-extraction-resize-handle'), {
      clientY: 200,
    });
    fireEvent.pointerMove(window, {
      clientY: 260,
    });
    fireEvent.pointerUp(window);

    expect(extractionPanel).toHaveStyle({ height: '340px' });

    fireEvent.pointerDown(screen.getByTestId('conversations-extraction-resize-handle'), {
      clientY: 260,
    });
    fireEvent.pointerMove(window, {
      clientY: -200,
    });
    fireEvent.pointerUp(window);

    expect(extractionPanel).toHaveStyle({ height: '1px' });
    expect(extractionPanel).toHaveClass('overflow-hidden', 'px-0', 'py-0');
    expect(extractionPanel).not.toHaveClass('overflow-y-auto');
  });

  it('支持直接拖拽左右区分割线调整左侧栏宽度', async () => {
    const api = createConversationsApi();

    render(<ConversationsShell api={api} />);

    const sidebar = await screen.findByTestId('conversations-sidebar');
    await waitFor(() => {
      expect(sidebar).toHaveStyle({ width: '332px' });
    });

    fireEvent.pointerDown(screen.getByTestId('conversations-sidebar-resize-handle'), {
      clientX: 300,
    });
    fireEvent.pointerMove(window, {
      clientX: 360,
    });
    fireEvent.pointerUp(window);

    expect(sidebar).toHaveStyle({ width: '392px' });
  });

  it('支持标题编辑和页面删除', async () => {
    const user = userEvent.setup();
    const api = createConversationsApi();

    render(<ConversationsShell api={api} />);

    await user.click(await screen.findByRole('button', { name: '编辑页面标题' }));
    const initialPages = (await api.listPages.mock.results[0]!.value).pages;
    api.listPages.mockResolvedValue({
      type: 'LIST_PAGES_SUCCESS',
      pages: initialPages.map((page: { normalizedUrl: string }) => page.normalizedUrl.endsWith('article-a')
        ? { ...page, title: '页面 A 新标题' }
        : page),
    });
    const input = await screen.findByLabelText('编辑页面标题');
    await user.clear(input);
    await user.type(input, '页面 A 新标题');
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() =>
      expect(api.updatePageTitle).toHaveBeenCalledWith({
        normalizedUrl: 'https://example.com/article-a',
        title: '页面 A 新标题',
      }),
    );

    await waitFor(() => expect(api.listPages).toHaveBeenCalledTimes(2));
    api.listPages.mockResolvedValue({
      type: 'LIST_PAGES_SUCCESS',
      pages: initialPages.filter((page: { normalizedUrl: string }) => page.normalizedUrl.endsWith('article-b')),
    });
    await user.click(screen.getByLabelText('删除页面 页面 A 新标题'));
    await user.click(within(screen.getByTestId('delete-page-confirm-https://example.com/article-a')).getByRole('button', { name: '删除页面' }));
    await waitFor(() => expect(api.deletePage).toHaveBeenCalledWith('https://example.com/article-a'));
    expect(within(screen.getByRole('alert')).getByText('页面已软删并写入 tombstone')).toBeVisible();
    await waitFor(() => expect(api.listPages).toHaveBeenCalledTimes(3));
    expect(within(screen.getByTestId('conversations-page-list')).queryByText('页面 A 新标题')).toBeNull();
  });

  it('提取区显示和复制都会统一删除空行，标签下划线与 tab 等宽', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
      writable: true,
    });
    const api = createConversationsApi({
      getConfig: vi.fn().mockResolvedValue({
        type: 'GET_CONFIG_SUCCESS',
        config: createDefaultConfig({
          basic: {
            ...createDefaultConfig().basic,
            extractionTextFontSize: 1,
          },
          models: [
            {
              id: 'model-1',
              name: '模型一',
              provider: 'openai-compatible',
              enabled: true,
              model: 'test-model',
              baseUrl: 'https://api.example.com',
              apiKey: 'key',
              deployment: '',
              tools: [],
              thinkingBudget: null,
              supportsImages: true,
              order: 0,
              deletedAt: null,
            },
          ],
        }),
      }),
      getPageDetail: vi.fn().mockResolvedValue({
        type: 'GET_PAGE_DETAIL_SUCCESS',
        page: {
          id: 'https://example.com/article-a',
          url: 'https://example.com/article-a',
          normalizedUrl: 'https://example.com/article-a',
          title: '页面 A',
          faviconUrl: '',
          content: '## 正文标题\n\n- 要点一\n\n\n结论',
          extractionMethod: 'readability',
          includePageContent: true,
          promptTabStates: [],
          createdAt: 1,
          updatedAt: 2,
          expiresAt: 3,
        },
        conversations: [
          {
            id: 'https://example.com/article-a:chat',
            normalizedUrl: 'https://example.com/article-a',
            promptTabId: 'chat',
            messages: [
              {
                id: 'assistant-1',
                role: 'assistant',
                content: '历史回答',
                images: [],
                status: 'done',
                errorMessage: null,
                modelId: 'model-1',
                branches: [],
                retryFromMessageId: null,
                editedAt: null,
                createdAt: 1,
                updatedAt: 1,
              },
            ],
            lastAssistantState: {
              messageId: 'assistant-1',
              status: 'done',
              summary: '历史回答',
            },
            updatedAt: 1,
          },
        ],
        loadingStates: [],
        activePromptTabId: 'chat',
      }),
    });

    render(<ConversationsShell api={api} />);

    expect(await screen.findByTestId('conversations-extraction-content')).toHaveTextContent('## 正文标题');
    expect(screen.getByTestId('conversations-extraction-content')).toHaveTextContent('- 要点一');
    expect(screen.getByTestId('conversations-extraction-content')).toHaveTextContent('结论');
    expect(screen.getByTestId('conversations-extraction-content')).toHaveClass('text-xs', 'leading-5');
    expect(screen.getByTestId('prompt-tab-line-chat').className).toContain('inset-x-0');

    await user.click(screen.getByRole('button', { name: '复制提取内容' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('## 正文标题\n- 要点一\n结论'));
    expect(within(screen.getByRole('alert')).getByText('已复制提取内容')).toBeVisible();
  });

  it('历史页支持分支独立预览层，并可通过遮罩关闭且不丢当前草稿', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(globalThis.navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
      writable: true,
    });
    const api = createConversationsApi({
      getPageDetail: vi.fn().mockResolvedValue({
        type: 'GET_PAGE_DETAIL_SUCCESS',
        page: {
          id: 'https://example.com/article-a',
          url: 'https://example.com/article-a',
          normalizedUrl: 'https://example.com/article-a',
          title: '页面 A',
          faviconUrl: '',
          content: '正文 A',
          extractionMethod: 'readability',
          includePageContent: true,
          promptTabStates: [],
          createdAt: 1,
          updatedAt: 2,
          expiresAt: 3,
        },
        conversations: [
          {
            id: 'https://example.com/article-a:chat',
            normalizedUrl: 'https://example.com/article-a',
            promptTabId: 'chat',
            messages: [
              {
                id: 'assistant-preview',
                role: 'assistant',
                content: '主回答',
                images: [],
                status: 'done',
                errorMessage: null,
                modelId: 'model-1',
                branches: [
                  {
                    id: 'branch-preview',
                    modelId: 'model-1',
                    modelLabel: '模型一',
                    isPrimary: true,
                    content: '# 历史分支\n\n- 预览项',
                    status: 'done',
                    errorMessage: null,
                    createdAt: 1,
                    updatedAt: 1,
                  },
                ],
                selectedBranchId: 'branch-preview',
                retryFromMessageId: null,
                editedAt: null,
                createdAt: 1,
                updatedAt: 1,
              },
            ],
            lastAssistantState: {
              messageId: 'assistant-preview',
              status: 'done',
              summary: '主回答',
            },
            updatedAt: 1,
          },
        ],
        loadingStates: [],
        activePromptTabId: 'chat',
      }),
    });

    render(<ConversationsShell api={api} />);

    await user.type(await screen.findByLabelText('聊天输入'), '历史页草稿');
    await user.hover(screen.getByTestId('branch-branch-preview'));
    await user.click(screen.getByRole('button', { name: '打开分支预览' }));

    const dialog = await screen.findByTestId('branch-preview-dialog');
    expect(dialog).toBeVisible();
    expect(screen.getByRole('heading', { name: '模型一' })).toBeVisible();
    expect(screen.queryByText('分支内容预览')).toBeNull();
    expect(screen.queryByText('预览层会复用消息区的 Markdown 渲染规则，关闭后不会影响当前会话与输入草稿。')).toBeNull();
    expect(within(screen.getByTestId('branch-preview-content')).getByText('历史分支')).toBeVisible();
    expect(within(screen.getByTestId('branch-preview-content')).getByText('预览项')).toBeVisible();

    fireEvent.mouseEnter(dialog);
    const previewActions = screen.getByTestId('branch-preview-actions');
    expect(within(previewActions).getByRole('button', { name: '定位到消息顶部' })).toBeVisible();
    expect(within(previewActions).getByRole('button', { name: '定位到消息底部' })).toBeVisible();
    expect(within(previewActions).getByRole('button', { name: '复制纯文本' })).toBeVisible();
    expect(within(previewActions).getByRole('button', { name: '复制 Markdown' })).toBeVisible();
    await user.click(within(previewActions).getByRole('button', { name: '复制纯文本' }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith('历史分支\n\n预览项'));
    expect(within(screen.getByRole('alert')).getByText('已复制纯文本')).toBeVisible();

    const initialLeft = Number.parseFloat(dialog.style.left);
    const initialTop = Number.parseFloat(dialog.style.top);
    fireEvent.pointerDown(screen.getByTestId('branch-preview-titlebar'), {
      clientX: 300,
      clientY: 180,
    });
    fireEvent.pointerMove(window, {
      clientX: 340,
      clientY: 210,
    });
    fireEvent.pointerUp(window);

    expect(Number.parseFloat(dialog.style.left)).toBeGreaterThan(initialLeft);
    expect(Number.parseFloat(dialog.style.top)).toBeGreaterThan(initialTop);

    fireEvent.pointerDown(screen.getByTestId('branch-preview-titlebar'), {
      clientX: 340,
      clientY: 210,
    });
    fireEvent.pointerMove(window, {
      clientX: -1000,
      clientY: -1000,
    });
    fireEvent.pointerUp(window);

    expect(dialog).toHaveStyle({ left: '16px', top: '16px' });

    await new Promise((resolve) => window.setTimeout(resolve, 0));
    fireEvent.click(screen.getByTestId('branch-preview-overlay'));

    await waitFor(() => expect(screen.queryByTestId('branch-preview-dialog')).toBeNull());
    expect(screen.getByLabelText('聊天输入')).toHaveValue('历史页草稿');
    expect(screen.getByRole('tab', { name: '聊天' })).toHaveAttribute('aria-selected', 'true');
  });

  it('打开历史页面时不会自动触发 quick input 标签发送', async () => {
    const api = createConversationsApi({
      getConfig: vi.fn().mockResolvedValue({
        type: 'GET_CONFIG_SUCCESS',
        config: createDefaultConfig({
          quickInputs: [quickInputConfig],
          models: [
            {
              id: 'model-1',
              name: '模型一',
              provider: 'openai-compatible',
              enabled: true,
              model: 'test-model',
              baseUrl: 'https://api.example.com',
              apiKey: 'key',
              deployment: '',
              tools: [],
              thinkingBudget: null,
              supportsImages: true,
              order: 0,
              deletedAt: null,
            },
          ],
        }),
      }),
      getPageDetail: vi.fn().mockResolvedValue({
        type: 'GET_PAGE_DETAIL_SUCCESS',
        page: {
          id: 'https://example.com/article-a',
          url: 'https://example.com/article-a',
          normalizedUrl: 'https://example.com/article-a',
          title: '页面 A',
          faviconUrl: '',
          content: '正文 A',
          extractionMethod: 'readability',
          includePageContent: true,
          promptTabStates: [
            {
              promptTabId: 'quick-review',
              initializedAt: 1,
              lastAutoTriggerAt: 1,
              autoTriggerStatus: 'done',
              lastClearedAt: null,
            },
          ],
          createdAt: 1,
          updatedAt: 2,
          expiresAt: 3,
        },
        conversations: [],
        loadingStates: [],
        activePromptTabId: 'quick-review',
      }),
    });

    render(<ConversationsShell api={api} />);

    const quickInputTab = await screen.findByRole('tab', { name: /快速审阅/ });
    await screen.findByText('正文 A');

    expect(quickInputTab.querySelector('svg')).toBeNull();
    expect(api.sendChat).not.toHaveBeenCalled();
  });

  it('流式失败事件会停止 loading，并在历史工作台回复中展示错误', async () => {
    const user = userEvent.setup();
    let portMessageListener: ((event: unknown) => void) | null = null;
    const api = createConversationsApi({
      connectStream: vi.fn(() => ({
        disconnect: vi.fn(),
        onMessage: {
          addListener: vi.fn((listener: (event: unknown) => void) => {
            portMessageListener = listener;
          }),
          removeListener: vi.fn(),
        },
      })),
    });

    render(<ConversationsShell api={api} />);

    await screen.findByText('正文 A');
    await user.type(await screen.findByLabelText('聊天输入'), '历史页发送失败');
    await user.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(api.sendChat).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('prompt-tab-loading-chat')).toBeVisible();

    emitPortMessage(portMessageListener, {
      type: 'CHAT_STREAM_STARTED',
      normalizedUrl: 'https://example.com/article-a',
      promptTabId: 'chat',
      sessionId: 'session-1',
      messageId: 'assistant-1',
      branchId: 'branch-1',
      modelId: 'model-1',
      modelLabel: '主模型',
      startedAt: Date.now(),
    });
    expect(await screen.findByTestId('branch-loading-elapsed-branch-1')).toBeVisible();

    emitPortMessage(portMessageListener, {
      type: 'CHAT_STREAM_FAILED',
      normalizedUrl: 'https://example.com/article-a',
      promptTabId: 'chat',
      sessionId: 'session-1',
      messageId: 'assistant-1',
      branchId: 'branch-1',
      errorMessage: 'provider timeout',
      durationMs: 1200,
    });

    const chatPanel = screen.getByRole('tabpanel');
    await waitFor(() => expect(within(chatPanel).getByText('provider timeout')).toBeVisible());
    expect(within(chatPanel).getByText('历史页发送失败')).toBeVisible();
    expect(screen.queryByTestId('prompt-tab-loading-chat')).toBeNull();
    expect(screen.queryByTestId('branch-loading-elapsed-branch-1')).toBeNull();
  });

  it('发送命令失败时保留用户消息，并在历史工作台本地回复中展示错误', async () => {
    const user = userEvent.setup();
    const apiError = 'models/gemini-3.1-flash-lite1 is not found for API version v1beta.';
    const api = createConversationsApi({
      sendChat: vi.fn().mockRejectedValue(new Error(apiError)),
    });

    render(<ConversationsShell api={api} />);

    await screen.findByText('正文 A');
    await user.type(await screen.findByLabelText('聊天输入'), '历史页命令失败');
    await user.click(screen.getByRole('button', { name: '发送' }));

    await waitFor(() => expect(api.sendChat).toHaveBeenCalledTimes(1));
    const chatPanel = screen.getByRole('tabpanel');
    expect(within(chatPanel).getByText('历史页命令失败')).toBeVisible();
    expect(within(chatPanel).getByText(apiError)).toBeVisible();
    expect(screen.queryByTestId('prompt-tab-loading-chat')).toBeNull();
  });

  it('历史工作台流式失败早于发送响应时不会被响应重新覆盖成 loading', async () => {
    const user = userEvent.setup();
    let portMessageListener: ((event: unknown) => void) | null = null;
    let resolveSendChat: (value: unknown) => void = () => undefined;
    const sendChatPromise = new Promise((resolve) => {
      resolveSendChat = resolve;
    });
    const api = createConversationsApi({
      sendChat: vi.fn().mockReturnValue(sendChatPromise),
      connectStream: vi.fn(() => ({
        disconnect: vi.fn(),
        onMessage: {
          addListener: vi.fn((listener: (event: unknown) => void) => {
            portMessageListener = listener;
          }),
          removeListener: vi.fn(),
        },
      })),
    });

    render(<ConversationsShell api={api} />);

    await screen.findByText('正文 A');
    await user.type(await screen.findByLabelText('聊天输入'), '历史页先失败');
    await user.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(api.sendChat).toHaveBeenCalledTimes(1));

    emitPortMessage(portMessageListener, {
      type: 'CHAT_STREAM_FAILED',
      normalizedUrl: 'https://example.com/article-a',
      promptTabId: 'chat',
      sessionId: 'session-1',
      messageId: 'assistant-1',
      branchId: 'branch-1',
      errorMessage: 'provider timeout',
      durationMs: 1200,
    });
    resolveSendChat({
      type: 'SEND_CHAT_SUCCESS',
      payload: {
        sessionId: 'session-1',
        userMessageId: 'user-1',
        messageId: 'assistant-1',
        branchId: 'branch-1',
        modelId: 'model-1',
        modelLabel: '模型一',
      },
    });

    const chatPanel = screen.getByRole('tabpanel');
    await waitFor(() => expect(within(chatPanel).getByText('provider timeout')).toBeVisible());
    await waitFor(() => expect(screen.queryByTestId('prompt-tab-loading-chat')).toBeNull());
    expect(within(chatPanel).getByText('历史页先失败')).toBeVisible();
  });

  it('手动点击 quick input 标签时仍会触发发送', async () => {
    const user = userEvent.setup();
    const api = createConversationsApi({
      getConfig: vi.fn().mockResolvedValue({
        type: 'GET_CONFIG_SUCCESS',
        config: createDefaultConfig({
          quickInputs: [quickInputConfig],
          models: [
            {
              id: 'model-1',
              name: '模型一',
              provider: 'openai-compatible',
              enabled: true,
              model: 'test-model',
              baseUrl: 'https://api.example.com',
              apiKey: 'key',
              deployment: '',
              tools: [],
              thinkingBudget: null,
              supportsImages: true,
              order: 0,
              deletedAt: null,
            },
          ],
        }),
      }),
      getPageDetail: vi.fn().mockResolvedValue({
        type: 'GET_PAGE_DETAIL_SUCCESS',
        page: {
          id: 'https://example.com/article-a',
          url: 'https://example.com/article-a',
          normalizedUrl: 'https://example.com/article-a',
          title: '页面 A',
          faviconUrl: '',
          content: '正文 A',
          extractionMethod: 'readability',
          includePageContent: false,
          promptTabStates: [],
          createdAt: 1,
          updatedAt: 2,
          expiresAt: 3,
        },
        conversations: [],
        loadingStates: [],
        activePromptTabId: 'chat',
      }),
    });

    render(<ConversationsShell api={api} />);

    await user.click(await screen.findByRole('tab', { name: /快速审阅/ }));

    await waitFor(() =>
      expect(api.sendChat).toHaveBeenCalledWith({
        pageUrl: 'https://example.com/article-a',
        promptTabId: 'quick-review',
        modelId: 'model-1',
        displayText: '快速审阅',
        text: '请快速审阅当前页面。',
        images: [],
        includePageContent: true,
      }),
    );
    expect(screen.getByTestId('prompt-tab-loading-quick-review')).toBeVisible();
    const loadingQuickTab = screen.getByRole('tab', { name: /快速审阅/ });
    expect(loadingQuickTab.className).toContain('bg-primary/8');
    expect(loadingQuickTab.className).toContain('tab-loading-border');
    expect(loadingQuickTab.className).toContain('border-transparent');
    expect(loadingQuickTab.className).not.toContain('bg-background');
  });
});


/** 用可手动完成的请求覆盖页面切换期间的真实异步顺序。 */
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
};

const createTwoPageApi = async () => {
  const api = createConversationsApi();
  const pageA = await api.getPageDetail();
  const pageB = {
    ...pageA,
    page: {
      ...pageA.page,
      id: 'https://example.com/article-b',
      url: 'https://example.com/article-b',
      normalizedUrl: 'https://example.com/article-b',
      title: '页面 B',
      content: '正文 B',
    },
    conversations: [{
      ...pageA.conversations[0],
      id: 'page-b:chat',
      normalizedUrl: 'https://example.com/article-b',
      promptTabId: 'chat',
      messages: [{ id: 'b-user', role: 'user', content: 'B 的既有消息', status: 'done', errorMessage: null, branches: [], selectedBranchId: null }],
    }],
  };
  api.getPageDetail.mockImplementation((url: string) => Promise.resolve(url.endsWith('article-b') ? pageB : pageA));
  return { api, pageA, pageB };
};

const selectPageB = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(within(screen.getByTestId('conversations-page-list')).getByRole('button', { name: '页面 B' }));
};

/** 暂停第一次读取图片，让测试控制它和后续读取的完成顺序。 */
const deferNextImageRead = () => {
  let reader: FileReader | undefined;
  vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementationOnce(function (this: FileReader) {
    reader = this;
  });
  return async (dataUrl: string) => {
    if (!reader) throw new Error('未启动图片读取');
    const pendingReader = reader;
    await act(async () => {
      Object.defineProperty(pendingReader, 'result', { value: dataUrl });
      pendingReader.dispatchEvent(new ProgressEvent('load'));
    });
  };
};

describe('ConversationsShell 页面命令归属', () => {
  it('切页后完成旧页面的图片读取不会覆盖当前页草稿', async () => {
    const user = userEvent.setup();
    const { api } = await createTwoPageApi();
    const finishFirstRead = deferNextImageRead();
    render(<ConversationsShell api={api} />);
    await screen.findByText('正文 A');
    await user.upload(screen.getByLabelText('添加图片'), new File(['A'], 'a.png', { type: 'image/png' }));

    await selectPageB(user);
    await screen.findByText('正文 B');
    await user.upload(screen.getByLabelText('添加图片'), new File(['B'], 'b.png', { type: 'image/png' }));
    expect(await screen.findByAltText('已选图片 1')).toHaveAttribute('src', 'data:image/png;base64,Qg==');
    await finishFirstRead('data:image/png;base64,QQ==');

    expect(screen.getByAltText('已选图片 1')).toHaveAttribute('src', 'data:image/png;base64,Qg==');
    expect(screen.queryByAltText('已选图片 2')).toBeNull();
  });

  it('同一页面先选的图片较晚读完时追加到最新草稿', async () => {
    const user = userEvent.setup();
    const api = createConversationsApi();
    const finishFirstRead = deferNextImageRead();
    render(<ConversationsShell api={api} />);
    await screen.findByText('正文 A');
    const input = screen.getByLabelText('添加图片');
    await user.upload(input, new File(['A'], 'a.png', { type: 'image/png' }));
    await user.upload(input, new File(['B'], 'b.png', { type: 'image/png' }));
    expect(await screen.findByAltText('已选图片 1')).toHaveAttribute('src', 'data:image/png;base64,Qg==');
    await finishFirstRead('data:image/png;base64,QQ==');

    expect(screen.getByAltText('已选图片 1')).toHaveAttribute('src', 'data:image/png;base64,Qg==');
    expect(screen.getByAltText('已选图片 2')).toHaveAttribute('src', 'data:image/png;base64,QQ==');
  });

  it.each(['success', 'failure'] as const)('切页后忽略旧页面发送的 %s 响应', async (outcome) => {
    const user = userEvent.setup();
    const { api } = await createTwoPageApi();
    const sendResponse = await api.sendChat();
    const send = deferred<typeof sendResponse>();
    api.sendChat.mockImplementation(() => send.promise);
    render(<ConversationsShell api={api} />);
    await screen.findByText('正文 A');
    await user.type(screen.getByLabelText('聊天输入'), 'A 页面消息');
    await user.click(screen.getByRole('button', { name: '发送' }));
    await selectPageB(user);
    await screen.findByText('正文 B');
    await act(async () => {
      if (outcome === 'success') send.resolve(sendResponse);
      else send.reject(new Error('A 请求失败'));
    });
    expect(screen.queryByTestId('chat-message-assistant-1')).toBeNull();
    expect(screen.queryByText('A 请求失败')).toBeNull();
    expect(screen.getByText('B 的既有消息')).toBeVisible();
    expect(screen.queryByTestId('prompt-tab-loading-chat')).toBeNull();
  });

  it('切页后完成旧页面清空不清除当前页消息', async () => {
    const user = userEvent.setup();
    const { api } = await createTwoPageApi();
    const clear = deferred<unknown>();
    api.clearTabConversation.mockImplementation(() => clear.promise);
    render(<ConversationsShell api={api} />);
    await screen.findByText('正文 A');
    await user.click(screen.getByRole('button', { name: '清空当前标签' }));
    await user.click(within(screen.getByTestId('clear-tab-confirm')).getByRole('button', { name: '清空当前标签' }));
    await selectPageB(user);
    await screen.findByText('正文 B');
    await act(async () => { clear.resolve({}); });
    expect(screen.getByText('B 的既有消息')).toBeVisible();
  });

  it('新页面详情完成前禁用发送，不能将旧草稿发到新页面', async () => {
    const user = userEvent.setup();
    const { api, pageA, pageB } = await createTwoPageApi();
    pageA.conversations[0].messages = [{ id: 'a-user', role: 'user', content: 'A 的既有消息', status: 'done', errorMessage: null, branches: [], selectedBranchId: null }];
    const detail = deferred<typeof pageB>();
    api.getPageDetail.mockImplementation((url: string) => url.endsWith('article-b') ? detail.promise : Promise.resolve(pageA));
    render(<ConversationsShell api={api} />);
    await screen.findByText('正文 A');
    expect(screen.getByText('A 的既有消息')).toBeVisible();
    await user.type(screen.getByLabelText('聊天输入'), 'A 的草稿');
    await selectPageB(user);
    expect(screen.queryByText('正文 A')).toBeNull();
    expect(screen.queryByText('A 的既有消息')).toBeNull();
    expect(screen.getByLabelText('聊天输入')).toBeDisabled();
    expect(screen.getByLabelText('聊天输入')).toHaveValue('');
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled();
    expect(api.sendChat).not.toHaveBeenCalled();
    await act(async () => { detail.resolve(pageB); });
    expect(screen.getByLabelText('聊天输入')).toHaveValue('');
    expect(screen.getByText('正文 B')).toBeVisible();
    expect(api.listPages).toHaveBeenCalledTimes(1);
  });
});

it('切换标签后继续消费原标签的流，切回时展示完整终态', async () => {
  const user = userEvent.setup();
  const listeners = new Map<string, PortMessageListener>();
  const api = createConversationsApi({
    connectStream: vi.fn(({ promptTabId }: { promptTabId: string }) => ({
      disconnect: vi.fn(() => listeners.delete(promptTabId)),
      onMessage: {
        addListener: vi.fn((listener: PortMessageListener) => listeners.set(promptTabId, listener)),
        removeListener: vi.fn(() => listeners.delete(promptTabId)),
      },
    })),
  });
  const config = await api.getConfig();
  api.getConfig.mockResolvedValue({ ...config, config: { ...config.config, quickInputs: [quickInputConfig] } });
  const detail = await api.getPageDetail();
  api.getPageDetail.mockResolvedValue({
    ...detail,
    conversations: [...detail.conversations, {
      ...detail.conversations[0],
      id: 'article-a:quick-review',
      promptTabId: 'quick-review',
      messages: [{ id: 'review-user', role: 'user', content: '既有审阅', status: 'done', errorMessage: null, branches: [], selectedBranchId: null }],
    }],
  });
  render(<ConversationsShell api={api} />);
  await screen.findByText('正文 A');
  await user.type(screen.getByLabelText('聊天输入'), '开始聊天');
  await user.click(screen.getByRole('button', { name: '发送' }));
  const eventIdentity = {
    normalizedUrl: 'https://example.com/article-a',
    promptTabId: 'chat',
    sessionId: 'session-1',
    messageId: 'assistant-1',
    branchId: 'branch-1',
  };
  await act(async () => {
    emitPortMessage(listeners.get('chat') ?? null, {
      ...eventIdentity, type: 'CHAT_STREAM_STARTED', modelId: 'model-1', modelLabel: '模型一', startedAt: Date.now(),
    });
    emitPortMessage(listeners.get('chat') ?? null, { ...eventIdentity, type: 'CHAT_STREAM_CHUNK', chunk: '完整' });
  });
  await user.click(screen.getByRole('tab', { name: /快速审阅/ }));
  expect(listeners.has('chat')).toBe(true);
  expect(api.connectStream).toHaveBeenCalledTimes(2);
  await act(async () => {
    emitPortMessage(listeners.get('chat') ?? null, { ...eventIdentity, type: 'CHAT_STREAM_CHUNK', chunk: '回复' });
    emitPortMessage(listeners.get('chat') ?? null, { ...eventIdentity, type: 'CHAT_STREAM_FINISHED', durationMs: 500 });
    emitPortMessage(listeners.get('chat') ?? null, { ...eventIdentity, type: 'LOADING_STATE_UPDATE', status: 'done' });
  });
  await user.click(screen.getByRole('tab', { name: '聊天' }));
  expect(within(screen.getByRole('tabpanel')).getByText('完整回复')).toBeVisible();
  expect(screen.queryByTestId('prompt-tab-loading-chat')).toBeNull();
  expect(screen.queryByTestId('branch-loading-elapsed-branch-1')).toBeNull();
  expect(api.connectStream).toHaveBeenCalledTimes(2);
});
