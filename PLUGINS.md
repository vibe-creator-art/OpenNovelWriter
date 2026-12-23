# 插件

[English](#plugins)

OpenNovelWriter 的插件和游戏 mod 一样，直接改源码：页面、接口、Agent 工具、发给模型的内容都能改。启动时选好启用哪些插件、按什么顺序加载，launcher 把它们合到一份源码副本里，构建并启动这份副本。主目录的代码不动，`bash launcher.sh` 始终启动没有插件的原版。

> **插件可以做 ONW 能做的一切**，包括读写你的小说、使用你保存的 API key、访问电脑上的文件。没有沙箱，也没有人审核。用别人的插件之前，先看一遍代码，或者让你的 AI 看一遍。

## 使用插件

1. 把插件文件夹放进 `plugins/`，例如 `plugins/my-plugin/`。没有 `plugins/` 就新建一个；只用自带的插件，可以跳过这一步。
2. 运行 `bash launcher-plugins.sh`（Windows：双击 `launcher-plugins.bat`）。浏览器会打开插件页面。
3. 勾选要用的插件，拖动排好顺序，点「启动」。

| 命令 | 作用 |
| --- | --- |
| `bash launcher.sh` | 原版，不加载插件 |
| `bash launcher-plugins.sh` | 打开插件页面，选好再启动 |
| `bash launcher-plugins.sh 日常写作` | 直接用保存过的列表启动，适合服务器。不能用的插件会跳过，并在终端里说明 |

Windows 上，双击 `launcher.bat` 是原版，双击 `launcher-plugins.bat` 打开插件页面。要直接用保存过的列表，在终端里运行 `.\launcher-plugins.bat 日常写作`。

- **加载顺序**：从上到下加载，越靠下优先级越高。两个插件改了同一行，用下面那个的；改了同一个函数的不同地方，两边都保留。页面会标出谁覆盖了谁、在哪个函数。
- **不能启用**：插件要改的代码在当前版本已经变了。详情里有一段给 AI 的修复说明，可以直接复制。
- **缺少这个插件**：文件夹已经删掉，列表里还留着它。点「从列表移除」，启动或保存列表后就不再出现。
- **构建**：组合、ONW 版本或源码变了才重新构建，要半分钟到几分钟。
- **改过源码**：构建用的是主目录里现在的代码，没提交的改动和 `web/` 里的新文件都算，不用先加进 Git。`.gitignore` 忽略的文件不算。
- 想换插件，停掉程序再启动一次。
- 在服务器上，页面只对服务器本机开放。终端会给出一条 `ssh -L` 命令，在自己的电脑上运行它，再打开终端里的地址。
- 原版和带插件的版本用同一个数据库。插件不能改数据库结构，所以随时可以换回原版。

### 自带的插件

它们在 `plugin-examples/` 里，不用复制，插件页面会直接列出来，默认不启用。

- **写作背景**（`write-background`）：在词条的「画廊」里点开一张图，选「设为写作背景」，它就成为写作区的背景。遮罩浓度在「格式 → 主题」里调。
- **P 系主题**（`persona-themes`）：三套《女神异闻录》3、4、5 风格的界面：月海、深夜频道、预告信，布局、菜单、书架和转场都重做了。每套有亮、暗两种稿纸，正文后面没有花纹，也没有动画。第一次打开时挑一套，以后在写作页「格式 → 主题」里换，也能换回原来的样子。写作页按 `⌘/` 或 `Ctrl+/` 打开菜单。第一次构建要下载约 20 MB 的开源字体。图形都是代码画的，没有用游戏素材，与 ATLUS、SEGA 无关。
- **NovelAI 生图**（`novelai`）：Agent 用你自己的 NovelAI 账号画图、改图、局部重绘和放大图片，每条消息画一张。需要 NovelAI 订阅，免费试用的账号只能在 NovelAI 网站上画。启用后在「设置 → 模型用途」里填密钥，然后在对话里点名要用 NovelAI。还没有用订阅账号实测过。
- **星光预设**（`starlight-preset`）：经原作者 [NoahFoya](https://github.com/NoahFoya/ST-PresetAssistant) 授权改编自 `ST-PresetAssistant` v1.8.0（`CC BY-NC-ND 4.0`）的故事模式小说续写套件。包含「预设-星光续写」提示词（12 款文风与多维度可调选项）、「星光-Agent直写」和「星光-模型写作」两个 Skill，以及编辑器内的可拖拽 `✨` 悬浮窗（支持一键安装套件、原地修改默认选项、切换 9 套功能方案与保存自定义方案；隐藏悬浮球后可在写作区「格式」菜单中重新打开）。

## 制作插件

需要 Git，并且先运行过一次 launcher。Windows 上把 `bash plugin.sh` 换成 `plugin.bat`。

```bash
bash plugin.sh new my-plugin
```

这会建好 `plugins/my-plugin/` 和一份源码副本 `.plugin-dev/my-plugin/`。**在副本里改代码**，不用自己写补丁。副本从主目录里现在的代码开始；那里没提交的改动和新文件属于 ONW，`save` 不会把它们存进插件。

```bash
bash plugin.sh dev my-plugin
```

```bash
bash plugin.sh save my-plugin
```

```bash
bash plugin.sh check my-plugin
```

- `dev` 启动副本的开发服务器，改完代码页面自动更新，按 Ctrl+C 停止。它有自己的空数据库，第一次要注册一个账号，碰不到你真正的小说。它不检查类型，类型错误要到 `check` 才会报出来。
- `save` 把副本里的改动存进插件文件夹。
- `check` 把插件合到当前版本并完整构建一次，包括类型检查，不启动。

分享插件，就把 `plugins/my-plugin/` 整个文件夹发给别人。

### 交给 AI

可以这样对你的 AI agent 说：

> 读 PLUGINS.md 和 plugin-examples 里的示例，给 OpenNovelWriter 做一个插件：（你想要的功能）。先运行 `bash plugin.sh new <id>`，只在 `.plugin-dev/<id>/` 里改代码，完成后运行 save 和 check，直到 check 通过。

### 插件的格式

```
plugins/my-plugin/
├── plugin.json       名称、说明、npm 依赖
├── changes.patch     对现有文件的改动，由 save 生成
└── files/            新增的文件，路径和仓库里一致
    └── web/src/plugins/my-plugin/...
```

```json
{
  "name": "我的插件",
  "version": "1.0.0",
  "author": "",
  "description": "一句话说明它做什么",
  "base": "由 save 填写",
  "dependencies": { "nanoid": "^5.0.0" }
}
```

文件夹名就是插件的 id，只能用小写字母、数字和连字符。

### 怎么写不容易坏

ONW 经常更新，插件改的现有代码越少，越不容易失效，也越不容易和别的插件冲突。

- 逻辑都写在自己的新文件里，放 `web/src/plugins/<id>/`，用 `@/plugins/<id>/...` 引入。对现有文件只加一个 import 和一处调用。
- import 单独写一行，不要改已有的 import 行。
- 界面文字放在自己的文件里，用 `useLocale()` 选语言，不要改 `zh.json` 和 `en.json`。
- 新接口放在 `web/src/app/api/plugins/<id>/`，先用 `getCurrentUser(request)`（`@/lib/auth`）检查登录。页面上用 `fetchApi('/plugins/<id>')`（`@/lib/api`）调用它。
- 要存数据：只关系到界面的存在浏览器里，key 用 `onw-plugin-<id>` 开头；其余的写成文件，放在 `getOpenNovelWriterDataDir()`（`@/lib/server/data-dir`）下面的 `plugins/<id>/`。
- 给 Agent 加工具或 Pi 扩展，在 `web/src/lib/server/agent/session-factory.ts` 的 `extensionFactories` 里加一项，参考 `novelai` 的 `extension.ts`。
- 给 Agent 加技能，把文件夹放在 `web/src/lib/server/agent-core/skills/<id>/`，不用改现有文件。插件启用时它就一直可用。

### 不能改的

- `web/prisma/`：数据库结构。原版和插件版共用数据库，改了就换不回去了。
- `web/package.json` 和 lock 文件：依赖写进 `plugin.json`。
- `launcher.*`、`plugin.*`、`web/scripts/`：它们从主目录运行，改了不起作用。

### npm 依赖

写进 `plugin.json` 的 `dependencies`，再运行一次 `dev`。依赖装在副本里，不动 ONW 自己的。

- ONW 已有的包直接用它的版本。插件要求的版本对不上，就不能启用。确实要另一个版本时用别名：`"zod3": "npm:zod@^3.23.0"`，代码里从 `'zod3'` 引入。
- 两个插件要同一个包的不兼容版本，就不能一起启用。

### ONW 更新以后

插件还合得上就不用管。合不上时运行 `bash plugin.sh dev <id>`：它把副本换到当前版本，并在有冲突的地方留下标记。改好后运行 `save` 和 `check`。这一步也可以交给 AI。

---

# Plugins

Like game mods, plugins change the source itself: pages, API routes, Agent tools, what is sent to the model. At the start you choose which plugins to load and in what order. The launcher puts them on a copy of the source, then builds and starts that copy. Your main folder is not changed, and `bash launcher.sh` always starts ONW without plugins.

> **A plugin can do everything ONW can do**: read and change your novels, use your saved API keys, and reach the files on your computer. There is no sandbox and nobody reviews plugins. Read the code of other people's plugins first, or have your AI read it.

## Using plugins

Put the plugin's folder into `plugins/`; create `plugins/` if it is not there, or skip this step if you only use the bundled plugins. Then run `bash launcher-plugins.sh` (Windows: double-click `launcher-plugins.bat`). In the page that opens, tick the plugins, drag them into order and click Launch.

| Command | What it does |
| --- | --- |
| `bash launcher.sh` | Starts without plugins |
| `bash launcher-plugins.sh` | Opens the plugin page first |
| `bash launcher-plugins.sh daily` | Starts a saved list at once, for servers. Plugins that do not work are skipped and named in the terminal |

On Windows, double-click `launcher.bat` to start without plugins, or `launcher-plugins.bat` to open the plugin page. To start a saved list at once, run `.\launcher-plugins.bat daily` in a terminal.

- **Load order** goes from top to bottom, and the lower plugin wins. If two plugins change the same line, the lower one's change is used; changes in different places of one function are both kept. The page shows which plugin overrides which, and in which function.
- **Cannot be enabled** means that the code the plugin changes is different in this version. The details have a repair text to copy for your AI.
- A new build is needed only after you change the plugins or the source, or update ONW. It takes from half a minute to a few minutes.
- **If you changed the source**, the build uses the code in your main folder as it is now. Uncommitted changes and new files in `web/` count, and you do not have to add them to Git first. Files that `.gitignore` excludes do not count.
- To change plugins, stop ONW and start it again.
- On a server the page is open only to the server itself. The terminal prints an `ssh -L` command to run on your own computer.
- Both ways of starting use the same database. Plugins cannot change its structure, so you can always go back.

### Bundled plugins

They are in `plugin-examples/`. You do not need to copy them: the plugin page lists them, turned off.

- **Writing background** (`write-background`): open an image in the Gallery of a term and choose "Set as writing background".
- **P-style themes** (`persona-themes`): three looks in the style of Persona 3, 4 and 5, with a layout, menus, bookshelf and transitions of their own: Moonlit Sea, Late Channel and Calling Card. Each has a light and a dark page, and nothing is drawn or moves behind your text. You pick one the first time; change it, or go back to the original look, under Format → Theme in the editor. `⌘/` or `Ctrl+/` opens the menu there. The first build downloads about 20 MB of open-source fonts. Everything is drawn in code, without assets from the games; not affiliated with ATLUS or SEGA.
- **NovelAI images** (`novelai`): the Agent draws, changes, repaints and enlarges images with your own NovelAI account, one image per message. It needs a NovelAI subscription; a free trial works only on NovelAI's website. Enter the key under Settings → Model usage, then ask for NovelAI in a conversation. It has not been tried with a subscription yet.
- **Starlight Preset** (`starlight-preset`): adapted with authorization from [NoahFoya's ST-PresetAssistant](https://github.com/NoahFoya/ST-PresetAssistant) v1.8.0 (`CC BY-NC-ND 4.0`). Bundles the story-mode prompt `预设-星光续写`, two writing skills (`星光-Agent直写` and `星光-模型写作`), and a draggable `✨` floating control panel to install the kit in one click, edit default prompt options in place, and switch between 9 built-in or custom feature profiles (if hidden, reopen it from the Write Format menu).

## Making plugins

You need Git, and the launcher must have run once. On Windows use `plugin.bat` in place of `bash plugin.sh`.

| Command | What it does |
| --- | --- |
| `bash plugin.sh new my-plugin` | Makes `plugins/my-plugin/` and a copy of the source in `.plugin-dev/my-plugin/`. **Change the code in the copy** |
| `bash plugin.sh dev my-plugin` | Runs the copy's development server, with an empty database of its own; register an account there first. It does not check types, `check` does |
| `bash plugin.sh save my-plugin` | Saves the changes in the copy to the plugin's folder |
| `bash plugin.sh check my-plugin` | Puts the plugin on the current version and builds it, types included, without starting |

The copy starts from the code in your main folder as it is now. Uncommitted changes and new files there belong to ONW, so `save` does not put them into the plugin.

To share a plugin, send its folder in `plugins/`. A plugin has `plugin.json` (name, version, author, description, npm dependencies), `changes.patch` (changes to existing files, written by `save`) and `files/` (new files, at their paths in the repository). The folder's name is the plugin's id: lower-case letters, digits and hyphens.

You can tell your AI agent:

> Read PLUGINS.md and the examples in plugin-examples, then make an OpenNovelWriter plugin that (what you want). Run `bash plugin.sh new <id>`, change code only in `.plugin-dev/<id>/`, then run save and check until check passes.

**Rules that keep a plugin working**

- Put the logic into new files in `web/src/plugins/<id>/`, and add only an import and one call to existing files.
- Give your imports lines of their own; do not change existing import lines.
- Keep texts in your own files and choose the language with `useLocale()`; do not change `zh.json` and `en.json`.
- New API routes go into `web/src/app/api/plugins/<id>/` and check the login with `getCurrentUser(request)` from `@/lib/auth` first. Pages call them with `fetchApi('/plugins/<id>')` from `@/lib/api`.
- Settings of the interface can stay in the browser under a key that starts with `onw-plugin-<id>`. Other data goes into files in `plugins/<id>/` under `getOpenNovelWriterDataDir()` from `@/lib/server/data-dir`.
- Agent tools and Pi extensions are added to `extensionFactories` in `web/src/lib/server/agent/session-factory.ts`; see `extension.ts` of `novelai`.
- An Agent skill is a folder in `web/src/lib/server/agent-core/skills/<id>/`. It needs no change to existing files and is available while the plugin is enabled.

**What a plugin cannot change:** `web/prisma/` (the database is shared with the version without plugins), `web/package.json` and the lockfiles (use `dependencies` in `plugin.json`), and `launcher.*`, `plugin.*` and `web/scripts/` (they run from the main folder).

**npm packages** are installed in the copy, apart from ONW's. A package ONW has is used in ONW's version, and a plugin that needs another version of it cannot be enabled; use an alias such as `"zod3": "npm:zod@^3.23.0"` instead. Two plugins that need incompatible versions of one package cannot be enabled together.

**After an ONW update** nothing is needed while the plugin still fits. When it does not, run `bash plugin.sh dev <id>`: it moves the copy to the current version and marks the conflicts. Resolve them, then run `save` and `check`.
