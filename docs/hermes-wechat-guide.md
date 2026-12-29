# Hermes 微信私人秘书接入指南（可选扩展）

> Personal AI Secretary 的核心工作台完全独立运行。如果你希望随时随地在**微信**里问「我今天还有什么没做完」「帮我把明天下午3点开会写进日历」「刚咖啡花了22」「帮我看看这个 B 站/GitHub 链接讲了啥」，可以按本指南挂载 [Hermes Agent](https://github.com/NousResearch/hermes-agent) 并接入内置的 **14 个 `personal-core` MCP 工具**。

---

## 一、准备步骤（约 3 分钟）

### 1. 确保本机 Personal Core 已启动
```bash
./install.sh
curl -s http://127.0.0.1:47321/health
```
并在 `http://127.0.0.1:47321/review` 的「设置」页填好你的 DeepSeek API Key（默认锁定高性价比模型 `deepseek-flash`）。

### 2. 复制工作协议模板 & 配置 Hermes MCP
1. 复制通用协议到 Hermes 技能目录：
   ```bash
   mkdir -p ~/.hermes/skills/personal-secretary
   cp templates/hermes/personal-secretary/SKILL.md ~/.hermes/skills/personal-secretary/SKILL.md
   ```
   （可按自己的 Apple 日历名称调整其中的分类映射）
2. 参考 [templates/hermes/config.example.yaml](../templates/hermes/config.example.yaml)，将 `personal-core` MCP 服务器写入 `~/.hermes/config.yaml`，并把 `DEEPSEEK_API_KEY` 写入 `~/.hermes/.env`（权限 `chmod 600`）。
3. **安全建议**：在微信通道中保持 `terminal` / `file` 等宿主机高危工具关闭，只开放 `personal-core` 的 14 个安全工具。
4. 验证 MCP 连接：
   ```bash
   hermes mcp test personal-core
   ```
   正常应显示 **14 / 14 tools discovered**。

### 3. 扫码接入微信（iLink Bot API）
```bash
hermes gateway setup
```
- 平台列表选 **`Weixin`**（长轮询，无需公网 IP）；
- 手机微信扫码确认；
- 访问策略保持 **`pairing`（私聊配对模式）**、群聊关闭（`WEIXIN_GROUP_POLICY=disabled`）。

启动网关并配对本人微信号：
```bash
hermes gateway start
# 在微信里给机器人发一句「你好」，拿到 8 位配对码后执行：
hermes pairing approve weixin <你的配对码>
```

---

## 二、内置 14 个 MCP 工具一览

| 分类 | 工具名 | 用途 |
| :--- | :--- | :--- |
| **只读查询** | `get_today_brief` / `get_pending_todos` / `get_inbox_summary` | 今日日程、净空闲 vs 待办总耗时、晚间待审条数 |
| **财务分析** | `get_finance_summary` / `get_weekly_finance_report` | 本地账单汇总、环比点评与订阅续费预警 |
| **直通指令（可撤销）** | `add_direct_todo` / `add_direct_calendar` / `add_direct_expense` / `complete_todo` / `undo_last_action` | 微信口头加待办、写日历、随手记账、划掉任务、说「撤销」秒回滚 |
| **晚间审核入箱** | `queue_for_review` | 转发截图/群聊/长通知先过本机 L0/L1 隐私安检再进晚审台 |
| **网页监控 & 链接读懂** | `list_watchers` / `create_watcher` / `check_watchers_now` / `read_social_link` | 0 Token 网页盯盘（支持 Scrapling）、只读提取 B 站/小红书/YouTube/GitHub 等公开链接正文 |

---

## 三、微信高频用法示例

- **查安排**：`我今天忙不忙？扣掉日历还剩多久空闲？`
- **直通指令**：`明天下午3点提醒我交周报，预计45分钟` / `今晚7点到8点半在301开组会，放工作日历` / `刚咖啡花了22` / `撤销`
- **丢截图/长通知**：直接转发给机器人 → 自动送入晚间审核台，高敏内容触发 L0 本地隔离
- **定时早报/晚审**：`每天早上 8:30 调用 get_today_brief 发今日早报`；`每天 21:00 调用 get_inbox_summary，仅当待审 > 0 时提醒我`
