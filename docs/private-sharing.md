# Lemon Pages 私有访问与单页限时分享

## 目标与边界

一个管理密码；未认证请求绝不返回私人 HTML、静态文件、索引或 API 数据。分享只针对 Catalog 登记的一篇报告的一个版本，不允许首页、目录、聚合、搜索或历史列表。持有有效分享链接的访客只获取版本绑定的静态页面和明确引用的必要图片；分享不继承管理权限。用户可创建多个链接、设定 TTL（1h/24h/7d/30d，自定义 1 分钟至 30 天）、复制/原生分享、查看及撤销。

## 架构

- 一个 Worker 绑定两个明确 host：pages.lemonyhn.top（管理）与 share.lemonyhn.top（分享）。未知 host、非 HTTPS 一律拒绝；workers.dev、preview_urls 关闭；assets.run_worker_first=true，html_handling=none。管理 host 通过密码和签名 host-only Cookie，先鉴权再访问 ASSETS。密码不入仓库或 URL，后台 Secret AUTH_KEY（随机 32 字节）仅用于签名，不是另一个用户密码。会话 30 天；签名绑定密码，改密码使旧 Cookie 失效。退出清除当前浏览器 Cookie；不宣称撤销复制的 Cookie。登录及失败的机器认证使用 Cloudflare rate-limit binding（近似、按节点/IP 限速），状态变更 POST 检查精确 Origin。
- build.py 从 .to-pages/catalog.json 与 public 中的真实文件生成 Worker 私有 manifest（不在 public）；只接受 reports 下已登记版本，拒绝共享首页、其他 HTML 和跨报告资源；图片候选限版本目录内安全类型，嵌套报告排除。每个文件固定 SHA-256，创建分享时核对同一 Worker 部署版本的字节。
- 分享时用 HTMLRewriter 移除脚本、表单、嵌入页面、管理返回链接、非片段链接及外部资源；保留正文、内联样式、工程图和已明确引用的本地图片（包括 SVG）。只授权实际引用图片，不复制整个目录、不共享源码或其他 HTML。独立 host + CSP sandbox（无 allow-scripts / allow-same-origin）、无外部网络加载、no-store、no-referrer、noindex、nosniff。依赖脚本、外部样式、视频、srcset-only、CSS 复杂资源的报告以静态阅读为边界；不能保证交互等价，不静默声称完整复刻。默认分享准备失败时，在签发前依次尝试隔离 JavaScript（已登记单 HTML、≤512 KiB）和降级静态（移除缺失或越界图片，保留正文及可用图片，显示降级标识）。只插入一个授权记录；认证、版本校验及签发结果不明确时不重试。旧 renderVersion 的内容与校验不变。分享前提醒 owner 此快照是静态版。新分享页顶部由 Worker 生成唯一的「原始报告（需要密码）」跨域链接，指向当前报告原始 URL，不携带分享 token、密码或 Cookie，不开放首页或其他报告。记录 renderVersion 固定静态化版本，已有旧版分享继续使用原来的渲染逻辑，避免因页头更新导致摘要不匹配。
- Workers Free 支持的 SQLite Durable Object（ShareRegistry），通过 Wrangler `new_sqlite_classes` 自动创建，不依赖 R2、D1、KV 或付费升级。随机 128-bit share id + HMAC 签名作为 capability，仅保存授权元数据、原 HTML 与引用图片摘要，不复制报告字节。每次读取验证签名、有效期、撤销、当前 manifest 和所读取资源的 SHA-256；HTML 重新静态化且必须匹配创建时摘要。覆盖报告或其引用图片时旧链接整体失效，其他报告更新不影响；不承诺覆盖后仍保留独立旧快照。SQLite 强一致撤销，已下载的内容无法收回。32 天后 alarm 清理授权元数据。免费额度用尽时失败关闭，不自动升级套餐。
- 管理端报告工具栏由 Worker 注入，不改旧报告文件；固定 URL 进入响应式分享面板，手机底部样式、桌面居中、原生 navigator.share / clipboard fallback。首页仅分享管理和退出入口，不显示分享按钮。无 JS 的分享表单可提交并查看链接；管理操作要求登录。报告深链登录后返回原 URL。iPhone 17 Safari 作为真机验收；CI 用 WebKit 402×874 近似视口，不等于真机认证。
- 发布核验：to-pages 配置 private_password_env 或 private_password_file（chmod 600），HTTPS Basic Authorization，禁止重定向。Worker 只为正确机器密码的 GET/HEAD 返回未注入的原资产，保持原 byte verification；普通 Cookie 请求显示工具栏。新增仅供 to-pages 发布使用的 `POST /__lp/publish-share`，使用同一 owner 密码、显式机器请求头和实际已发布 HTML 的 SHA-256，只为登记的单篇报告版本创建固定 24 小时链接；不开放其他管理 API，不发放浏览器 Cookie，不接受浏览器 Origin/Cookie，不发送凭据到分享域。分享端仍使用原有版本隔离、到期及撤销逻辑。现有公共站点配置仍兼容。

## 部署门槛

本分支不自动部署。GitHub 当前公开，先设置 Private 并核对 fork、镜像、历史公开副本风险；此前已下载的副本不能撤回。不创建 R2 bucket；SQLite Durable Object 由部署迁移自动创建。管理员配置 OWNER_PASSWORD（至少 16 字符，建议随机）和 AUTH_KEY（64 hex 字符）、绑定两个 custom domain、启用 Worker 部署且禁用旧静态部署与所有备用入口。不要将密码贴到聊天、Git 或日志。配置 Workers Builds 执行 python3 worker/build.py（Wrangler build.command 亦会运行），确认实际账户为 Workers Free、迁移和限速资源正常。生产启用前用无痕窗口及 curl 验证所有 host、报告、资源、索引及旧版本访问均拒绝；通过管理认证后做原文核验，真实创建、撤销链接后复测；iPhone 17 真机完成登录、分享、复制与撤销。未完成这些不能宣称已私有。

## 运行时故障定位

无痕访问管理域名应返回密码登录页（HTTP 401），而不是 503。部署成功不代表 Secret 已配置。若返回 `LP_CONFIG`，响应与 console.error 只列固定的缺失字段/格式错误码，不包含值、请求 URL、密码长度实值或分享 token。按实际错误修复运行时配置再部署：

- `OWNER_PASSWORD_MISSING` / `OWNER_PASSWORD_LENGTH`：设置 Worker Secret，16–512 字符。
- `AUTH_KEY_MISSING` / `AUTH_KEY_FORMAT`：设置 Worker Secret，64 个小写十六进制字符（`openssl rand -hex 32`），不含空白；已使用的有效密钥不要随意轮换。
- 其他 `*_MISSING` / `HOST_CONFLICT`：核对 wrangler.toml 和当前部署的绑定/域名配置。
- `LP_RUNTIME`：配置检查已通过，但执行异常；查看实际请求对应的 Worker 运行日志与平台错误。不要通过公开报告或取消鉴权绕过故障。

## 验收

合成资料覆盖：未登录/错密码/正确密码/轮换/原始路径/静态绕过/未知 host/Origin/机器核验/禁止分享首页/非登记报告/单页资源白名单/篡改 token/路径编码/多链接/撤销/过期/版本内容绑定；WebKit 覆盖 iPhone 尺寸、登录、分享管理、接收者页面。实际站点只在本地或经过授权的环境验证，不把报告内容、索引或 token 写入公开 CI artifact。
