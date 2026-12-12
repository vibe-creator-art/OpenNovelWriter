# OpenNovelWriter

## 警告 / Warnings

**中文**

本项目仅适用于学习 Agent 与上下文管理。Agent 拥有较大的本地权限（可以在服务器上执行命令），可能会修改、覆盖或删除小说内容；使用本项目即视为您已经了解并接受这些风险。

小说内容会被转换为明文，供 Agent 建立索引和读取上下文。如果您使用别人服务器上部署的本项目，您的小说内容对服务器维护者来说是明文可见的。如果您搭建本项目给别人使用，恶意用户可能通过 prompt injection 窃取您或其他使用者的小说内容、Agent 连接的凭据（API key、ChatGPT 登录），甚至窃取服务器上的其他内容。

因此，本项目**仅**适用于自己搭建自己使用，或者只提供给自己信任的朋友使用。因商用或大规模公益使用导致的小说内容泄露、服务器被攻击、数据损坏或其他损失，本项目不承担责任。

此外，本项目代码均由 Codex 编写，可能存在 bug。如果您想要稳定的写作体验，推荐使用 [Novelcrafter](https://www.novelcrafter.com/)。

**English**

This project is intended only for learning about agents and context management. The Agent has broad local permissions (it can run commands on the server) and may modify, overwrite, or delete novel content. By using this project, you acknowledge and accept these risks.

Novel content is converted into plaintext so the Agent can index it and read it as context. If you use an instance hosted on someone else's server, your novel content is visible to that server operator in plaintext. If you host this project for other users, malicious users may use prompt injection to steal your novel content, other users' novel content, Agent connection credentials (API keys, ChatGPT sign-ins), or even other server-side data.

For that reason, this project is **only** suitable for self-hosting for your own use, or for use by friends you personally trust. This project is not responsible for novel-content leaks, server compromise, data loss, or other damage caused by commercial use or large-scale public use.

The code in this project was written by Codex and may contain bugs. If you want a stable writing experience, use [Novelcrafter](https://www.novelcrafter.com/).

## 项目说明

OpenNovelWriter 是一个基于 Next.js、Prisma 和 SQLite 的小说写作实验项目，用于探索 Agent 驱动的小说上下文管理、卷/章两级的正文组织（章内可用分隔线分节）、提示词配置、AI 模型组和 Agent 会话工作流。Agent 会话由 Pi（`@earendil-works/pi-coding-agent`）驱动，随项目依赖一起安装。

本项目使用了 [Cherry Studio](https://github.com/CherryHQ/cherry-studio) 的模型类型判别相关代码，因此采用 Cherry Studio 使用的 AGPL-3.0 License。项目在 UI 和逻辑设计上参考了 Novelcrafter、Codex，以及 [Deng-m1/MaliangAINovalWriter](https://github.com/Deng-m1/MaliangAINovalWriter)。

## 环境要求

- Node.js 22.19.0 或更新版本
- npm
- Git
- Windows 上需要 PowerShell（系统自带）：Agent 会话用它执行命令

## Windows 注意事项

OpenNovelWriter 会为 Agent 会话创建符号链接（symlink），用于把小说上下文等托管文件投影到会话工作区。在 Windows 上，普通进程默认没有创建符号链接的权限，新建或运行 Agent 会话时可能失败，控制台报错类似：

```text
EPERM: operation not permitted, symlink
```

按以下任意一种方式赋予创建符号链接的权限后，重启 VS Code / 终端 / 开发服务器再试：

- **开启开发者模式（推荐）**：设置 → 隐私和安全性 → 开发者选项 → 打开「开发人员模式」。
- **以管理员身份运行**：用「以管理员身份运行」打开 VS Code、PowerShell 或终端，再启动本项目。

## 一键启动（推荐）

首次安装 Node.js 22.19.0 或更新版本后，可以直接使用根目录 launcher；它会检查运行环境、首次安装依赖和数据库、检查 Git 更新，并在检测到更新时显示最新提交名、询问是否更新；依赖变化时重新安装依赖，数据库结构或迁移变化时自动迁移数据库。已有可用构建时会直接启动，代码更新或没有构建时才会重新构建。

- **Windows**：双击 `launcher.bat`。
- **macOS / Linux**：在项目根目录运行：

```bash
./launcher.sh
```

更新带有数据迁移时（从使用 Codex CLI 的旧版本更新、把 AI 连接、模型组并入连接、把片段和细纲从 HTML 转为 Markdown、删除 AI 聊天和场景操作提示词、去掉场景层、把提示词模板转成新的模板语法，或给剧情状态的事实分类），launcher 会先把数据库和技能备份到 `backup/`（旧版本留在 `web/backup/` 里的备份也会挪到这里），再完成迁移；从 Codex CLI 版本更新时，旧的 Codex 会话不会保留；删除 AI 聊天时，每个聊天会连同附图导出成 Markdown，放在这份备份的 `ai-chats/` 里；去掉场景层时，有多个场景的章按顺序合成一章，场景之间留一条分隔线，开了 Embedding 语义检索的小说要在小说设置里点一次「更新全文 Embedding」，补上这些章的向量；提示词模板转成新语法时，无法确认转换前后输出一致的模板保持原样，launcher 会逐条列出，这些提示词在编辑器里显示错误，改好之前不能发送；给剧情状态的事实分类时，原来的谓词正好是新类别之一的事实保留这个类别，其余的记为「未分类」，可以让 Agent 用「预设-修复剧情状态」技能归类，每条事实连同原来的谓词会导出成 Markdown，放在这份备份的 `story-facts/` 里，被生效的出处推翻的事实不再保留，已安装的「预设-修复过期来源」会改名为「预设-修复剧情状态」，技能库里的预设要再点一次「一键克隆」才会换成新内容。若 Git 不存在、网络不可用、当前分支没有上游，或存在未提交的本地代码修改，launcher 会跳过项目代码自动更新并启动当前本地版本。

## 安装依赖

```bash
cd web
npm install
```

首次运行前，创建或确认 `web/.env`。可以从示例文件复制：

```bash
cp .env.example .env
```

本地开发最少只需要配置数据库路径；下面是一个更完整的示例：

```bash
DATABASE_URL="file:./dev.db"
# 可选：生产环境建议设置，未设置时会使用代码默认值
JWT_SECRET="change-this-in-production"
# 可选：未设置时会自动生成并写入本地数据目录
AI_CREDENTIALS_SECRET="change-this-too"
```

可选配置：

```bash
NEXT_PUBLIC_ALLOW_REGISTER=true
ALLOW_REGISTER=true
SITE_BASIC_AUTH_ENABLED=false
SITE_BASIC_AUTH_USERNAME=
SITE_BASIC_AUTH_PASSWORD=
OPENNOVELWRITER_DATA_DIR=
```

初始化数据库：

```bash
npx prisma migrate deploy
npx prisma generate
```

开发时如果需要创建或调整迁移，也可以使用：

```bash
npx prisma migrate dev
```

## 启动项目

开发模式：

```bash
cd web
npm run dev
```

默认访问地址：

```text
http://localhost:3000
```

生产构建与启动：

```bash
cd web
npm run build
npm run start
```

## 更新项目

更新代码与依赖：

```bash
git pull
cd web
npm install
node scripts/data-migration.cjs backup
npx prisma migrate deploy
npx prisma generate
node scripts/data-migration.cjs finish
npm run build
```

两条 `data-migration.cjs` 命令负责一次性数据迁移（从使用 Codex CLI 的旧版本升级、把 AI 连接并入连接、把片段和细纲从 HTML 转为 Markdown、删除 AI 聊天、去掉场景层、把未命名章节的默认标题从「章 N」改成「第 N 章」、把提示词模板转成新的模板语法，以及给剧情状态的事实分类）：`backup` 在有待迁移的数据时先备份数据库和技能，删除 AI 聊天前还会把聊天导出成 Markdown 放进这份备份，给事实分类前还会把每条事实连同它原来的谓词导出成 Markdown 放进这份备份的 `story-facts/`，`finish` 把旧版本留在 `web/backup/` 的备份挪到 `backup/`，再完成 SQL 迁移做不了的部分，其中包括把已安装的「预设-修复过期来源」改名为「预设-修复剧情状态」；迁移完成后再运行不会做任何事。

如果你使用进程管理工具部署，例如 pm2、systemd、Docker 或其他平台，请在构建成功后重启对应服务。

## 致谢

感谢 [CC Switch](https://github.com/farion1231/cc-switch) 项目为 OpenNovelWriter 的 Codex 连接切换与 DeepSeek 模型配置提供代码和模型目录参考。

## License

This project uses the GNU Affero General Public License v3.0, matching the license used by Cherry Studio. See [LICENSE](./LICENSE).

---

## About This Project

OpenNovelWriter is an experimental novel-writing project built with Next.js, Prisma, and SQLite. It explores agent-driven novel context management, act/chapter organization (with section breaks inside a chapter), prompt configuration, AI model groups, and Agent session workflows. Agent sessions run on Pi (`@earendil-works/pi-coding-agent`), which is installed with the project dependencies.

This project uses model-type detection code from [Cherry Studio](https://github.com/CherryHQ/cherry-studio), so it uses the same AGPL-3.0 license as Cherry Studio. Its UI and logic also take inspiration from Novelcrafter, Codex, and [Deng-m1/MaliangAINovalWriter](https://github.com/Deng-m1/MaliangAINovalWriter).

## Requirements

- Node.js 22.19.0 or newer
- npm
- Git
- On Windows, PowerShell (built in): Agent sessions use it to run commands

## Windows Notes

OpenNovelWriter creates symlinks to project managed files such as the novel context into each Agent session workspace. On Windows a non-elevated process has no permission to create symlinks by default, so creating or running an Agent session can fail, with a console error like:

```text
EPERM: operation not permitted, symlink
```

Grant the permission to create symlinks in either of the following ways, then restart VS Code / your terminal / the dev server and try again:

- **Enable Developer Mode (recommended)**: Settings → Privacy & security → For developers → turn on "Developer Mode".
- **Run as Administrator**: open VS Code, PowerShell, or the terminal via "Run as administrator", then start the project.

## One-Click Launcher (Recommended)

After installing Node.js 22.19.0 or newer, use the launcher in the repository root. It checks the runtime, installs dependencies and prepares the database on first run, checks for Git updates, and shows the newest commit message before asking whether to update. It reinstalls dependencies when they change and migrates the database when the schema or migrations change. It starts an existing current build directly and rebuilds only when the code changed or no build exists.

- **Windows**: double-click `launcher.bat`.
- **macOS / Linux**: from the repository root, run:

```bash
./launcher.sh
```

When an update migrates data (from an older version that used the Codex CLI, merging AI connections and model groups into connections, moving snippets and chapter outlines from HTML to Markdown, removing AI chat and the scene operation prompts, removing the scene level, converting prompt templates to the new template syntax, or giving Story State facts categories), the launcher first backs up the database and skills to `backup/` (backups an older version left in `web/backup/` move there too), then runs the migration; when updating from the Codex CLI version, old Codex sessions are not kept; when AI chat is removed, every chat is exported as Markdown with its images to `ai-chats/` in that backup; when scenes are removed, the scenes of a chapter are joined in order with a divider between them, and novels that use embedding retrieval need one "Update all embeddings" in the novel settings to embed those chapters again; when prompt templates are converted, a template whose output cannot be confirmed to stay the same is left as it is and listed by the launcher, and such a prompt shows its errors in the editor and cannot be sent until it is fixed; when Story State facts get categories, a fact whose old predicate is exactly one of the new categories keeps it and every other fact becomes "Unfiled", which the Agent can file with the "预设-修复剧情状态" skill, every fact is exported as Markdown with the predicate it had to `story-facts/` in that backup, facts that a source still in effect had invalidated are not kept, an installed "预设-修复过期来源" is renamed to "预设-修复剧情状态", and the presets in the skill library take their new text only after one more "Clone all". If Git is missing, the network is unavailable, the current branch has no upstream, or tracked local code changes exist, the launcher skips automatic project-code updates and starts the local version.

## Install Dependencies

```bash
cd web
npm install
```

Before the first run, create or check `web/.env`. You can copy the example file:

```bash
cp .env.example .env
```

For local development, the database path is the only required value. A fuller example:

```bash
DATABASE_URL="file:./dev.db"
# Optional: recommended for production, otherwise the code falls back to a default value
JWT_SECRET="change-this-in-production"
# Optional: if omitted, the app auto-generates and stores one in the local data dir
AI_CREDENTIALS_SECRET="change-this-too"
```

Optional settings:

```bash
NEXT_PUBLIC_ALLOW_REGISTER=true
ALLOW_REGISTER=true
SITE_BASIC_AUTH_ENABLED=false
SITE_BASIC_AUTH_USERNAME=
SITE_BASIC_AUTH_PASSWORD=
OPENNOVELWRITER_DATA_DIR=
```

Initialize the database:

```bash
npx prisma migrate deploy
npx prisma generate
```

During development, if you need to create or adjust migrations, use:

```bash
npx prisma migrate dev
```

## Start the Project

Development mode:

```bash
cd web
npm run dev
```

Default URL:

```text
http://localhost:3000
```

Production build and start:

```bash
cd web
npm run build
npm run start
```

## Update the Project

Update code and dependencies:

```bash
git pull
cd web
npm install
node scripts/data-migration.cjs backup
npx prisma migrate deploy
npx prisma generate
node scripts/data-migration.cjs finish
npm run build
```

The two `data-migration.cjs` commands run the one-time data migrations (from the older Codex CLI version, merging AI connections into connections, moving snippets and chapter outlines from HTML to Markdown, removing AI chat, removing the scene level, the Chinese default chapter title changing from "章 N" to "第 N 章", converting prompt templates to the new template syntax, and giving Story State facts categories): `backup` backs up the database and skills when data is about to be migrated, before AI chat is removed also exports the chats as Markdown into that backup, and before facts get categories also exports every fact with the predicate it had as Markdown to `story-facts/` in that backup, and `finish` moves backups an older version left in `web/backup/` to `backup/`, then does what the SQL migrations cannot, which includes giving installed copies of the preset "预设-修复过期来源" its new name "预设-修复剧情状态"; once they have run they do nothing.

If you deploy with pm2, systemd, Docker, or another process manager, restart the corresponding service after the build succeeds.

## Acknowledgements

Thanks to [@ZeroRin](https://github.com/ZeroRin) for proposing OpenCode Go support and contributing the initial implementation in [#1](https://github.com/vibe-creator-art/OpenNovelWriter/pull/1).

Thanks to [CC Switch](https://github.com/farion1231/cc-switch), whose code and model catalog informed OpenNovelWriter's Codex connection switching and DeepSeek model configuration.
