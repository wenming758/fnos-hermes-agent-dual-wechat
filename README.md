# fnos-hermes-agent-dual-wechat

飞牛 fnOS 上 Hermes Agent 的双微信 / 多微信修复版及其 GitHub 增量更新源。

## 用途

安装包中的「更新 → Hermes Agent 应用」会读取本仓库的：

```
release/latest.json
```

再按清单中的 SHA-256 只覆盖新增或变化的文件。不会重新安装应用，也不会覆盖用户配置、微信凭证、Profile 和会话。

## 目录

- `release/latest.json`：当前发布版本、文件清单与散列。
- `release/payload-<版本>.tar.gz`：更新文件包，更新器下载后校验并解压。
- `payload/`：本地生成的源文件目录，仅用于打包和计算散列，不提交到仓库。
- `tools/build-release.js`：从应用目录生成 `payload/`、更新包、`release/latest.json` 与安装包基线。

## 发布新版本

```bash
node tools/build-release.js <app_final目录> <数字版本号>
git add -A
git commit -m "release: v<版本号>"
git tag v<版本号>
git push origin main --tags
```

## 功能

- 主微信固定保留，点击「+」可继续添加第三、第四及更多微信。
- 每个微信使用独立 Profile、凭证和消息路由。
- 副微信可重新扫码或删除；删除采用本机归档，不永久清除历史。
- 应用更新支持 GitHub 增量覆盖、失败回滚与用户数据隔离。
