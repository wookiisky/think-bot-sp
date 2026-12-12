# 加载状态数据域

## 1. 数据域概述

- 名称：`LoadingStateRecord`
- 存储类型：`chrome.storage.local`
- 业务意义：保存 `promptTab` 级和 branch 级 loading 恢复数据，支撑 side panel 重开后的 UI 恢复。
- 所属模块：模型调度、侧边栏、对话管理页。
- 上下游依赖：
  - 上游：LLM Dispatch、取消请求。
  - 下游：UI 恢复、停止操作、状态回收。

## 2. 字段定义

- `id`
  - 类型：`string`
  - 必填：是
  - 含义：`{normalizedUrl}:{promptTabId}`
- `normalizedUrl`
- `promptTabId`
- `sessionId`
  - 类型：`string`
  - 含义：优先指向整轮会话。仅剩独立分支时指向最近启动且仍在运行的分支会话。
- `promptTabStatus`
  - 类型：`'idle' | 'loading' | 'cancelled' | 'error'`
- `startedAt`
  - 类型：`number | null`
  - 含义：主请求进入大模型调用的时间戳；用于 side panel 重开后延续主分支 loading 计时。未进入模型调用时为 `null`。
- `branchStates`
  - 类型：`Array<{ branchId, status, modelId, startedAt, sessionId?, messageId? }>`
  - 含义：记录分支状态及模型调用开始时间。新记录还保存分支所属会话和助手消息 ID，兼容缺少这两个字段的旧数据。
- `resumeTarget`
  - 类型：`{ messageId, branchId? } | null`
  - 含义：整轮进行时定位该轮助手消息。整轮结束后，若还有独立分支在生成，则定位最近启动的活动分支。旧记录缺少定位信息时回退到加载中的助手消息。
- `cancelRequested`
  - 类型：`boolean`
- `updatedAt`

## 3. 索引与限制

- 主 key：`loading:{normalizedUrl}:{promptTabId}`
- 一个 `promptTab` 同一时刻只允许一个主 session。
- `branchId` 在同一 `sessionId` 下唯一。
- 完成、取消、错误后必须清理或归档为可恢复终态，不能长期残留 loading。
- 当前 UI 对分支停止和删除只依赖 `branchId`，不要求为每个分支额外暴露独立 sessionId 给前端。
- 主请求和分支请求的 `startedAt` 分开记录，计时只对应单个大模型请求。

## 4. 读写路径

- 谁读：
  - side panel
  - conversations page
  - background
- 谁写：
  - 仅 background 的流式调度层。
- 典型查询：
  - 批量获取某页面全部 `promptTab` loading。
  - 获取单个 `promptTab` loading。
- 典型更新：
- 开始请求时创建。
- 分支状态变化时增量更新。
- 取消时设置 `cancelRequested`。
- 停止单个分支时只更新目标 `branchStates`，不能影响同一 `sessionId` 下其他分支。
- 结束时清理。

## 5. 生命周期与风险

- 发送前创建。
- 流式期间持续更新。
- 结束后立刻回收。
- side panel 重开或 worker 重启后，恢复链路优先读取 `LoadingStateRecord`，再结合 `ConversationRecord` 中仍处于 `loading` 的助手消息恢复可见状态。
- 单分支仍在 loading 时，即使助手消息顶层已经是终态，也必须基于 `branchStates` 恢复该分支计时。
- 初始标签选择和同步保护共用 `hasActiveLoading`：主请求或任意分支处于 `loading` 即视为活跃，不能只检查 `promptTabStatus`。
- 风险：
  - service worker 重启导致内存状态丢失。
  - side panel 关闭期间状态未落盘，导致恢复失败。

## 6. 测试要求

- 主会话与分支 loading 恢复测试。
- side panel 重开恢复测试。
- 取消请求清理测试。
- 单分支停止与删除恢复测试。
- 分支错误回收测试。
- 多 `promptTab` 并发 loading 隔离测试。
