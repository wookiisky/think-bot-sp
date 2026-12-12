import { createDefaultConfig, modelConfigSchema } from '../../src/domain/config/config-schema';

/** 单模型调度夹具与实际仓储均返回包含模型的完整配置快照。 */
export const createDispatchConfigRepository = (
  id: string,
  options: { supportsImages?: boolean; llmRequestTimeoutSeconds?: number } = {},
) => {
  const model = modelConfigSchema.parse({
    id,
    name: options.supportsImages === false ? '纯文本模型' : '主模型',
    provider: 'openai-compatible',
    enabled: true,
    model: 'gpt-4.1-mini',
    baseUrl: 'https://api.example.com',
    apiKey: 'token',
    deployment: '',
    tools: [],
    thinkingBudget: null,
    supportsImages: options.supportsImages ?? true,
    order: 0,
    deletedAt: null,
  });
  const config = createDefaultConfig({
    models: [model],
    basic: options.llmRequestTimeoutSeconds ? { llmRequestTimeoutSeconds: options.llmRequestTimeoutSeconds } : {},
  });
  return { getConfig: async () => config };
};
