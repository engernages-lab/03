import { ArrowUpRight, Sparkles } from 'lucide-react';

const LINKS = [
  {
    href: 'https://github.com/spotify/basic-pitch-ts',
    label: 'Basic Pitch · Spotify',
  },
  {
    href: 'https://github.com/eeesssr/muscriptor2sky',
    label: 'muscriptor2sky · MIT',
  },
  {
    href: 'https://skylni.cn/',
    label: '界面参考 · 西西乐谱',
  },
  {
    href: 'https://github.com/engernages-lab/03',
    label: '项目源码 · GitHub',
  },
];

export function SiteFooter() {
  return (
    <footer className="site-footer">
      <div className="container footer-inner">
        <div className="footer-brand">
          <span className="brand-mark" aria-hidden="true">
            <Sparkles size={19} strokeWidth={2.4} />
          </span>
          <div>
            <strong>星弦 · Starlight Score</strong>
            <p>
              独立的光遇第三方工具，与 thatgamecompany 无关联。请只处理你拥有权利或已获授权的音频，乐谱仅供个人学习交流。
            </p>
          </div>
        </div>
        <div className="footer-links">
          <span>模型与开源致谢</span>
          {LINKS.map((link) => (
            <a key={link.href} href={link.href} target="_blank" rel="noreferrer noopener">
              {link.label}
              <ArrowUpRight size={13} aria-hidden="true" />
            </a>
          ))}
        </div>
      </div>
      <div className="container footer-base">
        <span>音高识别：Spotify Basic Pitch（Apache-2.0）</span>
        <span>谱面转换：muscriptor2sky（MIT）· 页面与适配层为本项目实现</span>
      </div>
    </footer>
  );
}
