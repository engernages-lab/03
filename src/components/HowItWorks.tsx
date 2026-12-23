import {
  AudioLines,
  CircleAlert,
  Cpu,
  Download,
  Headphones,
  ShieldCheck,
  Sparkles,
  WandSparkles,
} from 'lucide-react';

const STEPS = [
  {
    number: '01',
    icon: AudioLines,
    title: '放入一段音频',
    body: 'MP3、WAV、M4A、AAC、OGG、FLAC、MP4 音轨等，只要浏览器能解码就能读。文件留在本机，不会上传。',
  },
  {
    number: '02',
    icon: WandSparkles,
    title: 'AI 听音并适配 15 键',
    body: 'Basic Pitch 识别音高与起音，再自动移调、折叠八度、吸附半音，让旋律尽可能落在光遇的 15 个白键上。',
  },
  {
    number: '03',
    icon: Download,
    title: '试听、微调、导出',
    body: '在键位谱与数字谱间切换：键位谱按每页列×行、数字谱按每行小节数×每页行数排版（默认 6×12 与 5×14）。数字谱导出为白底印刷式简谱；多页谱图自动打包 ZIP，也可导出可直接导入 SkyStudio 的 .txt。',
  },
];

export function HowItWorks() {
  return (
    <section className="guide-section container" id="guide">
      <div className="section-heading">
        <span className="eyebrow">
          <Sparkles size={15} aria-hidden="true" />
          三步成谱
        </span>
        <h2>从一段音频，到一张能弹的谱</h2>
        <p>把识别、适配和导出放在同一条本地流程里，不注册，不上传音频。</p>
      </div>

      <div className="steps-grid">
        {STEPS.map(({ number, icon: Icon, title, body }) => (
          <article className="step-card" key={number}>
            <div className="step-card-top">
              <span className="step-number">{number}</span>
              <span className="step-icon">
                <Icon size={21} aria-hidden="true" />
              </span>
            </div>
            <h3>{title}</h3>
            <p>{body}</p>
          </article>
        ))}
      </div>

      <div className="guide-notes">
        <div className="note-panel note-panel-good">
          <span className="note-panel-icon">
            <Headphones size={20} aria-hidden="true" />
          </span>
          <div>
            <h3>什么样的音频效果更好？</h3>
            <p>
              单件乐器、旋律清晰、背景干净、音量不过小的音频最合适。钢琴、八音盒、卡林巴、木吉他、清唱通常表现不错；鼓点密集的混音、失真电吉他、大编制合奏或多人合唱更容易出现错音。
            </p>
          </div>
        </div>
        <div className="note-panel note-panel-care">
          <span className="note-panel-icon">
            <CircleAlert size={20} aria-hidden="true" />
          </span>
          <div>
            <h3>请把它当作“初稿”</h3>
            <p>
              AI 扒谱不是听写保证。转出来的谱可能多音、少音或节奏有偏差，尤其是复杂混音。建议先试听，再调整复音上限；需要时用「单音」只保留主旋律。15 键没有黑键，半音只能吸附，听感会有改编。
            </p>
          </div>
        </div>
      </div>

      <div className="tech-strip">
        <span>
          <Cpu size={15} aria-hidden="true" />
          Basic Pitch 模型在浏览器中本地推理
        </span>
        <span>
          <ShieldCheck size={15} aria-hidden="true" />
          音频不离开设备
        </span>
        <span>
          <Sparkles size={15} aria-hidden="true" />
          兼容 SkyStudio 的 UTF-16LE 琴谱
        </span>
      </div>
    </section>
  );
}
