# 键盘天空 · 运行时资源

这些文件来自 [Keyboard Skies](https://github.com/kevintngo/keyboard-skies)（作者 kevintngo）的构建产物 `docs/`。

- 代码（`src/scene/skies/*`、`shared/skies/*`）是 MIT 许可。
- **模型、贴图、字体、音频、名称不在 MIT 范围内**（见原仓库 README 的 License 段与 `Sources.md`）。
  本项目在自己的房间里直接使用这些资源，属于内部原型范围；对外发布前需要重做资产或取得作者授权。

| 文件 | 用途 | 大小 |
| ---- | ---- | ---- |
| `scene.bin` | 桌面端场景（gzip，57 个 mesh / 31 万三角） | 4.6 MB |
| `pocket.bin` | 手机端减面场景 | 2.3 MB |
| `orchestra.bin` | 24kHz 采样与 foley（gzip） | 1.2 MB |
| `*.webp` | 桌面贴图（Poly Haven CC0） | 2.9 MB |
| `m-*.webp` | 手机贴图（512px） | 0.5 MB |
| `dm-sans.woff2` | 键帽字母字体（OFL） | 37 KB |
| `art.json` | 运行时清单：路径 + 音频 bank/foley 偏移 | 2.5 KB |
