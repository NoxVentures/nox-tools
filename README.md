# Nox Tools

独立的本地钱包工具壳。目前只有最小脚手架，工具（导入、分发、批量交易、CT Swap）尚未迁入。

## 开发

需要 Node 20 与 pnpm 10。

```bash
pnpm install
pnpm dev               # 本地开发服务器
pnpm run lint          # ESLint
pnpm run build         # tsc -b && vite build，产出 dist/
pnpm exec playwright install chromium
pnpm run test:e2e      # 在 dist/ 上跑视口冒烟（先 build）
```

冒烟测试在 `127.0.0.1` 随机端口提供 `dist/`，拦截所有外部请求，覆盖 390 / 768 / 1023 / 1024 px × 深色 / 浅色。设置 `SMOKE_SCREENSHOT_DIR` 可保存截图。

## 桌面门槛

- 视口宽度 ≥ 1024 CSS px 才挂载工具外壳（侧栏 212px、顶栏 48px）。
- ≤ 1023 px 只显示「请在桌面端操作」，不挂载任何工具或控件。
- 禁用态统一为不透明度 0.5、`cursor: not-allowed`；焦点为 2px `--accent` 描边。

## 设计 token

`src/style/tokens.css` 原样拷贝自 `NoxVentures/sso` `packages/ui-tokens/tokens.css`：

- 来源提交：`b863aca1c89496c17e73d6845d2c3badf2406617`（含 `color.light.flat`）
- sha256：`51ec38c6622cd94ec8e7abe4cf64f039f8e9a92251538dfc6b56824ad4e8a8b3`

不要手改其中的色值；需要更新时从 sso 重新拷贝并更新上面的记录。

## 部署与安全

- 本仓不部署。域名与部署留待负责人在后续任务指定。
- 本仓是公开仓库，不含任何凭据、私钥或助记词；不要提交 `.env` 或任何密钥。
- 不接入登录 / SSO，不调用后端。

## 后续约定

- 工具迁入任务为 NV-205～208。
- 本地存储键统一使用 `nox-tools.*` 前缀（目前仅 `nox-tools.theme`、`nox-tools.sidebar-collapsed`）；不读取其他站点的存储键。
- `wagmi` / `viem` 已列入依赖但尚未初始化。以后如初始化 MetaMask SDK，必须设置 `enableAnalytics: false`。
