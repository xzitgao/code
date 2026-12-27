# PDF随心截

PDF 页面框选区域 → 按页码/框选顺序裁剪成图片 → 导出 Word（纯图片，不做 OCR 识别）。Windows 桌面应用。

## 功能

- 打开 PDF，在任意页按住拖动框出区域；支持一页多个、跨页多个；框可拖动、可四角缩放、可勾选/删除。
- 右侧框选清单：全选 / 全不选 / 清空，显示页码与占比。
- 导出 Word：先按页码、再按框选先后排序；图片按 PDF 原始尺寸插入，超过 A4 版心宽度时等比缩小；可勾选「每张图片单独一页」。
- 大页数后台预渲染，可见页优先，滚动不卡顿；单页渲染失败不影响其他页。
- 快捷键 `Ctrl+E` 导出；支持命令行带 PDF 路径启动，以及 `--autotest` 自测。

## 技术栈

- 前端：Vue 3 + Vite + TypeScript；PDF 渲染用 `pdfjs-dist`，Word 生成用 `docx`。
- 外壳：Tauri 2（Rust + WebView2），IPC 提供文件读写与启动参数。

## 目录

```
src/
  App.vue              主界面：页面浏览、框选、清单、导出
  style.css            界面样式
  main.ts              应用入口
  env.d.ts             类型声明
  utils/pdf.ts         PDF 打开 / 页面尺寸 / 渲染到 canvas
  utils/crop.ts        归一化区域裁剪、canvas → PNG 字节
  utils/word.ts        docx 组装（按原始尺寸插入图片）
  utils/bridge.ts      Tauri 文件读写、保存对话框、base64 兜底
 src-tauri/
  src/main.rs          IPC 命令：文件大小、读文件（二进制/分块）、写文件、启动参数
  tauri.conf.json      窗口 / 打包配置
  Cargo.toml           Rust 依赖
  capabilities/default.json  权限配置
build-manual.ps1       本地把使用说明 Markdown 转成 Word 的辅助脚本
```

## 开发

```powershell
npm install
npm run dev          # 前端热更新（浏览器可预览；读文件 / 保存需 Tauri）
npx tauri dev       # 桌面窗口开发
```

## 打包

```powershell
npm run build
npx tauri build --bundles nsis
```

## 仓库内容说明

本仓库仅收录可读源码与配置；以下内容**未随仓库上传**，需要时由开发机自带或另行准备：

- 成品可执行文件（`pdfshot.exe` / NSIS 安装包）；
- 应用图标（`icons/`、`logo.png`）；
- 构建产物：`node_modules/`、`dist/`、`release/`、`target/`。
