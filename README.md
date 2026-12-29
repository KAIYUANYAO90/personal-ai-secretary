# Personal AI Secretary · 个人本地优先 AI 秘书

> **零 npm 第三方依赖 · 本机隐私安检门（L0 硬熔断 + L1 可逆脱敏）· Apple 生态深度联动 · 可选微信私人秘书**

[English README](./README.en.md) · [安全与隐私架构](./SECURITY.md) · [iPhone 离线截图方案](./docs/iphone-icloud-shortcut.md) · [微信 Hermes 接入指南](./docs/hermes-wechat-guide.md)

![Personal AI Secretary Architecture](./docs/architecture.svg)

---

## 为什么做这个项目？

市面上大多数个人 AI Agent 要么过于笨重（动辄依赖几十个 Docker 容器并开放高危宿主机权限），要么把所有截图、账单、聊天记录直接原样上传云端大模型。

**Personal AI Secretary** 是一套专为 **macOS + iPhone + 中文日常场景** 设计的本地优先（Local-First）私人秘书系统：
- **白天手机随手截屏，晚上打开电脑 1 分钟批复**：iPhone 快捷指令离线写入 iCloud 队列 → Mac 开机自动离线 Vision OCR 提字 → 经本机隐私安检门后交给高性价比模型（默认 `deepseek-flash`）做初步整理 → 人类一键确认并沉淀成越用越准的本地记忆。
- **真正懂「时间紧迫度」的主动秘书**：读取 Apple 日历空档 + 为每条待办估算耗时，实时算出「今日净空闲 vs 待办总耗时」，在快做不完之前提前催办。
- **纯本地个人财务总管**：支持支付宝、微信支付、银行导出的 CSV / XLSX 账单自动去重与跨平台对账；原始账单明细永远留在本地 SQLite，周报点评只向云端发送汇总后的脱敏统计。
- **0 Token 网页监控 + 公开链接只读预取**：定时监控价格/关键词/页面变动不花一分大模型 Token；支持原生 `fetch` 与可选 [Scrapling](https://github.com/D4Vinci/Scrapling) 无头浏览器引擎，以及可选 [Agent Reach](https://github.com/Panniantong/Agent-Reach) 读取 B 站、小红书、YouTube、GitHub 等公开链接。
- **随时随地的微信私人秘书（可选）**：通过 [Hermes Agent](https://github.com/NousResearch/hermes-agent) 挂载 14 个受审 MCP 工具，在微信里直接问日程、加待办、写日历、随手记账、说「撤销」秒回滚，且无需开放宿主机 `terminal` / `file` 权限。

---

## 核心架构与隐私分级

| 隐私层级 | 处理策略 | 典型内容 |
| :--- | :--- | :--- |
| **L0 绝对隔离（硬熔断）** | **严禁上传云端**，本机直接拦截并标记，留待你在电脑本地处理 | 身份证号、银行卡 + 密码 / CVV（含跨行识别）、API Key、私钥 |
| **L1 可逆脱敏** | 发送云端前自动替换为占位符（`[PHONE_1]` / `[ADDR_1]`），返回后本机精准还原 | 手机号、邮箱、家庭住址、银行卡号、自定义隐私词库 |
| **L2 汇总脱敏** | 原始记录永久留在本地 `data/agent.sqlite`，只传品类与金额汇总 | 支付宝 / 微信 / 银行导出账单与每周财务点评 |
| **L3 公开只读** | 强制 DNS SSRF 校验（拦截内网与回环地址，手动 3 跳重定向校验，2 MB 限流） | 网页盯盘目标、公开社区/视频链接只读摘要 |

---

## 快速开始（macOS，约 2 分钟）

### 环境要求
- **macOS**（Apple Silicon 或 Intel，用于 Apple Vision OCR、EventKit 日历与提醒事项）
- **Node.js >= 24**（使用内置 `node:sqlite`，**零 `npm install` 第三方依赖**）
- **Xcode Command Line Tools**（`xcode-select --install`，用于编译原生 Swift 助手）
- 一个 **DeepSeek API Key**（默认使用高性价比模型 `deepseek-flash`）

### 一键安装
```bash
git clone https://github.com/KAIYUANYAO90/personal-ai-secretary.git
cd personal-ai-secretary
./install.sh
```

`install.sh` 会自动完成：
1. 编译 3 个原生 macOS Swift 助手（`reminders-helper`、`calendar-helper`、`vision-ocr`）；
2. 生成随机访问令牌的本机配置 `config/local.json`（权限 `600`，绝不打印明文令牌）；
3. 运行全部 35 项单元与安全回归测试；
4. 安装开机自启 `LaunchAgent` 并自动打开本地工作台 **`http://127.0.0.1:47321/review`**。

> 如只想本地调试、不装开机自启，可运行 `./install.sh --no-launch-agent`，然后执行 `npm start`。

### 初次使用 3 步走
1. 打开工作台 `http://127.0.0.1:47321/review` → 进入「设置」页填入 DeepSeek API Key；
2. 首次写入日历/提醒事项时，按 macOS 弹窗授予日历与提醒事项权限；
3. 按 [iPhone 离线截图快捷指令指南](./docs/iphone-icloud-shortcut.md) 配好 2 步快捷指令，手机随手截屏即可自动同步到晚间审核台。

---

## 工作台功能一览

- **今日总览**：Apple 日历日程 + 待办清单（带预计耗时）+ 实时净空闲测算 + 快速添加日程/待办 + 6 秒可撤销操作提示
- **晚间审核台**：高置信度卡片默认折叠为单行，支持快捷键 `J/K` 切换、`Enter` 确认、`E` 展开编辑、`I` 忽略、`Esc` 取消；每次修正自动沉淀到本机 Markdown 规则与实体记忆
- **记账与对账**：拖拽导入支付宝 / 微信 / 银行 CSV 或 XLSX 账单，自动 UTC 标准化去重，支持手动记账、预算进度与 AI 周报点评
- **网页盯盘**：0 Token 监控价格下降、关键词出现/消失或内容变更；可选切换原生 Fetch / Scrapling TLS / Scrapling 无头浏览器
- **记忆与隐私设置**：可视化维护 L1 敏感词库、实体映射、分类规则、早报/晚审时间与模型配置

---

## 可选生态扩展

核心工作台开箱即用，以下扩展完全独立、按需启用：

1. **微信私人秘书（Hermes Agent + 14 MCP Tools）**：详见 [docs/hermes-wechat-guide.md](./docs/hermes-wechat-guide.md) 与 [templates/hermes/](./templates/hermes/)。
2. **动态网页 / 反爬监控增强（Scrapling）**：安装到独立 Python 虚拟环境 `~/.local/venvs/personal-agent-scrapling` 后，工作台自动解锁 `scrapling_get` 与 `scrapling_fetch` 引擎。
3. **多平台链接只读提取（Agent Reach）**：安装 `agent-reach` 至 `~/.local/bin/agent-reach` 后，截图或微信转发里附带 B 站、小红书、YouTube、GitHub、V2EX、小宇宙、Reddit 等链接时会自动预取真实标题与正文。

---

## 常用命令与卸载

```bash
npm test                     # 运行全部 35 项测试（含安全/隐私/对账回归）
npm run smoke                # 冒烟检查本机网关状态
npm run token:rotate         # 轮换快捷指令访问令牌
./uninstall.sh               # 卸载开机自启服务（默认保留你的 config/ 与 data/）
```

---

## 开源协议

基于 [MIT License](./LICENSE) 开源。请勿在任何提交中附带本机 `config/local.json`、`data/` 或个人账单/截图文件。
