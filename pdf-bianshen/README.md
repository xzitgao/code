# PDF变身

PDF 框选 → 文字识别 / 公式识别 / 图片保留 → 按框选顺序导出 Word。Windows 桌面应用，完全离线。

## 功能

- 打开 PDF，在任意页拖框，可一页多个、跨页多个；框可拖动、四角缩放、勾选/删除。
- 每个框可选择「文字 / 公式 / 图片」：文字优先取 PDF 文字层，扫描件走内置 OCR；公式识别为 LaTeX 并转成 Word 原生公式；图片按 PDF 原始尺寸保留。
- 导出顺序支持框选顺序或页码顺序；可选字号、首行缩进、每张图片单独一页；识别结果可手动编辑、重新识别。
- 快捷键 `Ctrl+E` 导出；支持命令行带 PDF 路径启动，以及 `--autotest` / `--formulatest` 自测。

## 技术栈

- 前端：Vue 3 + Vite + TypeScript；PDF 渲染 `pdfjs-dist`，Word 生成 `docx`，公式后处理 `fflate`。
- 外壳：Tauri 2（Rust + WebView2），IPC 提供文件读写、启动参数与日志打点。
- 文字识别：优先读 PDF 文字层（按框内字符切片）；扫描件走内置 PaddleOCR（PP-OCRv4）ONNX，onnxruntime-web（wasm）离线推理。
- 公式识别：内置 Pix2Text-MFR（TrOCR）ONNX，onnxruntime-web 推理出 LaTeX，temml + mathml2omml 转 OMML，导出 Word 原生公式（可双击编辑）。
- 图片：pdf.js 按高 DPI 重渲染后按归一化坐标裁剪，PNG 无损入 Word。

## 目录

```
src/
  App.vue              主界面：页面浏览、框选、类型选择、清单、导出
  style.css            界面样式
  main.ts              应用入口
  env.d.ts             类型声明
  utils/pdf.ts         PDF 打开 / 渲染 / 文字层提取（extractTextInRegion）
  utils/crop.ts        归一化坐标裁剪、canvas → PNG
  utils/ocr.ts         内置 PaddleOCR 引擎（det 定位单行 + rec 逐行识别 + 低置信度重试）
  utils/text.ts        识别文本清洗、逐行合并成段落
  utils/formula.ts     公式识别：模型加载、384×384 预处理、贪心解码、LaTeX 清洗
  utils/math.ts        LaTeX → MathML（temml）→ OMML（mathml2omml）
  utils/word.ts        docx 组装（文字段落 + 公式块 + 原尺寸图片）
  utils/bridge.ts      Tauri 文件读写、保存对话框、日志打点
src-tauri/
  src/main.rs          IPC 命令：文件大小、读文件（二进制/分块）、写文件、启动参数、日志
  tauri.conf.json      窗口 / 打包配置（NSIS，currentUser）
  Cargo.toml           Rust 依赖与发布裁剪配置
  capabilities/default.json  权限配置
tools/
  prepare-ocr-assets.mjs  检查 / 补齐 PP-OCR 资源（prebuild 自动执行）
  make_icon.py         图标生成（行楷「念」+ 渐变圆角底）
  md-to-docx.ps1        说明文档转 Word
```

## 内置识别引擎

- 文字模型来自 PP-OCRv4：`det.onnx`（DB 检测）、`rec.onnx`（SVTR/CRNN 识别）、`keys.txt`（字典）。det 来自 `monkt/paddleocr-onnx`，rec 来自 `SWHL/RapidOCR`（PP-OCRv4 ch mobile），字典为 PaddleOCR 官方 `ppocr_keys_v1.txt`。
- 推理流程：整块裁切图 → det 缩到长边 960（32 的倍数，等比不拉伸）→ 概率图二值化 + 连通域 → 外接矩形按面积/周长外扩 → 逐行裁到高 48 → rec CTC 贪心解码 → 按行归组拼段落。
- 单行识别对裁切敏感：主尝试上下各留 0.5 倍行高，平均置信度 < 0.93 时再用 0.8 / 0.25 倍留白各跑一次，取置信度最高的结果。
- 公式模型 `breezedeus/pix2text-mfr`（DeiT 编码器 + RoBERTa 解码器），只用 ONNX 三个文件，走 onnxruntime-web/wasm（`numThreads=1`）。首次识别按需加载约 2 秒，单条 1～3 秒。

## 开发

```powershell
npm install
npm run dev            # 前端热更新（浏览器可预览；读文件 / 识别 / 保存需 Tauri）
npx tauri dev         # 桌面窗口开发
```

## 打包

```powershell
# 直接出安装包（自动跑 npm run build 与 cargo build --release，带 custom-protocol 特性）
npx tauri build --bundles nsis -- --offline

# 只要可执行文件
npm run build
cd src-tauri
cargo build --release --offline --features custom-protocol
# 产物：src-tauri/target/release/pdfbianshen.exe（分发时可改名 PDF变身.exe）
```

注意：手动 `cargo build` 必须带 `--features custom-protocol`，否则启动窗口会显示「localhost 拒绝连接」。

## 自测

```powershell
pdfbianshen.exe <输入.pdf> --autotest <输出.docx>      # 文字层 + 图片链路
pdfbianshen.exe <输入.pdf> --formulatest <输出.docx>   # 公式识别链路
```

运行日志写在 `%TEMP%\pdfbianshen.log`。

## 仓库内容说明

本仓库仅收录可读源码与配置；以下内容**未随仓库上传**，需要时由开发机自带或另行准备：

- 成品可执行文件（`pdfbianshen.exe` / NSIS 安装包）；
- 识别模型与运行时资源：`public/ocr/ppocr/`（det/rec/keys）、`public/formula/`（encoder/decoder/tokenizer）、`public/ort/`（wasm 内核）；
- 应用图标（`src-tauri/icons/`、`src/assets/logo.png`）；
- 构建产物：`node_modules/`、`dist/`、`release/`、`target/`、`scratch/`。
