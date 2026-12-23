# Name-paper-cloud 隐私政策

适用于 Chrome 和 Microsoft Edge 扩展 Name-paper-cloud 1.0。更新于 2026 年 12 月 23 日。

Name-paper-cloud 用于在下载时为论文 PDF 建议文件名，并帮助你核对结果。无需注册扩展账号。开发者没有收集使用日志的服务器，扩展不含广告、访问统计或跟踪器。

## 在浏览器内处理什么

- **网站信息**。在你授权的网站上，扩展读取与论文有关的页面地址、书目标签、结构化数据和下载链接，提取题名、作者、期刊、年份、DOI 及附件标识，用于判断下载对应哪篇论文。网页地址和链接可能带有查询参数。
- **下载信息**。浏览器的下载权限会向扩展提供下载事件。扩展利用文件类型、下载及重定向地址、来源页、文件名与路径、下载状态来识别 PDF、建议名称并显示保存结果。即使没有授权出版网站，开启自动命名时，未能识别的 PDF 也可能以原名留在本地记录中。扩展不读取下载文件正文，不扫描下载文件夹，不修改或删除已保存的文件。
- **你的输入**。扩展保存开关、命名格式、期刊缩写表，以及你核对并成功复制后保存的字段和名称。点击复制时只把选定名称写入系统剪贴板，不读取剪贴板。剪贴板历史或同步由操作系统管理。

## 何时访问外部服务

- **Crossref** 需要独立授权。开启自动命名和 Crossref 核验后，访问已授权网站的论文时，扩展可以在下载前通过 HTTPS 向 `api.crossref.org` 查询对应 DOI 的书目信息。即使没有下载，查询也可能发生。请求中的查询内容仅为 DOI，它可能表明你关注的论文。关闭核验或撤销授权可停止后续查询。
- **Atmospheric Chemistry and Physics（ACP）**。授权该网站并开启自动命名后，直接打开或下载可识别的 ACP PDF 时，扩展可能向 `acp.copernicus.org` 请求对应公开文章页，以取得书目信息。请求路径会指明具体文章。
- 以上两类请求不附带登录凭据或来源页地址。服务提供方可接收到 IP 地址等正常网络连接信息，并按各自的政策处理。扩展不向这些服务发送 PDF、全文、下载路径、核对草稿或浏览历史清单。你自行访问网站或下载文件时，网站按其自身政策处理相应请求。

## 存储、期限与控制

数据保存在当前浏览器配置的扩展本地存储中，不使用浏览器同步存储。页面信息和 Crossref 缓存各最多 150 项，7 天后过期，后续读取时忽略并在后台操作时清理。最多保留最近 100 条下载记录，其中可能含来源页地址、论文信息、实际路径和手动核对结果。记录在被新记录挤出或主动清除前保留。设置会一直保留到你修改它们或移除扩展。

你可以在“网站与核验”中管理各网站和 Crossref 的授权，或暂停自动命名。在“本地记录”中清除记录和缓存，不会删除下载文件、浏览器自己的下载历史、设置或系统剪贴板内容。撤销网站权限不自动删除既有下载记录。

## 使用限制与联系

数据仅用于上述命名和核对功能。开发者不出售数据，不将其用于广告、信用评估、用户画像或模型训练。Name-paper-cloud 对用户数据的使用和传输遵守 [Chrome 网上应用店用户数据政策的有限使用要求](https://developer.chrome.com/docs/webstore/program-policies/limited-use)。

政策变更会在此页公布。如有疑问，可通过[项目问题区](https://github.com/Jiangshr-mjl/paper-pdf-namer/issues)联系维护者。问题区公开可见，请勿附上个人文件路径、登录信息、访问令牌或带签名的下载链接。

---

# Name-paper-cloud Privacy Policy

Applies to Name-paper-cloud 1.0 for Chrome and Microsoft Edge. Updated December 23, 2026.

Name-paper-cloud suggests names for scholarly PDF downloads and lets you review the results. No extension account is required. The developer runs no usage logging service. The extension has no ads, analytics or trackers.

## Data processed in the browser

- On websites you authorize, the extension reads article addresses, bibliographic tags, structured metadata and download links. It uses titles, authors, journal names, dates, DOIs and attachment identifiers to associate downloads with papers. URLs may contain query parameters.
- The downloads permission provides download events. The extension checks file types, original and final URLs, referring pages, filenames, paths and download status to identify PDFs, suggest names and show the actual result. While automatic naming is on, unidentified PDFs may appear in the local history even without website access. The extension does not read downloaded PDF contents, scan folders, or change or delete saved files.
- The extension stores preferences, naming templates, journal abbreviations and successfully saved review results. Copying writes the selected name to the system clipboard. The extension never reads the clipboard. Operating system clipboard history and sync are outside its control.

## External requests

With separate Crossref permission and both automatic naming and verification enabled, the extension may query `api.crossref.org` over HTTPS when you open a paper on an authorized site, even before you download anything. The DOI is the only lookup input and can reveal the paper of interest. Turn off verification or revoke access to prevent future lookups.

With automatic naming and ACP site permission enabled, opening or downloading a recognized Atmospheric Chemistry and Physics PDF can trigger an HTTPS request for the corresponding public article page at `acp.copernicus.org`. The path identifies the article.

Both requests omit credentials and referrer information. Providers receive normal connection information such as IP addresses and apply their own policies. The extension does not send PDFs, full text, file paths, review drafts or lists of browsing history to these providers. The websites you visit handle your own browsing and download requests separately.

## Retention and controls

The extension uses browser profile local storage without browser sync. Article and Crossref caches each hold up to 150 entries. Entries expire after seven days, are ignored on read and are pruned during subsequent background operations. The latest 100 PDF records can include source page URLs, paper details, saved paths and review results. They remain until displaced or cleared. Preferences remain until changed or the extension is removed.

Manage website and Crossref permissions in settings, or pause automatic naming. Clearing extension records and caches leaves downloaded files, browser download history, preferences and clipboard contents intact. Revoking a site permission does not delete prior download records.

## Limited use and contact

Data is used only for the naming and review features described here. The developer does not sell data or use it for advertising, credit assessment, profiling or model training. Name-paper-cloud complies with the [Chrome Web Store User Data Policy, including its Limited Use requirements](https://developer.chrome.com/docs/webstore/program-policies/limited-use), when using or transferring user data.

Changes will be posted here. Contact the maintainer through [project issues](https://github.com/Jiangshr-mjl/paper-pdf-namer/issues). Issues are public. Omit personal file paths, credentials, access tokens and signed links.
