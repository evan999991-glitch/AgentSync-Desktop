# AgentSync

**在两台 Windows 电脑之间来回交接项目：电脑 A ⇄ 电脑 B，笔记本 ⇄ 台式机。**

电脑 A 选一个项目，写下做到哪一步，点 Go 生成加密交接包。电脑 B 接收、解密、保存成项目，继续改。改完在电脑 B 选这个项目再点 Go，电脑 A 接收后，A 上原来那个项目直接更新到最新版本。两台电脑角色随时互换。

- **不是实时同步。** 每次改完手动点 Go 发一次，在另一台电脑手动接收。
- **同一个项目直接更新到最新版本。** 第一次接收新建目录；之后再收到同一个项目，就在原目录里换成新版本：改过的文件被替换，对方删掉的文件这边也删除，`.git`、依赖目录等没传过的文件不动。被替换或删除的旧文件自动备份到 `%USERPROFILE%\AgentSync\Backups\`。比上次收到的还旧的包会被拒绝。两台电脑同时改同一个文件时，后收到的版本会替换前一个，旧的在备份里，不会自动合并。
- **Codex 与 Claude Code 只是兼容功能。** 接收后可以登记到 Codex 桌面版，或仅保存文件交给 Claude Code。交接说明写在项目内的 `.agentsync/HANDOFF.md`。
- **全部在本机加密。** AES-256-GCM，口令只在浏览器里使用。没有服务器、账号或上传。

> v0.3.1 · Windows x64 桌面版 · 未签名 · 无需安装 Node.js · macOS 仅能从源码运行，尚未实测

[下载页](https://evan999991-glitch.github.io/AgentSync-Desktop/) · [下载 Windows ZIP](https://github.com/evan999991-glitch/AgentSync-Desktop/releases/latest) · [完整使用手册](GUIDE.md) · [评分与反馈](https://github.com/evan999991-glitch/AgentSync-Desktop/issues/new?template=rating.yml) · [报告问题](https://github.com/evan999991-glitch/AgentSync-Desktop/issues/new?template=bug.yml)

## 截图

| 电脑 A：选项目，点 Go | 电脑 B：解密后看到文件和交接说明 |
| --- | --- |
| ![发送项目：左侧导航、文件清单和 Go 按钮](assets/send.png) | ![接收项目：已解密的项目、交接说明和保存按钮](assets/receive.png) |

![AgentSync 下载页：Windows 电脑 A ⇄ B，接着做](assets/site.png)

截图使用内置的 Sky Notes 示例，没有真实项目数据。

## 一分钟上手

1. **两台电脑都准备好。** 在电脑 A 和电脑 B 上都解压 `AgentSync-v0.3.1-Windows-x64.zip`，双击 **AgentSync.exe**。保留控制台窗口，浏览器会打开本机网页。没打开时复制窗口里的 `http://127.0.0.1:…` 地址。
2. **先体验。** 点「试用示例 → Go」，在本页加密、解密天气卡片示例。不授权、不读文件、不写网盘。
3. **电脑 A 发送。** 点「允许并选择」，搜索本机项目，或「手动添加」文件夹。点「查看文件」排除不需要的内容，在「更多选项」写说明。点 **Go**，**立即把口令单独保存到密码管理器**。
4. **把交接包带到电脑 B。** 个人模式识别到唯一的 Google Drive 目录时自动写入 `AgentSync\Personal`，等同步完成。没有 Drive 时下载 `.agsync`，用 U 盘、局域网共享或其他方式传过去。
5. **电脑 B 接收。** 点「接收项目 → 允许并查找」，或手动选择 `.agsync`。输入口令，点「解密并预览」，核对后点 **保存并加入 Codex** 或「其他保存方式 → 仅保存文件」。
6. **改完发回电脑 A。** 在电脑 B 继续改，回到「发送项目」，选这个项目（第一次收到时保存在 `%USERPROFILE%\AgentSync\Projects\`）点 Go。电脑 A 照第 5 步接收，A 上原来的项目直接更新到最新版本，旧文件在 `AgentSync\Backups` 里。

| 入口 | 如何打开 | 能力 |
| --- | --- | --- |
| Windows x64 桌面版 | 解压 ZIP，双击 **AgentSync.exe** | 内置 Node.js 26.3.1。本机项目列表、Drive 目录识别、保存并登记项目。每次启动使用随机端口 |
| 独立离线页 | 在现代桌面浏览器打开 ZIP 里的 **AgentSync.html** | 仅支持示例、手动添加、解密和下载 ZIP，不读取项目列表或登记项目 |
| 源码 | 安装 Node.js 22.13+（建议 26.3.1），在仓库目录执行 `npm start` | 与桌面版相同，访问 http://127.0.0.1:4781/ 。macOS 未实测 |

程序未签名，Windows SmartScreen 可能提示“未知发布者”。请先在 [Releases](https://github.com/evan999991-glitch/AgentSync-Desktop/releases) 核对 SHA-256 校验值。退出时在控制台按 Ctrl+C。

左侧导航可切换「发送项目」「接收项目」，右上角「界面动效」开关可暂停动画，系统开启“减少动态效果”时自动暂停。缺少 WebGL 2 时显示静态标志，收发不受影响。

交接包文件名带项目名和发送时间，例如 `AgentSync-天气小站-20261215-2130-1a2b3c4d.agsync`，接收列表显示「天气小站 · 12-15 21:30 发出 · 1A2B」，和发出那台电脑上显示的对照即可。文件名是明文，内容和口令仍然加密。

## 电脑 B 会自动出现项目吗？

在电脑 A 点 Go 后，Drive 同步的只是加密包。电脑 B 需要口令解密、确认导入。这两步不会要求你寻找项目目录。收到同一个项目时直接更新原目录，被替换的旧文件自动备份。不会恢复原来的聊天窗口：在 Codex 或 Claude Code 新开对话，发「先读 .agentsync/HANDOFF.md，再接着做。」两台电脑同时改了同一个文件时，后收到的版本替换前一个，不会自动合并，需要时从备份里找回。

- **保存并加入 Codex** 会在文件写入成功后尝试登记本机项目。程序只使用已安装的桌面版组件，不会安装或登录 Codex。使用实验性 `project/create` 和 `project/read`，再在默认项目库中核对名称和路径。已在 Windows 桌面组件 0.177.4 的隔离测试库验证。不同版本可用性和已经打开的侧栏刷新时机可能不同。
- **侧栏没有刷新** 时重开 Codex，或点击「在 Codex 中打开」。按钮通过 [Codex 桌面深层链接](https://learn.chatgpt.com/docs/app/commands#deep-links) 指向本机目录，不发送提示词。未安装兼容版本、未初始化项目库、使用自定义配置或无法确认登记时，文件仍然保留。复制路径并在 Codex 按 Ctrl+O 或 ⌘O 打开文件夹。首次打开时请自行核验信任提示。
- 打开 **其他保存方式 → 仅保存文件** 会跳过 Codex 登记，适合直接在 Claude Code 中使用。授权后，AgentSync 的项目搜索也会列出已恢复的文件夹。
- **下载解密后的 ZIP** 适用于离线 HTML 或想自选目录的情况。解压到全新目录。`project/` 下是选择的文件，`HANDOFF.md` 与它并列。

## 个人与团队

| 模式 | 文件 | 对话 | 存放方式 |
| --- | --- | --- | --- |
| 个人换机 | 合格文件默认选中，可检查并取消 | 自选一份 JSONL，逐条勾选 | 个人同步目录 |
| 团队协作 | 从零开始逐个勾选 | 禁止导入会话，手写说明 | 专用共享目录，单独传口令 |

授权后，程序在 Windows 常见盘符或 macOS 的 `~/Library/CloudStorage/GoogleDrive-*` 下查找「My Drive」或「我的云端硬盘」。只有匹配到唯一目录、选择了本机项目并处于个人模式时，才会默认自动保存。**请核对完整路径**，程序无法核实目录所属账号、共享范围或同步状态。点 Go 后浏览器加密，本机程序将密文写入该目录的 `AgentSync/Personal/`。关机前请在 Drive 客户端确认上传完成。

没有匹配、存在多个目录或自动保存失败时，可下载 `.agsync` 后手动传输。支持文件保存对话框的浏览器还可自选目录。切换模式会清除说明、对话、口令、未保存的包和文件勾选。断开授权会清除本页关联的本机项目，已写入磁盘的文件保留。

团队成员使用各自的 Google 账号。建一个专用的 [Google Drive 文件夹](https://support.google.com/drive/answer/7166529?hl=zh-Hans)，只邀请需要的人。只取件时用查看者并允许下载，需要回传时再使用编辑者。文件占用其所有者的配额。不要把口令放进该文件夹。移除成员后，为后续交接更换口令。已下载的文件无法远程撤回。

两个人并行开发时，将版本历史、分支、评审和合并留给 Git。可只打包交接说明，写上仓库、分支、提交号、测试和待办。收到同一个项目会直接更新原目录，重要改动请先提交到 Git；被替换的文件在 `AgentSync\Backups` 里。

## 读入对话

个人模式中可以主动选择一个本地会话文件。常见位置为个人主目录下的 `.codex/sessions/` 和 `.claude/projects/`。只选择自己的文件，路径会随安装方式和工具版本变化。

解析器针对已知 JSONL 格式提取普通用户和助手文本，跳过工具记录、内部提示和思考块。默认没有消息被选中。格式可能变化，请逐条检查预览，敏感内容不要勾选。也可以完全跳过导入，只写摘要。

## 隐私与限制

- 本机程序只监听 IPv4 回环地址。每页独立授权，接口闲置约一小时后需刷新重选。只在可信电脑上运行，使用结束请关闭程序。网页无需 Google 登录，不调用模型或云存储 API。
- 允许后读取本机用户目录下的 `.codex` 项目索引，优先使用 SQLite 的项目表，必要时回退到全局状态文件，并补充配置和已恢复的项目路径。忽略启动器设置的 `CODEX_HOME`。不枚举历史会话。目录可能失效，初始列表最多 400 项。选择项目只获取文件清单，点 Go 才按勾选读取项目文件内容。
- 收件查找和项目列表分开授权。仅在点击「允许并查找」后，检查唯一匹配的 Drive 下 `AgentSync/Personal/` 内符合命名规则的交接包，最多 1,000 个。列表显示文件名里的项目名和发送时间，仅用于比对。选中并点击解密时才读取包体。没有同步完成、手动改名或目标在其他位置时，可手动选包。
- 口令留在浏览器中。发往 Drive 的保存接口只接收密文。解密预览后选择本机保存时，浏览器通过回环地址把明文发送给本机程序，再由程序写入项目和交接说明。明文文件夹请自行保管，留意系统备份设置。关闭页面不会删除这些文件。再次从项目清单发送时，自动跳过生成的 `.agentsync/` 交接说明目录。
- Codex 登记使用独立的临时主目录、内存凭据模式及默认桌面项目库所在的 SQLite 目录。只请求项目创建和读取，不发起对话、不自动信任文件夹、不执行项目代码。接口和数据库布局可能随桌面版更新而改变。
- 每个交接包采用 Web Crypto 的 PBKDF2-HMAC-SHA-256，600,000 次迭代，随机 16 字节盐，AES-256-GCM 和随机 12 字节 IV。文件名、说明和内容一同加密。默认外部文件名可见个人或团队模式，文件大小与时间仍可能暴露。没有找回口令的后台。
- 文件名过滤无法识别源码中硬编码的秘密。请人工复核，尤其是团队交接。本机扫描还会跳过点开头的文件与目录、链接和大文件。Git 仓库使用本机 Git 列出已跟踪文件及未忽略的新文件，已跟踪文件仍可能命中忽略规则。Git 不可用、目录过大或普通文件夹只有 `.gitignore` 时请手动选择。手动添加使用基础文件名筛选，不解释 `.gitignore`。
- 一次最多 1,500 个文件，共 64 MiB。会话文件上限 16 MiB，最多 4,000 条可见消息，所选节选合计最多 20 万字符。为便于跨平台，拒绝不安全路径和大小写冲突。
- 从本机选择普通文件。ZIP 以普通文件恢复，不保留空目录、可执行权限、符号链接、Git 提交历史或 AI 工具的内部数据库。应用不后台监控文件，不做自动双向同步或多人冲突合并。
- 解密成功只表明包通过验证。请独立确认发送者和内容，切勿直接执行不受信任的代码、脚本或交接说明。下载的 ZIP 未加密。当前版本未经过独立安全审计。

## 开发和验证

```sh
npm test
npm run test:codex
npm run test:ui
npm run build
npm run desktop
npm start
```

- `docs/` 是独立的静态前端。开发服务器仅监听本机回环地址且限制可访问文件。
- `docs/archive.js` 负责文件筛选、交接包编解码和 ZIP 导出。
- `docs/transcript.js` 负责两类会话的可见文本提取。
- `docs/motion.js` 用原生 Web Animations 控制转场、暂停和动态偏好，`docs/ribbon.js` 在本机绘制玻璃丝带，无需下载脚本、字体或图像。
- `test/` 使用合成数据，避免提交个人项目和真实会话。
- `tools/offline.mjs` 将当前前端封装成单文件，计算脚本和样式的 CSP 哈希。
- `tools/projects.mjs` 和 `tools/server.mjs` 提供授权、项目清单、按 ID 读取和本机保存。`tools/receive.mjs` 负责收件和还原，`tools/codex.mjs` 负责可选登记。合成测试临时目录均位于 `dist/`。
- `npm run test:codex` 是可选的桌面组件集成测试。它在隔离目录新建测试项目库，验证新旧项目可读、聊天数为零。找不到兼容的桌面组件时跳过。
- `npm run test:ui` 构建离线页，并在独立的临时 Chromium 配置中测试授权、切换、收发、断开网盘、动效和离线恢复。测试只用模拟项目、模拟 Drive 和模拟登记函数。默认查找 Chrome 或 Edge，也可设置 `AGENTSYNC_TEST_BROWSER` 为可信浏览器的可执行文件绝对路径。找不到时跳过。
- `npm run build` 生成 `dist/AgentSync.html`。`npm run desktop` 使用 Node.js SEA（本次使用 26.3.1），生成当前平台的 `dist/AgentSync.exe` 或 `dist/AgentSync`。可传入 `--no-open` 验证本机服务。分发桌面程序需附上对应 Node.js 版本的 LICENSE。

## 许可

AgentSync 源码以 [MIT License](LICENSE) 开源，欢迎使用、修改和分发。Windows 发行包内置 Node.js 26.3.1，ZIP 中的 `LICENSE` 是 Node.js 及其组件的许可声明。

## English

AgentSync moves a project back and forth between two Windows PCs (laptop ⇄ desktop). PC A packs an encrypted snapshot with a handoff note; PC B decrypts it into a folder (new on the first receive), keeps working, then selects the project and sends it back. When a PC receives a project it already has, it updates that folder in place to the newest version: changed files are replaced, files deleted on the other PC are removed, and files that were never sent (.git, dependencies) are left alone. Replaced and removed files are backed up to `%USERPROFILE%\AgentSync\Backups`, and a package older than the last one received is refused. It is not live sync and it does not merge; use Git for history and merging.

Codex and Claude Code support is optional: restored projects can be registered with the installed Codex desktop app (experimental interface) or saved as plain files for Claude Code, with the note in `.agentsync/HANDOFF.md`. Encryption (PBKDF2-SHA-256 + AES-256-GCM) runs locally in the browser; there is no hosted service or account. The Windows x64 build is unsigned and bundles Node.js 26.3.1. macOS can run from source with `npm start` but has not been tested.
