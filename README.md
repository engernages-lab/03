# 星弦 · Starlight Score

**把喜欢的旋律，变成指尖的星光。** 一个在浏览器里本地运行的「音频 → 光遇 15 键乐谱」工具：AI 听音、自动适配、分页排版、试听、导出可打印的谱图与 SkyStudio `.txt`。

- **在线试用**：<https://engernages-lab.github.io/03/>
- **仓库**：<https://github.com/engernages-lab/03>
- **形态**：纯静态前端（Vite + React + TypeScript），无后端、无数据库、不需要登录。
- **当前版本**：V0.2.1（分页排版、多页导出与统一粉 / 蓝谱面配色）。

> 本项目是独立第三方工具，与 thatgamecompany 无关。请只处理你拥有权利或已获授权的音频；扒谱结果仅供个人学习与交流。

![星弦首页](docs/screenshots/home.png)

## 它解决什么问题

做光遇琴谱，通常有两道门槛：先把音频变成音符，再把音符塞进只有 15 个白键的光遇键盘。星弦把这条链路做成了一个网页：

1. **上传音频**：MP3 / WAV / M4A / AAC / OGG / OPUS / FLAC / WebM / MP4 音轨等，只要浏览器能解码就能读。也可以直接试用内置示例曲。
2. **AI 听音辨谱**：Spotify 的 [Basic Pitch](https://github.com/spotify/basic-pitch-ts) 模型通过 TensorFlow.js 在浏览器里推理，输出真实的音高、起音和时值，不使用模板或虚假音符。
3. **自动适配光遇 15 键**：借助 MIT 开源的 [muscriptor2sky](https://github.com/eeesssr/muscriptor2sky) Rust/WASM 转换核心，自动移调、折叠八度、吸附半音、按复音上限裁剪，并返回每一步的明细。
4. **试听与微调**：用浏览器内置 Web Audio 合成试听；切换「单音 / 2 音 / 3 音 / 4 音 / 不限」复音上限或关闭「自动移调」后会重新适配，不需要重新识别音频。
5. **双谱面与分页排版**：
   - 键位谱：每个 5×3 小键盘代表一个时间点，亮起的格子就是要按的键。
   - 数字谱：`1–7` 对应 do–si，撇号表示高八度；同列为和弦，`0` 为休止。
   - **页面排版可调**：键位谱默认每页 **6 列 × 12 行**，数字谱默认每页 **10 列 × 16 行**；两套列数和行数都可在结果页下拉调整。
   - 预览按页显示，支持上一页 / 下一页；试听时会跟随播放头自动翻页。
   - **配色统一、可切换**：谱面只保留一个主色——**粉色**或**蓝色**二选一。所有亮格、数字与强调线统一使用主色，空格与边框使用中性灰/浅灰蓝，不再按行使用粉、紫、青三种颜色；该配色同时作用于键位谱与数字谱，并用于预览和 PNG 导出。
6. **导出**：
   - **单页谱图**：按当前视图导出 2× 高清 PNG。
   - **多页谱图**：自动把每页分别导出为 PNG，并打成 ZIP（每个 PNG 仍保持同一页尺寸，方便按页查看/打印）。
   - **SkyStudio `.txt`**：UTF-16LE + BOM，可直接导入 SkyStudio 或兼容光遇弹琴工具；分页只影响图片，不会改写 `.txt` 的完整毫秒时间。
7. **我的乐谱**：自动保存在浏览器 `localStorage`（最多 12 份），刷新/重开后仍可打开、导出。排版偏好也单独记忆。


## 功能截图

| 键位谱工作台 | 数字谱工作台 |
| --- | --- |
| ![键位谱工作台](docs/screenshots/result-grid.png) | ![数字谱工作台](docs/screenshots/result-numbers.png) |

**分页导出示例**（键位谱 6×12；数字谱 10×16）：

<img src="docs/screenshots/export-grid-6x12.png" alt="键位谱导出示例：每页 6 列 × 12 行" width="380" /> <img src="docs/screenshots/export-numbers-10x16.png" alt="数字谱导出示例：每页 10 列 × 16 行" width="380" />

## 分页排版与导出规则

- 一「列」= 一个时间事件列（同一时刻的音符/和弦占同一列；长停顿用「休」列分隔）。所以「6 列 × 12 行」= 每页最多 72 个时间列，契合参考图里的 6×12 键位格。
- **页面尺寸固定**：不满的行/列不会改变页面尺寸，末页不足会自动留白，这样同一首曲子的每页 PNG 尺寸一致。
- 默认和可选范围：
  - 键位谱：列 `4–10`，行 `6–16`；默认 `6 × 12`，导出单页 2640 × 3716 px。
  - 数字谱：列 `8–16`，行 `8–24`；默认 `10 × 16`，导出单页 2400 × 3044 px。
  - 其余组合会按列数自动缩放格内字号与格宽，页面高度随行数变化。
- 调整排版不会重新识别音频，也不会改变导出 `.txt` 的时间；它只影响预览和 PNG/ZIP。
- 页面排版保存在 `localStorage`（`starlight-score.layout.v1`），刷新后沿用。
- 多页时导出按钮显示「导出谱图 ZIP」，文件名形如 `曲名-键位谱-共2页.zip`，内部是 `曲名-键位谱-第1页.png` 等；单页时直接下载 PNG。
- 没有多页时（或设置成足够大的列×行），就是单张 PNG。

> 说明：目前所有列都是算法自动生成的事件列；可以设置列数/行数控制每页大小，但还不能像排版软件那样按小节手动换页。

## 谱面配色规则

- 结果页「页面排版」里有「配色：粉色 / 蓝色」切换；点击后预览立即重绘。
- 两种配色都是**单色主色 + 中性底色**：
  - 粉色：亮格/数字用玫粉色（`#ef4d91` 系），纸面是极浅暖白；
  - 蓝色：亮格/数字用天蓝/钴蓝（`#3d7ef0` 系），纸面是极浅冷白。
- 键位谱中所有三行格子使用同一种主色，不再按行区分颜色；数字谱中所有音符（包括高音）也统一用主色，八度仍用撇号区分。
- 预览画布、首页示意图、曲库缩略图以及导出的 PNG/ZIP 都会同步使用所选主色；`.txt` 文件不含颜色信息，不受影响。
- 配色偏好保存在 `localStorage`（`starlight-score.palette.v1`），刷新后沿用。

## 从音乐 App 导入的边界（QQ音乐 / 网易云音乐）

这个需求有一个现实限制，项目里**不会假装已经做到**：

- ❌ 不能在这个纯静态网页里直接登录 QQ音乐 / 网易云音乐账号、读取你的在线曲库或直接拉取歌曲音频。这需要音乐平台的官方开放平台授权、OAuth、服务端回调域名与音频授权，不是前端单方面能接上的。
- ❌ 不支持网易云 `.ncm`、QQ音乐 `.qmc / .mflac / .mgg` 等加密缓存，也不尝试绕过版权保护。遇到这些后缀时页面会明确提示原因。
- ✅ 已提供「从音乐 App 导入」面板：在 QQ音乐 / 网易云音乐里把你**有权下载/导出**的歌曲保存成普通音频（MP3 / FLAC / M4A / WAV 等）后，用「选择本地音乐」或拖拽直接导入；内置每个平台的操作说明。
- ✅ 音频选择是浏览器本地文件选择器，文件不会上传到任何服务器。

如果后续要接真正的账号曲库，需要平台侧开放接口/授权与应用审核；界面上预留的文案已经说明了这一点。

## 功能截图之外的已实现细节

- **音频 App 加密格式检测**：`.ncm`、`.qmc*`、`.qmcflac`、`.mflac*`、`.mgg*`、`.kgm` 等会被识别并提示，而不是笼统报“格式不支持”。
- **长音频保护**：单文件 ≤ 50 MB、音频 ≤ 5 分钟、原始识别音符 ≤ 6000 个（超出时按置信度与持续时长保留）。
- **页面状态**：单页/多页导出；翻页时回到顶部；试听参数改变后重新适配仍保留当前曲名与作者；导出使用当前曲名生成文件名。
- **其他**：`public/.nojekyll` 让 GitHub Pages 直接发布静态页；Vite `base: './'` 同时适配 Pages 子路径和普通静态托管。

## 快速开始

要求 Node.js ≥ 20（开发与 CI 使用 Node 24）。

```bash
npm install
npm run dev       # 本地开发，默认 http://localhost:5173
npm test          # 8 个测试文件、37 个单元/组件测试
npm run lint      # oxlint
npm run build     # 生成 dist/
npm run preview   # 预览生产构建
```

首次识别时浏览器会加载 Basic Pitch 模型（约 2 MB 资源）和 WASM 核心。模型、WASM 核心与示例音频随站点静态托管；推理在当前浏览器标签页内完成。

## 识别与导出流程

```text
音频文件（本地上传 / 音乐 App 已导出的普通音频）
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
  ├─ 分页引擎：每页 列×行 → 页码、留白、翻页
  ├─ 键位谱 / 数字谱 Canvas 单页渲染（同一份音符数据）
  ├─ Web Audio 合成试听（跟随播放头自动翻页）
  ├─ PNG（单页直接下载；多页逐页生成后 ZIP 打包）
  └─ SkyStudio .txt（UTF-16LE + BOM，不分页）
```

### 15 键编号约定

键名与 SkyStudio 一致，从 0 开始编号：

```text
1Key0  1Key1  1Key2  1Key3  1Key4      → 数字谱 1  2  3  4  5
1Key5  1Key6  1Key7  1Key8  1Key9      → 数字谱 6  7  1' 2' 3'
1Key10 1Key11 1Key12 1Key13 1Key14     → 数字谱 4' 5' 6' 7' 1''
```

对应 MIDI 音高范围为 C4 (60)–C6 (84)。MIDI 输入来自模型实际识别结果；适配过程只做移调、折叠、吸附、合并与上限裁剪，不会凭空生成音符。

## 目录结构

```text
starlight-score/
├─ src/
│  ├─ App.tsx                 # 状态机：上传 → 识别 → 适配 → 结果/曲库；ZIP 导出
│  ├─ components/
│  │  ├─ UploadPanel / MusicAppImport
│  │  ├─ ProcessingPanel / ResultWorkspace / ScoreCanvas
│  │  ├─ Library / Hero / HowItWorks / SiteHeader / SiteFooter
│  ├─ hooks/useScorePlayer.ts # Web Audio 调度、试听、播放游标
│  ├─ lib/
│  │  ├─ audio.ts             # 音频解码、单声道混合、重采样、波形
│  │  ├─ transcribe.ts        # Basic Pitch 推理与音符清洗
│  │  ├─ sky.ts               # MIDI 构造、15 键适配、SkyStudio 导出
│  │  ├─ scoreLayout.ts       # 时间事件分组、休止列压缩、映射明细
│  │  ├─ canvas.ts            # 分页引擎与键位谱/数字谱单页 Canvas 渲染
│  │  ├─ storage.ts           # 「我的乐谱」与排版偏好 localStorage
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
- **样式边界**：每张谱面只使用一个主色（粉色或蓝色二选一）+ 中性灰底色；暂无自定义任意主色、纯白打印模式或按小节手动分页。
- **时长限制**：单个文件 ≤ 50 MB，音频 ≤ 5 分钟，原始音符上限 6000 个；过长的音频耗时明显增加，建议截取片段。
- **隐私**：音频解码与模型推理都在浏览器本地完成；项目没有后端接口，也没有把音频上传到任何服务器的代码。首次加载模型/核心资源和示例曲会请求本站静态文件。
- **不伪造结果**：识别失败、静音、无可用音符都会返回明确错误；不会用模板或随机音符填充结果。BPM 也只作为页面/导出信息由真实 MIDI/时间网格推导，不做“看起来像”的假动画进度。

## 测试与验收

```text
npm run lint   → 0 warnings, 0 errors
npm test       → 8 个测试文件，37 个用例全部通过
npm run build  → 生产构建通过
```

本轮（V0.2.1）已手工完成并在 Chromium/Playwright 中实际验证：

- 示例曲（MP3，10 秒）→ 21 个成谱音符，结果页默认键位谱 6×12（1 页），单页 PNG 导出为 2640×3716，数字谱单页 2400×3044。
- 粉色 / 蓝色配色切换：预览画布与导出的 PNG 同步从玫粉变为钴蓝；刷新页面后仍保留蓝色选择。亮格不再按行显示粉/紫/青三色。
- 上传 36.2 秒合成长旋律 WAV → 131 个成谱音符；默认 6×12 自动分 2 页，多页 ZIP 内含 2 张 2640×3716 PNG；每页文件名带页码，ZIP 文件名带中文与总页数。
- 将键位谱改 4×6：长谱面变成 2 页，4 列×6 行页面；试听时播放头约 12.5 秒从第 1 页翻到第 2 页；停止后页码保持，手动上一页/下一页可用。
- 数字谱切到 12×18 后刷新，再从「我的乐谱」打开，排版设置仍然保留（键位谱 6×12、数字谱 12×18）。
- 上传 M4A、OGG、WAV 均可解码（M4A 测试样本无清晰旋律时给出明确错误）；上传 `.ncm` 时给出“网易云音乐加密缓存，无法解码”的专门提示。
- 「从音乐 App 导入 → 选择本地音乐」打开本地文件选择器；有效 MP3 经该入口成功生成乐谱。
- 试听、停止、数字谱切换、单音重新适配、修改曲名、刷新后重新打开、删除当前乐谱等交互与之前一致。
- 移动端 390 px 视口无页面级横向溢出；分页控件与键位谱画布可横向滚动查看。

> 这些是本机 Chromium 的验证记录，不是对所有浏览器、所有音频的保证。CI 运行 lint、单元测试与生产构建。

## 部署（GitHub Pages）

仓库 `main` 分支通过 [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml) 构建并部署到 GitHub Pages。`vite.config.ts` 使用相对 `base: './'`，因此同一个 `dist/` 可以放在域名根目录或 `/<repo>/` 子路径。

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
| [fflate](https://github.com/101arrowz/fflate) | 多页 PNG 的 ZIP 打包 | MIT | npm 依赖 |
| [Lucide](https://lucide.dev/) | 界面图标 | ISC | npm 依赖 |
| [西西乐谱 skylni.cn](https://skylni.cn/) | 产品流程与「键位谱 / 数字谱」双视图参考 | 仅参考，不包含其代码/素材 | — |

完整许可证与版权说明见 [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md)。本项目自身代码以 MIT 许可证发布。

## 说明与后续

这是便于尽快试用的 **V0.2.1**：核心的「上传音频 → AI 识别 → 光遇 15 键适配 → 分页双谱面 → 试听 → PNG/ZIP 与 SkyStudio 导出」已经完整贯通，谱面默认使用统一的粉色主色并可切换为蓝色。尚未包含：逐音人工编辑、多轨分离、速度估计/节拍网格对齐（目前分页列是事件列，不是小节）、QQ音乐/网易云音乐账号级官方接口直连、自定义主题配色、登录与云同步。这些可以作为下一阶段迭代方向，而不影响当前版本的真实可用性。
