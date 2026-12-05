# Rook 开发者工具：输入记录的实现与验证

分支 `release_fix/developer-tools-20261203` · 状态：已合入 main，已部署小流量预发环境，Pi 走 native RPC 的两轮验证通过；Claude Code、Codex 和非管理员范围未验收

「开发者工具」是 Chat 页面里的预览功能模块。这次给它补上「输入记录」。用户在「轨迹」里能看到 Rook 实际交给 Runtime 的用户消息、系统提示词，以及 Pi 的模型请求配置。本地检查、测试和构建通过，主线合并后生产 Pi 改走 native RPC，输入记录也迁到 RPC 扩展上；部署到小流量预发环境后完成两轮真实 Session 验证。上线验证曾发现多轮 Session 的记录开关失效，定位并修复后重新部署验证通过。

## 背景与目标

用户在 Chat 里打的原文，和 Runtime 实际收到的输入不是同一份。Rook 在中间拼了交接内容、运行上下文、定时提示、项目上下文和系统提示词。这些内容以前不落库，「轨迹」只能显示用户原文，看不到模型真正收到什么。

目标：

1. 每个 Turn 都能看到模型实际收到的用户消息，并看出每一段来自哪里。
2. 能看到系统提示词。Pi 记录 Runtime 渲染后的全文，Claude Code 和 Codex 记录 Rook 追加的部分。
3. Pi 的 Turn 能看到工具 Schema、模型和请求参数，以及它们在 Turn 中途的变化。
4. Chat 页面的请求数、加载量和渲染不变。
5. 记录失败不影响 Run。

非目标：不保存每次模型请求的完整消息历史；不截取 Claude Code 和 Codex 的 Provider 请求；不做管理员跨用户查看；不加表结构。

## 方案设计

### 记录什么

「输入记录」是这次新起的名字，指 Rook 在 Run 开始时保存的模型输入。一个 Run 下是一组只追加的 JSON 记录，共四类。

| 记录 | 内容 |
| --- | --- |
| `user_message` | Rook 交给 Runtime 的用户消息，按来源分段：`handoff`、`user`、`run_context`、`scheduled_notice`、`clock` |
| `context` | Rook 在每次模型请求前追加的文本：`project_context`、`workspace_instructions` |
| `system_prompt` | `rook_append` 是 Rook 交给 Runtime 追加的正文；`runtime_full` 是 Runtime 渲染后的全文 |
| `request_header` | Pi 的 provider 请求去掉消息历史和系统提示词后的 `model`、`tools`、`options`。内容不变时不重复记录，变化时标 `change` |

### 各 Runtime 记录到什么

| Runtime | 用户消息分段 | 系统提示词 | 上下文 | 请求配置 |
| --- | --- | --- | --- | --- |
| Pi（生产 native RPC） | 记录 | `runtime_full` 全文 | 记录 | 记录 |
| Claude Code | 记录 | `rook_append` | 无独立记录 | 无 |
| Codex | 记录 | `rook_append` | 无独立记录 | 无 |

Claude Code 用 `--append-system-prompt`，Codex 用 `developerInstructions`，两者收到的都是 Rook 追加的部分，所以记为 `rook_append`。Pi 扩展在 `before_agent_start`、`context`、`before_provider_request` 三个钩子上报渲染后的完整系统提示词、注入的上下文和 provider 请求头，据此记为 `runtime_full`。

### 三个关键决定

1. 只为预览功能 `developer-tools-recording` 范围内的用户记录。它在「功能开放」里是独立开关，管理员始终可见。自动化任务、智能体、反馈分析的 Run 不记录。
2. 每个 Run 自包含，不引用上一轮。界面在内容相同时标「与上一轮相同」。
3. 这一期只记录 Rook 传给 Claude Code 和 Codex 的内容。Runtime 自带的系统提示词标注「Runtime 未提供」。

### 存储与读取

记录以 `content_kind='input'` 存入现有的 Run 内容表，按 2000 字符切块，新增换行分隔的 JSON 行。不改表结构，不加 DDL。读取走新接口 `GET /api/chat/sessions/:id/inputs`，只返回 Session owner 的记录。

### 失败隔离

记录从 worker 进程经新增的 `inputs` IPC 帧送到父进程。这个帧不要求应答。记录被校验拒绝、保存失败或 worker 失联，Run 都照常执行。保存失败只写一条 `chat_input_record_unsaved` 日志。每条记录在保存前用本次 Run 的凭据做递归脱敏。

## 实现结果

- 新增 `src/chat/input-records.ts`，定义四类记录和校验、脱敏、sha256。
- `src/chat/run-context.ts` 新增 `runtimeUserParts`，把用户消息拆成分段；`runtimeUserMessage` 改为拼接分段，输出不变。
- `src/chat/native.ts` 在已有的用户消息与系统提示词组装点上报记录，并把上报接到 Pi 的 RPC 执行路径。
- `src/chat/pi-rpc-extension.ts` 监听 `before_agent_start`、`context`、`before_provider_request`，经 `process.send` 发出 `input_record` 帧；`src/chat/pi-rpc.ts` 在父进程侧接收并交给执行器。上报不抛错，不影响模型请求。
- `src/chat/isolated.ts` 和 `src/chat/native-worker.ts` 增加 `inputs` 帧。
- `src/chat/store.ts` 增加追加写入和按键集分页读取，读取前校验 owner。
- `src/chat/manager.ts` 决定是否为这个 Run 记录；`src/server.ts` 用预览功能的可见范围接线。
- `web/developer-tools/` 增加「系统」「请求配置」两类行，用户行检查器增加「实际输入」页签，系统行有「正文」页签，请求配置有「工具」和「请求参数」页签。搜索覆盖系统提示词和分段正文。
- `CONTEXT.md` 新增词条「输入记录」，`README.md` 更新功能状态，`DESIGN.md` 数据表补一行。

### 上线验证发现的问题与修复

第一次部署后，同一 Session 的第 1 轮完整记录，第 2、3 轮没有任何输入记录，轨迹页也没有「系统」「请求配置」行。

定位：`server.ts` 的记录开关用 `UserAdmission.isAdmin(actor)`，它查的是本进程请求级的 `WeakSet`。后续 Turn 的 Run 由另一个执行实例或 Queue 用新构造的 actor 执行，该 actor 没进过本进程的请求授权，管理员判定为 false，开关关闭。把 `developer-tools-recording` 临时改为「所有人」后，下一轮立即完整记录，确认了根因；实验后恢复「仅管理员」。

修复：新增 `UserAdmission.isAdminUser(userId)`，读取存储里的用户角色；`server.ts` 的开关改用它。新增两类回归测试：真实隔离执行器在同一 Session 跑两轮，ChatManager 加真实存储和假执行器跑两个 Turn，均断言每个 Run 都上报并保存输入记录；另加一项测试覆盖「从未经过请求授权的新 actor 能读到存储角色」。

### 合入 main 时迁到 native RPC

审核期间 main 已把 Pi 的执行从 SDK 换成 native RPC，并删除了 SDK 执行文件。直接合并会让输入记录失效。

处理：合并 main，删除 SDK 相关文件和测试，把系统提示词、上下文和请求配置三类上报迁到 Pi RPC 扩展，经 `input_record` 帧回传执行器；`native.ts` 把上报回调传给 RPC 执行入口。本地两轮真实 Pi（RPC）测试断言每轮都有 `user_message`、`system_prompt:runtime_full`、`request_header:initial`。

### 界面

以下截图来自小流量预发环境的真实 Session，会话内容为本次验证的临时文本。

![轨迹页：同一 Session 两轮。每轮都有「系统」和「请求配置」行；第 2 轮的系统提示词标「与上一轮相同」。](shots/trace-two-turns.jpg)

轨迹页：同一 Session 两轮。每轮都有「系统」和「请求配置」行；第 2 轮的系统提示词标「与上一轮相同」。

![用户行的「实际输入」页签：第 2 轮模型收到的用户消息。](shots/user-input.jpg)

用户行的「实际输入」页签：第 2 轮模型收到的用户消息。

![请求配置行的「工具」页签：本轮可用工具。](shots/request-tools.jpg)

请求配置行的「工具」页签：本轮可用工具。

![功能开放页：「开发者工具 · 输入记录」是独立开关，默认仅管理员。](shots/preview-features.jpg)

功能开放页：「开发者工具 · 输入记录」是独立开关，默认仅管理员。

## 验证结果

| 检查 | 范围 | 结果 |
| --- | --- | --- |
| `npm run check` | lint 和本地 RDS 规范检查；本次无 DDL | 通过 |
| `npm test` | 928 个测试，893 通过，35 跳过，0 失败 | 通过 |
| 多轮回归 | 真实隔离执行器两轮、ChatManager 两个 Turn、新 actor 读取存储角色 | 通过 |
| 真实 Pi 记录核对 | persistent worker 加本地 provider，核对四类记录与 provider 实际收到的请求 | 通过 |
| 合入后的 RPC 两轮测试 | 真实 Pi（native RPC），每轮都上报 `user_message`、`system_prompt:runtime_full`、`request_header:initial` | 通过 |
| 存储测试 | 7000 字符多字节记录跨 chunk 往返、追加顺序、owner 隔离、Chat 读取不受影响 | 通过 |
| manager 测试 | 只有开启记录的用户保存、凭据脱敏、非法批次被丢弃且 Run 不受影响、其他用户 404 | 通过 |
| 界面核对 | 本地 harness 加 Playwright：三类新行、三个页签、变更行位置、搜索、390px 无横向滚动 | 通过 |
| `npm run build` | 服务端与 Web 构建 | 通过 |
| 小流量预发部署 | 两个实例为同一版本，健康检查返回 200，就绪检查无阻塞 | 通过 |
| 线上两轮 Session（RPC） | 两个 Run 都有 `user_message`、`system_prompt:runtime_full`、`request_header:initial`，读取接口返回两个 Run | 通过 |
| 线上读取接口 | 两个 Run 都返回三类记录，Turn 2 的记录在读取时还没写入的延迟已复核 | 通过 |
| 轨迹页显示 | 界面代码本轮未改；上一次部署已用真实 Session 核对 2 条「系统」行、2 条「请求配置」行和第 2 轮「与上一轮相同」 | 通过 |
| 预览功能可见性 | 管理员可见 `developer-tools-recording`，默认范围仅管理员 | 通过 |

真实 Pi 的核对结果：记录的系统提示词与 provider 收到的 `system` 逐字符一致（3,855 字符，provider 侧 3,972 字符，差额来自 Pi 的 provider 适配），`model`、`tools` 和其余请求参数逐项一致，`inputs` IPC 帧到达父进程。6 个工具的 `initial` 请求头为 3,674 字符。

合入后的线上核对结果：同一 Session 两轮，两个 Run 在数据库和 `GET /api/chat/sessions/:id/inputs` 都有 `user_message`、`system_prompt:runtime_full`、`request_header:initial`。读取接口在 Turn 结束瞬间可能只返回上一个 Run，稍后返回两个 Run，这是记录写入与终态写入的先后差异。

环境观察：小流量预发环境和同集群的另一个服务实例共用 Queue 与 MySQL。部署后第一次回测的 Session 被那个实例接管执行，那台实例不包含本次改动，所以没有输入记录；在预发实例上执行的 Session 记录完整。回测时要按执行实例区分。

证据限制：截图来自小流量预发环境的真实 Session，已裁掉会话侧栏。管理员范围之外的用户没有实测；Claude Code 和 Codex 的真实 Run 没有测过。

## 遗留事项

- Claude Code 和 Codex 没有真实 Run 的证据。两者只记录 Rook 追加的系统提示词和用户消息分段，代码路径成立，但没跑过真机。
- 记录只对 `developer-tools-recording` 范围内的用户开启，默认仅管理员。普通用户的范围未实测。
- 输入记录没有保留期或清理策略，存储会随 Run 数增长。
- 用户消息以 `/skill:` 开头时，记录的是用户原文，Pi 展开后的消息可能略有不同。
