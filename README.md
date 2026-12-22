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

## 容器

`Dockerfile` 构建静态文件并由 nginx（`nginx.conf`，容器端口 80）提供。HTTPS 由前面的代理处理。

```bash
docker build -t nox-tools .
docker run --rm -p 8080:80 nox-tools    # http://127.0.0.1:8080
```

可选构建变量用 `--build-arg` 传入，不设置也能正常使用：

| 变量 | 作用 |
| --- | --- |
| `VITE_NOX_HUB_URL` | 产品栏「返回 Hub」链接 |
| `VITE_NOX_PRODUCT_LINKS` | 产品栏链接，JSON：`{"terminal":"https://…"}` |
| `VITE_NOX_RPC_URLS` | 各链默认 RPC，JSON：`{"56":"https://…"}` |
| `VITE_NOX_BATCHTRADE_TOKEN` | 批量交易预填的子币地址 |

**这些值会写进公开的 JS 文件，任何访问者都能看到。不要放密钥或带 key 的 RPC 地址。** Dokku 上用 `docker-options:add <应用> build '--build-arg 变量=值'` 设置，改动后须重新构建。

CI 的 `container` 任务会构建并启动容器，用 `e2e/container.mjs` 检查路由、404、文件类型、缓存和响应头，再对容器跑全部页面测试。修改响应头时，`nginx.conf` 和 `e2e/container.mjs` 要一起改；`add_header` 只写在 `server` 一级。

## 部署与安全

- 部署方式由负责人确定（NV-257），部署须单独授权；合并到 `main` 不会自动部署。

- 本仓是公开仓库，不含任何凭据、私钥或助记词；不要提交 `.env` 或任何密钥。
- 不接入登录 / SSO，不调用后端。

## 后续约定

- 工具迁入任务为 NV-205～208。
- 本地存储键统一使用 `nox-tools.*` 前缀（目前仅 `nox-tools.theme`、`nox-tools.sidebar-collapsed`）；不读取其他站点的存储键。
- `wagmi` / `viem` 已列入依赖但尚未初始化。以后如初始化 MetaMask SDK，必须设置 `enableAnalytics: false`。
