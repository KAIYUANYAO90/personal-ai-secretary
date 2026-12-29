# iPhone 局域网直连快捷指令（备选方案）

> 推荐使用 [iPhone iCloud 离线队列方案](./iphone-icloud-shortcut.md)（Mac 关机或出门用 5G 也能稳稳排队）。若你希望在同一局域网内即时推送纯文本 OCR 结果，可参考以下配置。

## 快捷指令步骤

1. **截屏**（全屏幕）；
2. **从图像中提取文本**；
3. **URL**：填写 `http://<YOUR_MAC_LAN_IP>:47321/v1/capture`（将 `<YOUR_MAC_LAN_IP>` 替换为你 Mac 的局域网 IP 或 Tailscale 内网 IP）；
4. **获取 URL 内容**：
   - 方法：`POST`
   - 请求头：
     - `Authorization`: `Bearer <你的本机随机令牌>`（见本机 `config/local.json`，切勿公开分享）
     - `Content-Type`: `text/plain`
   - 请求体：选择「文件」，来源为第 2 步提取出的文本变量。

## 安全提示

- 仅在受信任的家庭 Wi-Fi 或 Tailscale / WireGuard 私网内使用，**切勿将 `47321` 端口映射到公网**。
- 如需轮换访问令牌：
  ```bash
  npm run token:rotate -- --copy-token
  ```
  然后重启网关并在快捷指令中更新 `Authorization` 值。
