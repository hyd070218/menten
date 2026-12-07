# 交接说明（给下一个对话）

这份文档记录声序目前的状态、工作约定和还没定下来的事，方便在新对话里接着做。新对话开头说一句「先读 docs/HANDOFF.md，再接着做」即可。

## 现状

- 当前版本 **5.1.1**（2026-12-06），代码都在分支 `claude/gifted-curie-0i8mat`（目前 GitHub 上唯一的分支）。
- 用户说 5.0.2 起功能已完整；5.1.0 加了手把手使用指引、「关于与帮助」（F1）、动画；5.1.1 修了「设置这个角色的语速」（每个角色可以有自己的语速 / 音调 / 音量），图标换成应用内的橙色声波标志。
- 只有 Windows 真机才能验证的部分从没在 Windows 上测过：窗口大小记忆、Windows 保存 / 打开对话框、新图标的实际显示。要请用户在 Windows 上试。

## 代码结构

| 位置 | 内容 |
| --- | --- |
| `src/web/` | 界面（原生 ES 模块），`scripts/build-web.mjs` 用 esbuild 打包到 `dist/web` |
| `src/web/tour.js`、`src/web/guide.js` | 指引引擎、快速上手和 6 个专题指引、关于与帮助的四页（指引 / 手册 / 快捷键 / 关于） |
| `src/shared/` | 前后端共用：工程格式（`project.js`，含 `roleTone`）、稿件识别、编辑操作 |
| `src/windows/` | Node 后端：在线语音（Edge 免费通道）、离线 eSpeak、导出、HTTP 服务 |
| `launcher/` | Go 写的 WebView2 启动器（窗口图标用 EXE 资源里的 ID 1） |
| `scripts/` | 打包：`build-portable.mjs`（绿色版，含更新说明文字）、`build-installer.mjs` + `installer.nsi`（安装版）、`generate-icon.mjs`（生成 `assets/icons/app.ico`） |
| `tests/` | `npm test`，目前 74 项全过 |

## 常用命令

```bash
npm test                                  # 单元测试
node scripts/build-web.mjs                # 只打包界面
npm run build                             # 绿色版 ZIP → dist/releases
LANG=C.UTF-8 npm run build:installer      # 安装版 Setup.exe → dist/releases
node scripts/generate-icon.mjs            # 重新生成图标
```

本地调试后端（Linux）：

```bash
MVS_DEV=1 MVS_PORT=4621 MVS_APP_ROOT="$PWD/dist" MVS_DATA_ROOT=<空目录> MVS_FFMPEG=/usr/bin/ffmpeg node src/windows/node-main.js
```

- 全新的数据目录会自动弹出「快速上手」指引。自动化测试时先在数据目录放一个 `workspace-v3.json`：`{"tabs":[],"preferences":{"guideSeen":true}}`，或者检测到 `.tour` 就按 Esc。
- 测打包后的程序：解压绿色版 ZIP，在 `resources/app` 里用同样的环境变量运行 `node main.cjs`。
- 用 Playwright（环境里预装的 Chromium）截图和走流程；看图时注意截图查看器会自动提亮，判断明暗要取像素值。

## 发版流程（每次都照做）

1. 改版本号：`package.json`、`package-lock.json` 第 3 行和第 9 行（只改这两处）、`src/windows/server.js` 的 `VERSION`、`src/web/index.html` 的 `#versionLabel`、`SOURCE_AND_REDISTRIBUTION_NOTICE.txt`。
2. 写更新要点：`README.md`（标题、文件名、「x.y.z 更新要点」）和 `scripts/build-portable.mjs` 里的 `releaseNotes`。
3. `npm test`，跑界面回归，打包绿色版和安装版，解压实测（版本号、导出 MP3）。
4. 提交并推送到 `claude/gifted-curie-0i8mat`。
5. 源码包：`git archive --format=zip --prefix=MicrosoftVoiceStudio/ -o dist/releases/MicrosoftVoiceStudio-Source-v<版本>.zip HEAD`，再生成 sha256 文件。
6. 把 Setup.exe 和它的 sha256 文件打进 `…-Setup.zip`（聊天里不能直接下载 .exe），再算 zip 的 sha256。
7. 写 `dist/releases/GitHub-Release-v<版本>-说明.md`，里面的 SHA-256 必须和最终文件一致（逐个核对）。
8. 把 Setup.zip、绿色版 ZIP、说明 md 发给用户。
9. GitHub Release 由用户自己发布（云端创建 Release 会 403，不要绕过）。
10. 已交付的版本再改动时，版本号要往上加，不要用同一个版本号重新打包。

## 工作约定

- 用中文汇报；文化课问题按学生能理解的水平解释。
- 内置提示音和音乐只用 CC0 或公有领域素材。
- 提交信息末尾带会话要求的署名行；不在提交和产物里写模型名称。
- 不经用户要求不开 PR。

## 讨论过、还没动手的事

### 语气 / 情绪风格（用户感兴趣）
- 真正的情绪靠 SSML `mstts:express-as`，但 Edge 免费通道很可能不支持（**尚未实测，第一步先测**）；英音声音大多没有风格。
- 方案：属性栏加「语气」下拉 + 强弱，只列当前声音支持的风格；不支持时用语速 / 音调 / 音量 / 停顿做「模拟语气」，并在界面上标明是模拟。

### 手机版
- 安卓 APK 可行但要移植（Capacitor 壳 + 后台改成 App 内运行 + 手机排版），要先确认能否在云端装上安卓 SDK。
- iOS 的 IPA 这里做不了（需要 Mac + Xcode + 苹果签名）。

### 收费与防破解（用户打算卖电脑版）
- 用户决定**不注册 Azure，继续用免费的 Edge 在线语音**，卖的是工作台本身。已告知风险（条款不允许第三方使用、随时可能失效）。
- **卖之前必须去掉名字里的 "Microsoft"**（程序名、安装包、目录、关于页），有商标风险；新产品名（中英文）待用户定。
- 用户有一台**美国 VPS**（不用备案；国内连接可能慢，要做重试、宽限期、离线激活）。
- 用户最后问的是「不用 VPS 和云函数时最高级别的防破解」，给的分层方案：
  1. Ed25519 签名激活码（私钥只在用户自己手里）；
  2. TPM 2.0 不可导出密钥绑定机器，没有 TPM 时退回普通机器码；
  3. 「许可证就是钥匙」：核心模块加密发布，密钥只有该机 TPM 能解；
  4. 后台打包成 Node 单文件程序、Go 启动器用 garble 混淆、文件互相校验、发现篡改时温和降级（不做任何破坏性动作）；
  5. 导出音频嵌入许可证编号水印、代码指纹，用于追查泄露；
  6. 用大网站响应头的时间防改时钟，黑名单随新版本下发。
- 建议先做 1 + 3 + 4，再做 2 和 5。TPM 部分只能请用户在 Windows 真机上测。
- **待用户回答**：新产品名、买断还是订阅、有没有营业执照、收款方式（发卡平台还是微信 / 支付宝商户）、要不要用 VPS（系统版本、域名）。
