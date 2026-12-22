# 星弦 · Starlight Score

**把喜欢的旋律，变成指尖的星光。** 一个在浏览器里本地运行的「音频 → 光遇 15 键乐谱」工具：AI 听音、自动适配、试听、双谱面查看、导出 SkyStudio `.txt` 与高清谱图。

- **在线试用**：<https://engernages-lab.github.io/03/>
- **仓库**：<https://github.com/engernages-lab/03>
- **形态**：纯静态前端（Vite + React + TypeScript），无后端，无数据库，不需要登录。

> 本项目是独立第三方工具，与 thatgamecompany 无关。请只处理你拥有权利或已获授权的音频；扒谱结果仅供个人学习与交流。

![星弦首页](docs/screenshots/home.png)

## 它解决什么问题

做光遇琴谱，通常有两道门槛：先把音频变成音符，再把音符塞进只有 15 个白键的光遇键盘。星弦把这条链路做成了一个网页：

1. **上传音频**：MP3 / WAV / M4A / AAC / OGG / OPUS / FLAC / WebM / MP4 音轨等，只要浏览器能解码就能读。也可以直接试用内置示例曲。
2. **AI 听音辨谱**：Spotify 的 [Basic Pitch](https://github.com/spotify/basic-pitch-ts) 模型通过 TensorFlow.js 在浏览器里推理，输出真实的音高、起音和时值，不使用模板或虚假音符。
3. **自动适配光遇 15 键**：借助 MIT 开源的 [muscriptor2sky](https://github.com/eeesssr/muscriptor2sky) Rust/WASM 转换核心，自动移调、折叠八度、吸附半音、按复音上限裁剪，并返回每一步的明细。
4. **试听与微调**：用浏览器内置 Web Audio 合成试听；切换「单音 / 2 音 / 3 音 / 4 音 / 不限」复音上限或关闭「自动移调」后会重新适配，不需要重新识别音频。
5. **双谱面与导出**：
   - 键位谱：每个 5×3 小键盘代表一个时间点，亮起的格子就是要按的键。
   - 数字谱：`1–7` 对应 do–si，撇号表示高八度；同列为和弦，`0` 为休止。
   - 导出 **SkyStudio `.txt`**（UTF-16LE + BOM，可直接导入 SkyStudio 或兼容工具）。
   - 导出当前视图的 **PNG 高清长图**（2× 画布，超长时自动降采样避免超出浏览器画布上限）。
6. **我的乐谱**：自动保存在浏览器 `localStorage`（最多 12 份），刷新/重开后仍可打开、导出。

> 页面流程与「键位谱 / 数字谱」双视图参考了 [西西乐谱 skylni.cn](https://skylni.cn/)；识别与转换核心来自上述开源项目。界面、适配层、画布渲染、试听与导出逻辑为本项目实现。

## 功能截图

| 键位谱工作台 | 数字谱工作台 |
| --- | --- |
| ![键位谱](docs/screenshots/result-grid.png) | ![数字谱](docs/screenshots/result-numbers.png) |

## 快速开始

要求 Node.js ≥ 20（开发时使用 Node 24）。

```bash
npm install
npm run dev       # 本地开发，默认 http://localhost:5173
npm test          # 25 个单元 / 组件测试
npm run lint      # oxlint
npm run build     # 生成 dist/
npm run preview   # 预览生产构建
```

首次识别时浏览器会加载 Basic Pitch 模型（约 2 MB 资源）。模型、WASM 核心和示例音频都随站点静态托管，但推理仍然发生在当前浏览器标签页内。

## 识别与导出流程

```text
音频文件
  │  Web Audio decodeAudioData（浏览器解码，支持多种容器/编码）
  ▼
单声道 22.05 kHz PCM
  │  Basic Pitch（TensorFlow.js，本地推理）
  ▼
原始音符事件：音高 / 起音 / 时值 / 置信度
  │  @tonejs/midi 生成标准 MIDI
  ▼
muscriptor2sky 2.1.0（Rust → WebAssembly）
  │  自动移调 / 八度折叠 / 半音吸附 / 同键合并 / 复音限制
  ▼
15 键光遇谱（key 0–14、时间戳、映射明细）
  ├─ 键位谱 / 数字谱 Canvas 渲染（同一份音符数据）
  ├─ Web Audio 合成试听（按 SkyStudio 毫秒时间）
  ├─ SkyStudio .txt（UTF-16LE + BOM）
  └─ PNG 长图（键位谱或数字谱）
```

### 15 键编号约定

键名与 SkyStudio 一致，从 0 开始编号：

```text
1Key0  1Key1  1Key2  1Key3  1Key4      → 数字谱 1  2  3  4  5
1Key5  1Key6  1Key7  1Key8  1Key9      → 数字谱 6  7  1' 2' 3'
1Key10 1Key11 1Key12 1Key13 1Key14     → 数字谱 4' 5' 6' 7' 1''
```

对应 MIDI 音高范围为 C4 (60)–C6 (84)。MIDI 输入来自模型实际识别结果，适配过程只做移调、折叠、吸附、合并与上限裁剪，不会凭空生成音符。

## 目录结构

```text
starlight-score/
├─ src/
│  ├─ App.tsx                 # 状态机：上传 → 识别 → 适配 → 结果/曲库
│  ├─ components/             # 首页、上传、进度、结果、双谱面画布、曲库、帮助
│  ├─ hooks/useScorePlayer.ts # Web Audio 调度与试听
│  ├─ lib/
│  │  ├─ audio.ts             # 音频解码、单声道混合、重采样、波形
│  │  ├─ transcribe.ts        # Basic Pitch 推理与音符清洗
│  │  ├─ sky.ts               # MIDI 构造、15 键适配、SkyStudio 导出
│  │  ├─ scoreLayout.ts       # 时间分组、休止列压缩、映射明细
│  │  ├─ canvas.ts            # 键位谱 / 数字谱 Canvas 渲染
│  │  ├─ storage.ts           # 「我的乐谱」localStorage
│  │  └─ ...                  # 类型、常量、格式化、下载、测试
│  └─ index.css               # 视觉系统与响应式布局
├─ public/
│  ├─ basic-pitch/            # Basic Pitch 模型（model.json + 权重）
│  ├─ vendor/sky-core.js      # muscriptor2sky 2.1.0 Rust/WASM 核心
│  ├─ demo-c-major.mp3        # 内置示例曲
│  └─ LICENSE-*.txt           # 上游许可证
├─ docs/screenshots/
├─ .github/workflows/deploy-pages.yml
└─ README.md / LICENSE / THIRD_PARTY_NOTICES.md
```

## 适配设置的边界

- **识别的边界**：Basic Pitch 是复音识别模型，不是万能听写。单件乐器、清晰旋律、干净背景效果最好；复杂混音、失真吉他、多人合唱、强鼓点容易多音或少音。页面会明确提示「AI 扒谱可能包含错音或泛音」。
- **15 键的边界**：光遇 15 键只有 C 大调白键。原曲里的黑键只能吸附到相邻白键，超出 C4–C6 的音会八度折叠或受移调影响；适配明细会显示「精确 / 八度折叠 / 半音吸附 / 同键合并 / 复音丢弃」的数量。
- **复音上限**：默认 3 音（推荐）。设为「单音」会丢掉所有同时发声的额外音符，适合纯旋律版本；设置为「不限」可能得到超过双手可弹的和弦。
- **时长限制**：单个文件 ≤ 50 MB，音频 ≤ 5 分钟，原始音符上限 6000 个（超出时按置信度与时长保留排名靠前者，再交给适配核心）。过长的音频耗时明显增加，建议截取片段。
- **隐私**：音频解码与模型推理都在浏览器本地完成；项目没有后端接口，也没有把音频上传到任何服务器的代码。首次加载模型/核心资源和示例曲会请求本站静态文件。
- **不伪造结果**：识别失败、静音、无可用音符都会返回明确错误；不会用模板或随机音符填充结果。BPM 也只作为页面/导出信息由真实 MIDI/时间网格推导，不做「看起来像」的假动画进度。

## 测试与验收

```text
npm run lint   → 0 warnings, 0 errors
npm test       → 7 个测试文件，25 个用例全部通过
npm run build  → 生产构建通过
```

已手工完成的端到端验证（本地开发服务器 + Playwright/Chromium 真实浏览器）：

- 内置示例曲（MP3）→ 解码 → Basic Pitch 推理 → 15 键适配 → 键位谱/数字谱渲染，无控制台错误。
- 上传自合成 WAV（18.6 秒，含和声）→ 15.2 秒内生成 71 个成谱音符；当前映射明细 51 精确 / 18 八度折叠 / 2 半音吸附 / 15 同键合并 / 10 复音丢弃。
- 上传 M4A、OGG、WAV 文件均成功解码；其中 M4A 样本因内容没有清晰旋律，页面正确给出「没有识别到清晰的音符」错误。
- 试听：播放/停止、播放头高亮与进度推进正常。
- 导出：SkyStudio `.txt` 带 UTF-16LE BOM，JSON 可解析；PNG 数字谱 2200×692 正常下载。
- 交互：切换数字谱、复音上限改为「单音」后重新适配、修改曲名、刷新后从「我的乐谱」重新打开、删除/返回上传页。
- 移动端 390 px 视口：无页面级横向溢出；键位谱画布可横向滚动查看。

> 这些是本机 Chromium 的验证记录，不是对所有浏览器、所有音频的保证。CI 运行 lint、单元测试与生产构建。

## 部署（GitHub Pages）

仓库的 `main` 分支通过 [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml) 构建并部署到 GitHub Pages。`vite.config.ts` 使用相对 `base: './'`，因此同一个 `dist/` 可以放在域名根目录或 `/<repo>/` 子路径。

```bash
npm ci
npm run build
# 将 dist/ 发布到任意静态托管即可
```

## 上游项目与许可证

| 组件 | 用途 | 许可证 | 位置 |
| --- | --- | --- | --- |
| [Spotify Basic Pitch (TypeScript)](https://github.com/spotify/basic-pitch-ts) | 本地音频转音符推理模型 | Apache-2.0 | `public/basic-pitch/`、`public/vendor/LICENSE-basic-pitch.txt` |
| [muscriptor2sky](https://github.com/eeesssr/muscriptor2sky) 2.1.0 | MIDI → 光遇 15 键 → SkyStudio 琴谱 / 图片核心 | MIT | `public/vendor/sky-core.js`、`public/vendor/LICENSE-muscriptor2sky.txt` |
| [@tonejs/midi](https://github.com/Tonejs/Midi) | 把识别结果序列化为 MIDI | MIT | npm 依赖 |
| [TensorFlow.js](https://github.com/tensorflow/tfjs) | 在浏览器中运行模型 | Apache-2.0 | npm 依赖 |
| [Lucide](https://lucide.dev/) | 界面图标 | ISC | npm 依赖 |
| [西西乐谱 skylni.cn](https://skylni.cn/) | 产品流程与「键位谱 / 数字谱」双视图参考 | 仅参考，不包含其代码/素材 | — |

完整许可证与版权说明见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)。本项目自身代码以 MIT 许可证发布。

## 说明与后续

这是便于尽快试用的 **V0.1 初级版本**：核心的「上传音频 → AI 识别 → 光遇 15 键适配 → 双谱面 → 试听 → 导出」已经完整贯通。尚未包含：人工逐音编辑、多轨分离、速度估计/节拍网格对齐、自建曲库搜索、登录与云同步、PWA 离线缓存。这些可以作为下一阶段迭代方向，而不影响当前版本的真实可用性。
