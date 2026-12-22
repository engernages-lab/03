import { Lock, Sparkles, Upload } from 'lucide-react';

export function SiteHeader() {
  return (
    <header className="site-header">
      <div className="container header-inner">
        <a className="brand" href="#top" aria-label="星弦首页">
          <span className="brand-mark" aria-hidden="true">
            <Sparkles size={19} strokeWidth={2.4} />
          </span>
          <span className="brand-words">
            <span className="brand-name">星弦</span>
            <span className="brand-sub">Starlight Score</span>
          </span>
        </a>

        <nav className="site-nav" aria-label="主导航">
          <a href="#studio">开始扒谱</a>
          <a href="#library">我的乐谱</a>
          <a href="#guide">使用说明</a>
        </nav>

        <div className="header-actions">
          <span className="privacy-pill">
            <Lock size={13} aria-hidden="true" />
            音频不上传
          </span>
          <a className="btn btn-primary btn-small" href="#studio">
            <Upload size={15} aria-hidden="true" />
            开始扒谱
          </a>
        </div>
      </div>
    </header>
  );
}
