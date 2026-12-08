# 寻书斋 · 个人中文网文推荐系统

一个专攻中文网文口味、情感拉扯与后期避雷的轻量网页推荐系统，支持 **GitHub Pages 纯静态在线使用** 与 **本地服务持久化运行** 双模式。

## 在线访问与仓库现状

- **GitHub Pages**：<https://oldyears.github.io/novel-recommender/>（部署分支：`main` 根目录，状态：`built`）
- **GitHub 仓库**：<https://github.com/oldyears/novel-recommender>

## 核心功能

1. **自然语言 + 参照书双向找书**：
   - 支持直接输入自然语言需求（如「古风江湖庙堂，女主拉扯，不发刀、不要后期掉线」）。
   - 支持勾选**正向参照书**（「类似这几本」）与**负向参照书**（「避开这种风格」）。
2. **网文专属避雷过滤**：
   - 内置**完结状态、女主模式（单女主 / 双女主 / 精简多女主 / 大后宫 / 无女主）、质量曲线（前/中/后期评分与结局类型）**以及**黑名单雷点**（死女/发刀、原女主掉线、后期崩盘、NTR/擦边、油腻文抄、谜语人/文青病、太监断更、系统流）。
   - 自动展示每本书的「女主与拉扯看点」与「提前排雷」，并在折叠区说明被过滤书籍的触发原因。
3. **双运行模式（纯静态 + 本地服务）**：
   - **GitHub Pages 纯静态模式**（`ui/storage.js` 自动降级）：首次打开拉取 `./data/seed_books.json` 与 `./data/seed_profile.json` 初始化，所有书籍修改、评分笔记、口味档案与可选 API Key 均保存在当前浏览器的 `localStorage` 中（不上传仓库）；点击「AI 扩展寻书」时由浏览器直连 OpenAI 兼容接口（需接口支持 CORS），也支持一键「复制提示词」到外部 AI 使用。
   - **本地服务模式**（`server.py`）：提供本地文件持久化（写入 `data/books.json`、`data/profile.json`、`data/settings.json`，均已加入 `.gitignore`）以及无 CORS 限制的 `/api/ai-recommend` 代理转发。
   - 两种模式均支持随时通过「导出 / 导入 `.json`」迁移备份个人书库与口味档案。

## 目录结构

- `index.html` / `styles.css`：前端页面与书斋风格样式（使用相对路径，兼容 GitHub Pages 子路径）
- `core/recommender.js`：纯 JS 意图解析、相似度评分、避雷过滤与 AI 提示词构建引擎
- `ui/app.js` / `ui/storage.js`：前端交互与「本地服务 / 纯静态 `localStorage`」双模式存储适配
- `data/seed_books.json` / `data/seed_profile.json`：预置精选网文种子库与初始口味档案
- `server.py` / `start.sh`：零依赖 Python 3 标准库本地服务与一键启动脚本
- `tests/`：核心推荐算法、静态模式持久化与服务端接口测试

## 本地启动

```bash
cd /Users/bytedance/CodeFiles/novel-recommender
./start.sh
```

或直接运行：

```bash
python3 server.py
```

启动后在浏览器访问 `http://127.0.0.1:8765`。

## 运行测试

```bash
node --check core/recommender.js && node --check ui/storage.js && node --check ui/app.js
node --test tests/recommender.test.js tests/storage.test.js
python3 -m unittest discover -s tests -p "test_*.py"
```
