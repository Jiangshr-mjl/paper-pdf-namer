# 文献 PDF 规范命名

适用于 Windows Chrome / Edge 的 Manifest V3 扩展。点击出版平台的普通下载按钮时，自动将能可靠关联、元数据齐全的 PDF 命名为：

```text
期刊缩写 - 年份 - 第一作者姓氏 - 题目.pdf
期刊缩写 - 年份 - 第一作者姓氏 - 题目 - SI - 原附件标识.pdf
期刊缩写 - 年份 - 第一作者姓氏 - 题目 - PeerReview - 原附件标识.pdf
```

命名规则来自用户提供的 `paper-pdf-naming` 技能，命名函数移植了其 `rename_pdf.py` 的字符清理、路径预算、标题截短及 SHA-256 后缀逻辑。插件无需 Python、本地助手或服务器。

## 安装与使用

1. 使用已经构建的 `dist` 文件夹，或解压 `release/paper-pdf-namer-1.0.0.zip` 至固定位置。不要直接加载 ZIP，也不要在安装后移动或删除该文件夹。
2. Chrome 地址栏打开 `chrome://extensions`；Edge 打开 `edge://extensions`。
3. 开启“开发者模式”，选择“加载已解压的扩展程序”，选中包含 `manifest.json` 的文件夹。
4. 在“网站与核验”勾选平台并授权。也可添加单个域名，或在未授权的弹窗里选择“仅授权 ACP”。要提前核验 DOI，须另行授权并开启 Crossref。
5. 打开已授权的文章页并照常下载。授权变化或重新开启自动命名会重新采集页面。如果文章已打开很久或未识别，刷新后再试。
6. 从工具栏打开文献目录。点击题名查看状态、来源和保存名。编辑时需明确确认，复制成功并保存核对结果后解除提醒。请在文件管理器中手动改名。

设置页可关闭自动命名、撤销网站权限、关闭 Crossref、维护已核实的期刊缩写，以及清除本地记录。保存设置后不需要重启浏览器。修改源代码并重新构建后，需要在扩展管理页点击“重新加载”，并刷新文章页。

1.0.0 使用“云上期刊”目录与四个设置章节。编辑输入在本次弹窗内保留，历史草稿只有在复制并写入成功后才算已处理。记录按下载 ID 和创建时间核对，清空后不接受旧表单。目录和角标统一调用 `recordStatus()`。提醒线索仅用于分类，不能据此自动关联文章。

## 识别规则与适用范围

- 优先读取 `citation_*`、PRISM、DC 和 `ScholarlyArticle` JSON-LD 等网页文献元数据。重点处理 AGU/Wiley、AMS、Copernicus、Nature、PNAS 的常见正文／附件链接形式。
- 依据精确下载链接、明确的 DOI 路由及来源页关联文章；不使用当前活动标签页猜测归属，不剥离 URL 查询参数来猜测签名链接。
- DOI 可靠时，可用 Crossref 补查结构化第一作者姓氏等字段；只查询该 DOI，不自动选用模糊标题搜索结果。
- 正式卷期年份优先；不使用 Crossref 的 `issued`、入库时间、下载年份或 DOI 中的年份。无法核实则保留原名。
- 用户缩写映射只在命名时应用。没有可用缩写时取期刊全名各单词的首字母并标注来源。用户缩写和自动生成的首字母都不能证明两份快照属于同一期刊。
- 在选择页面快照前检查原始和最终 URL 中的 DOI。网页引用字段和 JSON-LD 标识冲突时禁止混用作者等信息。明确记录的文件类型优先于路径推断，明确的 Unknown 不能靠另一份快照的 DOI 推断升级为正文。
- Annual Reviews 标准正文只规范化已知访问参数。已有真实文章信息时忽略同 DOI 的纯定位快照。其他快照中的冲突仍需保留原名。
- 姓氏只取明确结构化字段，不从完整姓名的最后一个单词猜测。标题中的化学式上下标转为可读文本；复杂公式需要人工确认。
- 补充材料和审稿文件必须能关联母文章且明确附件标识。非 PDF 不处理。由其他扩展发起的下载以及隐身窗口不处理。
- ACP 的标准正文及 supplement PDF 直链可在获得 ACP 权限后，提前读取公开文章页，核对 DOI 和精确 PDF 链接后准备命名数据；首次网络请求尚未完成时仍保留原名。不会根据 PDF 路径猜测发表年份。
- 其他直接 PDF、临时 blob、无文献元数据、未授权网站或不明确的跳转，可能无法建立关联，会保留原名。PDF 查看器下载需要能关联到已准备的文章记录；内置下载按钮仍需人工验收。

## 纯浏览器版本的边界

本项目在 **浏览器确定下载文件名时**提出名称建议，最多等待约 1.9 秒。它不会在下载后读取、验证或改名本地文件。

- “已命名”表示下载完成后，浏览器报告的实际名称符合建议；**不表示验证过 PDF 文件头、页数或首页内容**。
- 无法按内容去重；同名使用浏览器 `uniquify` 加编号，不覆盖。浏览器编号格式与原 Python 脚本不同。
- 无法改名已下载文件、清理旧副本、移动附件或扫描历史下载目录；不生成 `.metadata.json`、备份或对照表文件。
- 文件名长度按当时已知目录预算，仅截短标题并加哈希。之后另存为到更长路径可能仍触发系统限制。
- “另存为”或其他命名扩展可能改动最终结果；弹窗会标示已检测到的差异，以实际文件为准。
- 没有管理员权限、付费内容获取或登录绕过功能；下载由原网站及浏览器照常执行。

## 权限与隐私

必需权限为 `downloads`、`storage`、`scripting`。网站和 `api.crossref.org` 均通过可选权限按需授权，默认不请求读取所有网站。

只有获授权的文章页会由内容脚本采集文献信息与相关链接。用户启用核验且授权 Crossref 后，打开论文即可按可靠 DOI 发起查询。不发送页面 URL、PDF、全文或登录凭据。不使用第三方分析、远程代码或大模型服务。

记录仅使用 `chrome.storage.local`，最多缓存 150 个页面和 150 个 DOI，最近下载最多 100 条。页面快照与 Crossref 查询结果分开保存，分别从采集和成功查询时起有效 7 天。下载时合并副本，缓存命中不刷新时间戳。读取和后台更新时清理过期数据，无常驻计时器。清空记录或撤销授权会使先前的异步操作失效。清除记录不会删除下载文件。

## 开发与测试

使用 Node.js 22.12+ 或 Node.js 24 LTS：

```powershell
npm ci
npm test
npm run package
```

打包会进行 TypeScript 检查、Vite 构建并生成两份 ZIP。脚本从中央目录解包到新的测试目录，核对所有文件、默认语言、权限、文档内部链接和 README 中的 GitHub 发行版链接。界面无需联网或远程字体。

- GitHub Releases 上传 `release/paper-pdf-namer-1.0.0.zip`，其中包含用户文档、截图和[隐私政策](../PRIVACY.md)。在新版本构建前同步修改 README 的下载地址和版本说明链接。发布后核对标签指向、匿名下载结果和安装包 SHA-256。
- `store-release/1.0.0/Name-paper-cloud-1.0.0.zip` 仅含运行文件和第三方许可，保留作隔离测试。1.0.0 暂未提交浏览器商店。

集成测试使用独立浏览器配置。设置 `PAPER_TEST_EXTENSION` 可切换到解包校验输出中的 `local`（完整安装包）或 `store`（精简包）子目录，默认为 `dist`。界面测试不修改清单，单独模拟权限确认结果。下载测试只对副本预授本地服务、AMS、ACP、Annual Reviews 和 Crossref，模拟真实域名响应并验证文件落盘。

```powershell
$env:PAPER_TEST_EXECUTABLE = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
npm run test:ui
npm run test:browser
$env:PAPER_TEST_EXECUTABLE = 'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'
npm run test:ui
npm run test:browser
```

也可以使用 Playwright 独立测试浏览器：

```powershell
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path (Get-Location) '.browser-binaries'
npx playwright install chromium
npm run test:ui
npm run test:browser
```

测试结果、实际下载及界面截图保存在 `test-results/`。人工构造的 HTML 夹具见 `tests/fixtures/README.md`；它们覆盖常见元数据形态，不代表出版方在线页面已经逐篇验收。

运行 `npm run test:popup` 测量弹窗，或运行 `npm run store:art -- test-results/ui-实际编号` 从通过的隔离界面测试生成商店图标、宣传图和功能截图。只能使用合成演示记录。不要将用户下载、个人路径或登录信息用于商店素材。

模块分工中，`src/core` 为提取、核对、匹配和命名；`background.ts` 处理下载事件及持久化；`content.ts` 采集获授权网页；`popup.ts` / `options.ts` 提供中文界面。

### Chrome / Edge 手动验收

- 分别加载发行版，确认首次授权、撤销权限、自动命名开关和重启后设置保留。
- 在实际有权访问的文章页，检查正文、补充材料和审稿 PDF 的最终磁盘文件名。
- 验证同时下载两篇文章、通过 PDF 查看器保存、重定向、重复下载、另存为和中断下载。
- 检查普通 PDF、缺姓氏、缺期刊名称、标题或年份冲突时保留原名。仅缺已核实的缩写时应使用期刊首字母。
- 检查 Crossref 被拒绝授权或限流时下载仍然继续。

测试脚本使用浏览器扩展调试接口加载测试副本，并恢复正常下载流程；不使用会绕过文件名确定事件的 CDP 下载接管模式。浏览器的授权对话框与另存为流程仍需上述手动验收。

## 接口依据

- [Chrome Downloads API](https://developer.chrome.com/docs/extensions/reference/api/downloads)
- [Chrome Scripting API](https://developer.chrome.com/docs/extensions/reference/api/scripting)
- [Chrome Content Scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts)
- [Crossref REST API](https://www.crossref.org/documentation/retrieve-metadata/rest-api/)
