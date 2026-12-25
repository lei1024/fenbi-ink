<p align="center">
  <img src="docs/assets/banner.png" alt="Fenbi Ink 粉笔墨迹" width="100%" />
</p>

<p align="center">
  <img src="docs/assets/icon.png" width="96" height="96" alt="Fenbi Ink Icon" />
</p>
<h1 align="center">Fenbi Ink · 粉笔墨迹</h1>

<p align="center">
  <b>macOS Chrome 专属 · 免装本机助手 · 直连本机 magpie / 任意模型网关的粉笔 AI 精读与沉浸划线扩展</b>
</p>

<p align="center">
  基于 <a href="https://github.com/kk77631/fenbi-ai">kk77631/fenbi-ai</a>（粉笔精读 Lite）独立演进，整合 <a href="https://github.com/kk77631/fenbi-ai/pulls">PR #1–#4</a> 并面向 macOS Chrome 与本地模型网关重构
</p>

<p align="center">
  <a href="https://github.com/lei1024/fenbi-ink/stargazers"><img src="https://img.shields.io/github/stars/lei1024/fenbi-ink?style=flat-square&color=0d9488" alt="Stars"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-0d9488?style=flat-square" alt="License"></a>
  <img src="https://img.shields.io/badge/platform-macOS%20Chrome-blue?style=flat-square&logo=googlechrome&logoColor=white" alt="macOS Chrome">
  <img src="https://img.shields.io/badge/manifest-MV3-7c3aed?style=flat-square" alt="Manifest V3">
  <img src="https://img.shields.io/badge/version-1.50.0-0d9488?style=flat-square" alt="Version">
</p>

<p align="center">
  <a href="#-功能亮点">✨ 功能亮点</a> ·
  <a href="#-安装">🚀 安装</a> ·
  <a href="#-模型配置-magpie">🔌 模型配置</a> ·
  <a href="#-沉浸划线速查">✏️ 划线速查</a> ·
  <a href="#-常见问题">❓ FAQ</a>
</p>

---

## ✨ 功能亮点

| 模块 | 亮点 |
| --- | --- |
| ✏️ **沉浸划线（按住即画，松开即答）** | 按住 **`Alt` / `空格`** 进入（或按一下 **`` ` ``** 进入锁定模式）：页面呼吸光晕、彩色笔刷光环跟随鼠标；松开的瞬间恢复普通鼠标直接点选项。**划线期间绝不选中文字、不弹图片放大、不触发任何浏览器或粉笔快捷键**。下划线、荧光笔、自由画、直线、箭头、圈框 6 种笔型，全部随原题滚动不漂移。 |
| 🧠 **原题内 AI 精读与追问** | 在原题卡内生成题干分析、选项判断与理由；绿色标应选、红色标不选；红线下划错词、蓝线划解题重点；支持文字追问、生成二维/三维动画演示、题干关键词圈画与材料引文高亮。 |
| 📒 **错题 / 收藏 / 笔记页直接分析** | 在「我的错题 / 我的收藏 / 我的笔记」练习页同样可用「AI 分析」；每题下方自带可展开的「粉笔参考答案 + 原解析」折叠块，不调模型也能直接看官方解析。 |
| 📊 **整卷 AI 复盘与错题专项** | 自动统计考点得分率、难度分档与超时题；一键「分析错题」跳过答对题与已缓存题；生成薄弱点复习建议和巩固清单，复盘结果单独缓存。 |
| 🎯 **多入口覆盖** | 支持粉笔课堂交卷后立即分析（不用去训练历史重开）、课前预习、题库搜索单题、试卷解析页与错题练习页。 |
| 💾 **本机 IndexedDB 缓存与笔记** | 单题分析、追问、演示和整卷复盘都缓存在本机（带版本乐观锁防冲突），刷新重开直接恢复、不重复调模型；内置卡片式「我的笔记」支持标签、集合和星标。 |

> **macOS Chrome 纯插件架构**：本仓库独立维护（基于上游 MIT 开源项目及社区 PR #1～#4 演进），将原 Windows `Study.cs` 本机助手的职责完整移植进扩展 Service Worker（`local-*.js`）。**在 Mac 上无需编译 C#、无需运行 Setup.cmd，加载 `extension/` 目录即可使用。**

---

## 📸 效果预览

### ✏️ 沉浸划线：按住 Alt / 空格，呼吸光晕下笔，线随题滚
<p align="center">
  <img src="docs/screenshots/ink-mode.png" alt="沉浸划线模式：下划线、荧光笔、箭头与圈框" width="92%" />
</p>

### 🧠 AI 精读：选项着色、错词标注、重点划线、粉笔答案核对
<p align="center">
  <img src="docs/screenshots/ai-analysis.png" alt="AI 解析效果：选项着色、错词与重点标注" width="92%" />
</p>

### 📒 错题 / 收藏 / 笔记页：官方解析直接看 + AI 深度解读
<p align="center">
  <img src="docs/screenshots/error-page.png" alt="错题页支持 AI 分析与粉笔原解析折叠块" width="92%" />
</p>

---

## 🚀 安装

1. **准备模型网关**（推荐本机 magpie，也可直接用 DeepSeek 官方或任意 OpenAI 兼容 API）。
2. Chrome 地址栏输入 `chrome://extensions/`，开启右上角「**开发者模式**」。
3. 点击「**加载已解压的扩展程序**」，选中本仓库的 **`extension`** 文件夹。
4. 刷新已打开的粉笔页面（`https://spa.fenbi.com/ti/...`）即可看到「AI 分析」入口。
5. 点击右上角扩展栏的 **Fenbi Ink（粉笔墨迹）** 图标进入「我的笔记」，右上角齿轮打开「插件设置」。

> **更新方式**：`git pull` 后到 `chrome://extensions/` 点击本扩展的「重新加载」图标，再刷新粉笔页面即可。模型配置、笔记和缓存都在 IndexedDB 里，不会因重新加载丢失。

---

## 🔌 模型配置（magpie）

默认已预置好本机 **magpie** 网关，装好就能测：

| 配置项 | 默认值 |
| --- | --- |
| API 地址 | `http://127.0.0.1:3425/v1` |
| 接口格式 | `Chat Completions`（也支持 `Responses` / 自动识别） |
| 模型 ID | `auto/deepseek-flash`（也可填 magpie 里的其他模型） |
| API Key | 本地 magpie 不校验时可保留默认 `magpie-local`；有 token 则填你的 token |

在「插件设置 → 模型设置」中：
- 点击「**获取模型列表**」可直接从 magpie 拉取全部模型，下拉选择（会自动提示模型是否支持图片输入——图推题建议选支持 vision 的模型）。
- 点击「**测试请求**」一键验证连通性、JSON 输出和 Token 用量。
- 支持「切换模型」快捷切换多个预设接口；自定义非本机地址时 Chrome 会弹窗请求该域名的访问授权，允许即可。

---

## ✏️ 沉浸划线速查

**核心操作**：**按住 `Alt` 或 `空格` 不放 → 左键拖动画 → 松开按键立即答题。**

> **💻 只用内置键盘 + 触控板时（推荐锁定模式，不用一直按着键）**：
> - 按一下键盘左上角 `Esc` 下面的 **`` ` `` / `~`（反引号键）**，进入「锁定划线」状态（也可以直接点右下角的「🔒 锁定划线」小圆钮）。
> - 此时双手完全自由：**触控板轻点一下词语就画下划线、再轻点一下已画的词就擦掉**；也可以按住触控板拖动（或开启三指拖动后直接三指一划）画线、圈框、拉箭头。
> - 画完按一下 **`` ` ``** 或 **`Esc`**（或再点一次按钮），立刻退出，鼠标恢复点选项。
> - 锁定期间按 `1`~`6` 换笔型、`Q` 换颜色、`Tab` 循环笔型、`E` 开关橡皮、`Z` 撤销，均不需要按住激活键。

| 按键（按住激活键期间生效） | 功能 |
| --- | --- |
| `1` | **下划线笔**：在文字上划过画线（单击文字自动给当前词画线） |
| `2` | **荧光笔**：半透明底色涂抹重点 |
| `3` | **自由画线**：手绘圈画、打勾打叉 |
| `4` | **直线**：拉出直线，自动吸附水平 / 垂直 / 45° 斜线 |
| `5` | **箭头**：拉出带箭头的指示线 |
| `6` | **圈框**：画椭圆圈把重点框起来 |
| `Tab` | 循环切换上述笔型 |
| `Q` | 切换笔色（黄 → 蓝 → 红，光晕颜色同步变化） |
| 按住 `Shift`（或按 `E`） | **临时橡皮**：划过或点击笔迹即擦除 |
| `Z` | 撤销上一笔 |
| 松开 `Alt` / `空格`（或按 `Esc`） | 立即退出划线模式，鼠标恢复正常答题 |

小技巧：右上角小胶囊显示当前笔型与快捷键；点击小胶囊可展开面板切换激活键（`Alt 或 空格` / `只 Alt` / `只空格`）、默认笔色，以及一键清空本页全部笔迹。

---

## ❓ 常见问题

- **在页面里看不到「AI 分析」按钮？**
  先确认当前在解析页（`/ti/exam/solution/`、搜题单题 `/ti/view/questions/`、错题/收藏/笔记练习页 `/ti/view/error|collect|note/`）或做题页（做题页显示划线笔胶囊）。重载扩展后请刷新一次粉笔页面。
- **分析提示 HTTP 401 / 429 / 连接失败？**
  401 是密钥不对；429 是当前模型额度/频率受限（本机 magpie 可在设置里切换其他模型如 `auto/glm-5.3-flash`）；连接失败请确认本机 magpie 已启动，或网关地址填写正确。
- **为什么题目下方有「粉笔参考答案 + 原解析」折叠条？**
  在错题/收藏/笔记练习页，扩展直接从粉笔页面接口数据里读取了官方答案和解析，方便你不消耗 token 就能核对答案；点开即可查看，不影响「AI 分析」。
- **支持手机 Chrome 吗？**
  Chrome for iOS / Android 不支持扩展插件。Mac 本机使用 Chrome 桌面版即可。

---

## 🙏 贡献者与致谢

本项目基于 [kk77631/fenbi-ai](https://github.com/kk77631/fenbi-ai)（粉笔精读 Lite）开源项目独立维护与发展，感谢原作者与所有社区贡献者：

<table>
  <tr>
    <td align="center" width="180">
      <a href="https://github.com/kk77631"><img src="https://avatars.githubusercontent.com/u/55419013?s=100&v=4" width="72" style="border-radius:50%" alt="kk77631" /><br /><b>kk77631</b></a><br />
      <sub>原作者 · 项目发起人</sub>
    </td>
    <td align="center" width="180">
      <a href="https://github.com/XinDaQie"><img src="https://avatars.githubusercontent.com/u/53896426?s=100&v=4" width="72" style="border-radius:50%" alt="XinDaQie" /><br /><b>XinDaQie</b></a><br />
      <sub>核心功能贡献者（PR #1–#4）</sub>
    </td>
    <td align="center" width="180">
      <a href="https://github.com/lei1024"><img src="https://avatars.githubusercontent.com/u/45809200?s=100&v=4" width="72" style="border-radius:50%" alt="lei1024" /><br /><b>lei1024</b></a><br />
      <sub>Mac Chrome 版维护与独立演进</sub>
    </td>
  </tr>
</table>

- 致谢社区 PR（作者 [XinDaQie](https://github.com/XinDaQie)）：粉笔课堂交卷后直接分析（#1）、搜题/课前预习解析与选项重点标注（#2）、整卷 AI 复盘与错题批量分析（#3）、同页切卷缓存与判断题勾叉核对（#4）。

## ⚖️ 开源协议与数据说明

- 本仓库遵循 [MIT 许可证](LICENSE)，保留原作者及所有贡献者的版权与许可声明。
- KaTeX 保留其原始许可（见 `extension/vendor/KaTeX-LICENSE.txt`）。
- 题目、材料、图片与粉笔参考答案仅在手动点击分析时发送给你配置的模型接口；笔迹、笔记和缓存只保存在本机 Chrome 的 IndexedDB / 内存中，不上传任何第三方服务器。

[![Powered by Alma](https://alma.now/badge.svg)](https://alma.now)
