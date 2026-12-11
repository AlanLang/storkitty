---
name: deploy
description: 把 storkitty 的当前代码（包括未提交的改动）部署到 SSH 主机 docker 上的 systemd 服务。在本机 Mac 交叉编译 x86_64 Linux 二进制和前端，上传后备份、替换、重启，健康检查失败会自动回滚。用户说"部署"、"重新部署"、"发布到 docker"、"更新线上/服务器上的 storkitty"或 /deploy 时使用；也用于回滚到某个备份。
---

# 部署 storkitty 到 ssh docker

## 部署环境

- SSH 主机 `docker`：x86_64 Debian trixie（glibc 2.41）。虽然叫 docker，但服务**不是**容器，而是 systemd 服务。
- 服务：`storkitty.service`，以 `alan` 用户运行，`WorkingDirectory=/opt/storkitty`。
- `/opt/storkitty` 目录：
  - `storkitty`：二进制
  - `web/`：前端
  - `.env`：配置，含 `PORT`
  - `data/`、`data.db`：用户数据，**绝对不要动**
  - `backup-<时间>/`：每次部署前的备份
- `alan` 在服务器上有免密 sudo，但不在 docker 组里。服务器上没有 rsync、rust、bun。

## 原则

- **只在本机构建**，不要在服务器上编译（包括用 `sudo docker run rust ...`）。服务器只接收构建好的二进制和 `web/`。
- 部署的是当前工作区，未提交的改动也会一起部署。脚本会列出这些改动，汇报结果时要告诉用户。
- 动服务前先备份。

## 部署

```bash
.claude/skills/deploy/scripts/deploy.sh
```

脚本依次执行：

1. **检查本机工具**：bun、rustup（在 `/opt/homebrew/opt/rustup/bin`，不在默认 PATH 里，脚本会自动加上）、zig、cargo-zigbuild。缺什么会提示安装命令，可以直接安装。
2. **准备 OpenSSL**：`webauthn-rs` 依赖 OpenSSL。首次运行会下载 Debian bookworm amd64 的 `libssl3` 和 `libssl-dev`，缓存到 `~/.cache/storkitty-deploy/openssl-amd64`。
3. **构建**：`bun run build` 构建前端，然后 `cargo zigbuild --release --target x86_64-unknown-linux-gnu.2.36` 编译后端。
4. **上传**：用 tar 走 ssh，放到 `/tmp/storkitty-release-<时间>`。
5. **远端部署**：
   - 先用 `ldd` 检查动态库，有缺失就直接中止，服务不受影响。
   - 备份 `storkitty` 和 `web/`，然后停服务、替换、启动。
   - 轮询 `/api/test`，期望返回 `Hello, World!`。超时就自动回滚并退出码非 0。

只想验证能不能编译过，用 `--build-only`。可以用环境变量 `DEPLOY_HOST`、`DEPLOY_DIR`、`SERVICE` 改目标。

构建大约需要 1 分钟（首次更久），调用时 timeout 给足（600000ms）。

## 部署后验证

脚本只检查了后端。改了前端的话，再确认新代码确实上线了：在服务器 `web/static/js` 下 grep 新增的标识符。路由页面会被拆成按需加载的 `async/*.js`，首页引用的主包里可能搜不到。

## 回滚

```bash
ssh docker 'cd /opt/storkitty && ls -d backup-*'   # 选一个备份
ssh docker 'set -e; cd /opt/storkitty; B=backup-XXXXXXXX-XXXXXX; sudo systemctl stop storkitty; rm -rf web; cp -a $B/web ./web; install -m 775 $B/storkitty ./storkitty; sudo systemctl start storkitty'
```

## 汇报

告诉用户：

- 部署的提交，以及有没有带上未提交的改动
- 服务状态和健康检查结果
- 备份目录

备份会越积越多，但不要自动删除。数量多了提醒用户清理。
