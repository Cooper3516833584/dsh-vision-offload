# dsh-vision-offload — 为纯文本模型补上「图片粘贴/拖入」（常驻插件）

让纯文本主模型（如 deepseek-v4-pro）在用户**拖入 / 粘贴图片**时不报「当前模型不支持图片」，
而是把图片落盘成 `.b64`，把路径作为**纯文本**放进输入框，用户自己写 prompt、手动发送，
模型再通过 `vision` 技能读图并按 prompt 处理。附带输入框上方的缩略图预览。

与 `vision` 技能一样，本插件**安装后常驻**（写入 `profiles/`，重启后仍在），不再需要
`cordis_define`/`cordis_run` 的临时动态插件方式。

## 目录结构

```
dsh-vision-offload/
├─ package.json            # 双面包：main=宿主半，exports["./client"]=客户端半，dsh.client=web
├─ lib/
│  ├─ index.js             # 宿主半：POST /vision-offload 路由（写 .b64，返回路径）
│  └─ client.js            # 客户端半：拦截 paste/drop + 缩略图 + 路径标记（已打包为 bundle）
├─ cordis.patch.yml.example  # 注册条目示例
└─ README.md
```

## 安装（三步）

1. 把整个 `dsh-vision-offload` 目录拷到目标 harness 的全局插件目录：

   ```
   $DSH_HOME/profiles/node_modules/dsh-vision-offload/
   ```

2. 在目标 profile 的补丁层里注册（追加 `cordis.patch.yml.example` 的内容，例如 `web` profile）：

   ```yaml
   # $DSH_HOME/profiles/web/cordis.patch.yml
   - insert:
       - id: vision-offload
         name: dsh-vision-offload
   ```

3. 重启 harness（web 服务）。客户端 bundle 会被 `dsh.client` 扫描自动发现并服务，无需额外构建。

## 依赖

- **vision 技能**（配套包 `vision-skill`）：模型读 `.b64` 用，必须装。
- **dsh-vision-housekeeping**（可选）：按 1 天留存清理 `vision-attachments/`，没有它 `.b64` 会堆积。
- harness 需运行 `web` profile（有 `webServer` 服务与浏览器壳）。

## 工作原理（为何不依赖构建期 Remote 服务）

- 宿主半用 `ctx.get('webServer').register(...)` 注册一个普通 HTTP 路由 `POST /vision-offload`，
  把 `{b64, name}` 写进 `$DSH_HOME/vision-attachments/*.b64` 并返回绝对路径。
- 客户端半是已打包的 `window.__ModuleLoader__.load({...})` bundle，拦截 paste/drop，
  用浏览器原生 `fetch('/vision-offload', ...)` 调宿主路由拿到路径，再 `setDraft` 追加标记。
- 这样绕开了 DSH「客户端→宿主 RPC 必须构建期生成 Remote 服务」的限制，用户插件即可常驻。

## 注意

- 只对 png/jpeg/webp/gif 生效；非图片的粘贴/拖放完全不受影响。
- 原生缩略图 chip 与「图片块发送」绑定，会被文本模型在 `session.prompt` 拒绝，所以缩略图是插件自绘的。
- 首次安装后需重启才能生效；若改动了 `lib/client.js`，重启后会自动按新内容重新哈希并加载。
