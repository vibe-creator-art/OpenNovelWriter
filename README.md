# OpenNovelWriter

[English](#opennovelwriter-english)

用 AI Agent 辅助写长篇小说的网页应用，运行在你自己的电脑或服务器上。Agent 能查阅整本书的正文、设定和剧情状态，帮你续写、改稿和整理设定。

> [!WARNING]
> - **只适合自己用，或给你信任的朋友用。** 本项目用于学习 Agent 与上下文管理。如果开放给陌生人，恶意用户可能通过 prompt injection 窃取所有人的小说、API key，甚至服务器上的其他内容。
> - **Agent 可以在运行它的机器上执行命令**，也可能改错、覆盖或删除小说内容，重要的内容请自己备份。
> - **小说以明文保存**，服务器的维护者能看到。
> - 代码由 AI 编写，可能有 bug。想要稳定的写作工具，推荐 [Novelcrafter](https://www.novelcrafter.com/)。
>
> 使用本项目即表示你了解并接受这些风险。因商用或大规模公开使用造成的内容泄露、服务器被攻击、数据损坏等损失，本项目不承担责任。

## 功能

- **写作**：按卷和章组织正文，配有细纲、词条（人物、地点、设定）、片段和参考资料。
- **Agent**：在对话里检索、续写、修改正文和设定。正文的改动逐处标出，由你接受或撤销。
- **剧情状态**：记录人物、时间点和事实随剧情的变化，供 Agent 查阅。
- **提示词和 Skills**：都可以自己写，也可以从官方预设开始。
- **外部工作区**：也可以用 Claude Code、ChatGPT（Codex）、Grok Build 或 Antigravity 写这里的小说。从书架上一本书的菜单里创建工作区，再用客户端打开生成的文件夹。客户端要和本程序在同一台机器上；程序装在服务器上时，用客户端的 SSH 功能连过去。
- **图片**：在对话里生成封面、插图和角色图。
- **导入和导出**：导入 Novelcrafter 项目和酒馆角色卡，导出 TXT 和 DOCX。
- **插件**：像游戏 mod 一样，能改任何功能。

模型可以用 ChatGPT 账号登录，也可以填 OpenAI、Anthropic、Google Gemini、DeepSeek 或 OpenCode 的 API key，或者连接任何兼容 OpenAI、Anthropic、Gemini 协议的接口。

## 安装和启动

需要 [Node.js](https://nodejs.org/) 22.19 或更新版本，以及 Git。

```bash
git clone https://github.com/vibe-creator-art/OpenNovelWriter.git
cd OpenNovelWriter
bash launcher.sh
```

Windows 上双击 `launcher.bat`，不用运行最后一行。

第一次启动会自动安装依赖、创建数据库并构建，需要等一会儿。然后打开 <http://localhost:3000>：

1. 注册一个账户。
2. 在「设置 → 连接」里添加模型。
3. 新建小说。在「提示词」「Skills」和「Agent」页面点「一键克隆」，可以得到官方预设。

要换端口，用 `PORT=3001 bash launcher.sh`。

### Windows：报错 `EPERM: operation not permitted, symlink`

Agent 会话需要创建符号链接，Windows 默认不允许。打开「设置 → 隐私和安全性 → 开发者选项 → 开发人员模式」，再重新启动。

## 更新

重新运行启动脚本。有新版本时它会询问是否更新，然后自动安装依赖、升级数据库。如果更新要转换已有的数据，它会先备份到 `backup/`。

- 请始终用启动脚本更新，不要自己运行数据库迁移，否则会跳过备份和数据转换。
- 改过源码，或者在没有交互终端的服务器上运行时，它不会自动更新。先用 `git pull` 更新代码，再运行启动脚本。

## 数据和备份

| 内容 | 位置 |
| --- | --- |
| 小说、提示词、账户和连接 | `web/prisma/dev.db` |
| 图片 | `web/public/uploads/` |
| Agent 会话、Skills、宠物、插件数据 | macOS：`~/Library/Application Support/OpenNovelWriter`<br>Linux：`~/.local/share/opennovelwriter`<br>Windows：`%APPDATA%\OpenNovelWriter` |
| 配置 | `web/.env` |

备份时先停掉程序，再把这四处都复制一份。

## 配置

配置在 `web/.env` 里，第一次启动时自动创建，改完要重新启动。只在自己电脑上用时，可以全部保持默认。

**同一网络里的其他设备默认就能访问。给别人用或放到服务器上之前，先改这几项：**

| 配置 | 说明 |
| --- | --- |
| `JWT_SECRET` | 换成随机的长字符串。示例里的值是公开的，不换的话，别人可以伪造登录。 |
| `AI_CREDENTIALS_SECRET` | 用来加密保存的 API key，也换成随机的长字符串。要在添加连接之前换，之后再换，已保存的 key 会无法解密。 |
| `ALLOW_REGISTER` | 注册好自己的账户后，设为 `false` 关闭注册。 |
| `SITE_BASIC_AUTH_ENABLED` | 设为 `true`，给整个网站再加一层密码。用户名和密码填在 `SITE_BASIC_AUTH_USERNAME` 和 `SITE_BASIC_AUTH_PASSWORD`。 |

可以用 `openssl rand -base64 32` 生成随机字符串。

## 插件

运行 `bash launcher-plugins.sh`（Windows：双击 `launcher-plugins.bat`），在打开的页面里选好插件再启动。别人做的插件先放进 `plugins/`，没有这个文件夹就新建一个。自带四个示例插件，不用另外安装：写作背景、P 系主题（三套《女神异闻录》3、4、5 风格的界面）、NovelAI 生图（还在试验，需要 NovelAI 订阅），和星光预设（经原作者授权改编自 ST-PresetAssistant v1.8.0，含提示词、直写/模型写作双 Skill 与悬浮控制窗）。

插件没有沙箱，能读写你的小说和 API key。用别人的插件之前，先看一遍代码，或者让你的 AI 看一遍。使用和制作方法见 [PLUGINS.md](PLUGINS.md)。

## 开发

```bash
cd web
npm ci
cp .env.example .env
npm run dev
```

技术栈是 Next.js、Prisma 和 SQLite，Agent 由 [Pi](https://github.com/earendil-works/pi) 驱动。

## 致谢

- [@ZeroRin](https://github.com/ZeroRin) 提出并实现了最初的 OpenCode Go 支持（[#1](https://github.com/vibe-creator-art/OpenNovelWriter/pull/1)）。
- 界面和交互参考了 Novelcrafter、Codex 和 [MaliangAINovalWriter](https://github.com/Deng-m1/MaliangAINovalWriter)。
- 早期版本使用了 [Cherry Studio](https://github.com/CherryHQ/cherry-studio) 的模型识别代码，并参考了 [CC Switch](https://github.com/farion1231/cc-switch) 的连接切换和 DeepSeek 模型配置。
- P 系主题插件参考了《女神异闻录》3、4、5 的界面设计，没有使用游戏素材。字体来自 [Fontsource](https://fontsource.org) 的开源字体包（OFL 1.1 和 Apache 2.0）。
- NovelAI 插件的提示词手册改编自 [dsh-novelai](https://github.com/ysiguu/dsh-novelai)。
- 星光预设示例插件经原作者 [NoahFoya](https://github.com/NoahFoya/ST-PresetAssistant) 授权改编自 [ST-PresetAssistant](https://github.com/NoahFoya/ST-PresetAssistant) v1.8.0（原始预设内容遵循 `CC BY-NC-ND 4.0` 协议）。

## 许可

[AGPL-3.0](LICENSE)

---

# OpenNovelWriter (English)

A web app for writing long novels with an AI Agent, running on your own computer or server. The Agent can look up the prose, the entries and the story state of the whole book, and helps you continue, revise and keep your notes in order.

> [!WARNING]
> - **Only for yourself, or for friends you trust.** This project is for learning about agents and context management. If you open it to strangers, a malicious user may use prompt injection to steal everyone's novels and API keys, or even other data on the server.
> - **The Agent can run commands on the machine it runs on**, and may wrongly change, overwrite or delete parts of your novel. Back up what matters to you.
> - **Novels are stored in plaintext**, so whoever runs the server can read them.
> - The code was written by AI and may contain bugs. If you want a stable writing tool, use [Novelcrafter](https://www.novelcrafter.com/).
>
> By using this project you acknowledge and accept these risks. It is not responsible for leaked novels, attacks on the server, data loss or other damage caused by commercial or large-scale public use.

## Features

- **Writing**: prose in acts and chapters, with outlines, entries (characters, places, lore), snippets and reference materials.
- **Agent**: searches, continues and edits the prose and the entries in a conversation. Every change to the prose is marked, for you to accept or undo.
- **Story State**: records how characters, moments and facts change through the story, for the Agent to look up.
- **Prompts and Skills**: write your own, or start from the official presets.
- **External workspace**: you can also write your novels with Claude Code, ChatGPT (Codex), Grok Build or Antigravity. Create a workspace from a novel's menu on the bookshelf, then open its folder in the client. The client has to work on the machine this app runs on; for a server, connect with the client's SSH feature.
- **Images**: covers, illustrations and characters, made in the conversation.
- **Import and export**: imports Novelcrafter projects and SillyTavern character cards, exports TXT and DOCX.
- **Plugins**: like game mods, they can change anything.

For models, sign in with a ChatGPT account, enter an API key for OpenAI, Anthropic, Google Gemini, DeepSeek or OpenCode, or connect any endpoint compatible with the OpenAI, Anthropic or Gemini protocol.

## Install and start

You need [Node.js](https://nodejs.org/) 22.19 or newer, and Git.

```bash
git clone https://github.com/vibe-creator-art/OpenNovelWriter.git
cd OpenNovelWriter
bash launcher.sh
```

On Windows, double-click `launcher.bat` instead of running the last line.

The first start installs the dependencies, creates the database and builds the app, which takes a while. Then open <http://localhost:3000>:

1. Register an account.
2. Add your models under Settings → Connections.
3. Create a novel. On the Prompts, Skills and Agent pages, "Clone all" gives you the official presets.

To use another port, run `PORT=3001 bash launcher.sh`.

### Windows: `EPERM: operation not permitted, symlink`

Agent sessions need to create symbolic links, which Windows does not allow by default. Turn on Settings → Privacy & security → For developers → Developer Mode, then start again.

## Update

Run the launcher again. When there is a new version it asks whether to update, then installs dependencies and upgrades the database. If the update converts existing data, it first makes a backup in `backup/`.

- Always update through the launcher. Running the database migrations yourself skips the backup and the conversion of your data.
- It does not update by itself if you changed the source, or on a server without an interactive terminal. Update the code with `git pull` first, then run the launcher.

## Data and backups

| What | Where |
| --- | --- |
| Novels, prompts, accounts and connections | `web/prisma/dev.db` |
| Images | `web/public/uploads/` |
| Agent sessions, Skills, pets, plugin data | macOS: `~/Library/Application Support/OpenNovelWriter`<br>Linux: `~/.local/share/opennovelwriter`<br>Windows: `%APPDATA%\OpenNovelWriter` |
| Settings | `web/.env` |

To make a backup, stop the app and copy all four.

## Settings

Settings are in `web/.env`, which the first start creates. Restart after changing them. If you only use the app on your own computer, you can leave them all as they are.

**Other devices on the same network can reach the app by default. Before others use it, or before you put it on a server, change these:**

| Setting | What it does |
| --- | --- |
| `JWT_SECRET` | Replace it with a long random string. The example value is public, and with it anyone can forge a sign-in. |
| `AI_CREDENTIALS_SECRET` | Encrypts the saved API keys. Replace it with a long random string too, before you add connections: keys saved earlier can no longer be decrypted. |
| `ALLOW_REGISTER` | Set it to `false` to close registration once you have your own account. |
| `SITE_BASIC_AUTH_ENABLED` | Set it to `true` to put one more password in front of the whole site. The name and password go into `SITE_BASIC_AUTH_USERNAME` and `SITE_BASIC_AUTH_PASSWORD`. |

`openssl rand -base64 32` makes a random string.

## Plugins

Run `bash launcher-plugins.sh` (Windows: double-click `launcher-plugins.bat`) and choose your plugins on the page that opens before the app starts. Plugins from other people go into `plugins/` first; create that folder if it is not there. Four bundled examples come with the app and need no installation: a writing background, P-style themes (three looks in the style of Persona 3, 4 and 5), NovelAI images (experimental, needs a NovelAI subscription), and Starlight Preset (adapted with authorization from ST-PresetAssistant v1.8.0, with prompt, direct/model writing skills, and a floating control panel).

Plugins have no sandbox and can read and change your novels and API keys. Read the code of other people's plugins first, or have your AI read it. [PLUGINS.md](PLUGINS.md) explains how to use and make them.

## Development

```bash
cd web
npm ci
cp .env.example .env
npm run dev
```

Built with Next.js, Prisma and SQLite. The Agent runs on [Pi](https://github.com/earendil-works/pi).

## Acknowledgements

- [@ZeroRin](https://github.com/ZeroRin) proposed OpenCode Go support and contributed the first implementation ([#1](https://github.com/vibe-creator-art/OpenNovelWriter/pull/1)).
- The interface and interaction take ideas from Novelcrafter, Codex and [MaliangAINovalWriter](https://github.com/Deng-m1/MaliangAINovalWriter).
- Earlier versions used model detection code from [Cherry Studio](https://github.com/CherryHQ/cherry-studio), and drew on [CC Switch](https://github.com/farion1231/cc-switch) for switching connections and configuring DeepSeek models.
- The P-style themes plugin takes ideas from the interfaces of Persona 3, 4 and 5 and uses no assets from the games. Its fonts are open-source packages from [Fontsource](https://fontsource.org) (OFL 1.1 and Apache 2.0).
- The prompt guide of the NovelAI plugin is adapted from [dsh-novelai](https://github.com/ysiguu/dsh-novelai).
- The Starlight Preset example plugin is adapted with authorization from [ST-PresetAssistant](https://github.com/NoahFoya/ST-PresetAssistant) v1.8.0 by NoahFoya (original preset assets remain under `CC BY-NC-ND 4.0`).

## License

[AGPL-3.0](LICENSE)
