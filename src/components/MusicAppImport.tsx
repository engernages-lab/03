import { FolderOpen, Info } from 'lucide-react';

export function MusicAppImport({ onChooseFile }: { onChooseFile: () => void }) {
  return (
    <section className="music-app-panel" aria-labelledby="music-app-title">
      <div className="music-app-head">
        <span className="music-app-icon" aria-hidden="true">
          <FolderOpen size={18} />
        </span>
        <div className="music-app-copy">
          <h3 id="music-app-title">从音乐 App 导入</h3>
          <p>已在 QQ音乐 / 网易云音乐里下载或导出到本地的音频，可以直接选进来生成乐谱。</p>
        </div>
        <button className="btn btn-secondary btn-small" type="button" onClick={onChooseFile}>
          <FolderOpen size={15} aria-hidden="true" />
          选择本地音乐
        </button>
      </div>

      <div className="music-provider-row">
        <details className="music-provider">
          <summary>
            <span className="provider-badge provider-qq" aria-hidden="true">
              QQ
            </span>
            QQ音乐音频怎么导入
          </summary>
          <p>
            在 QQ音乐中，把你有权下载的歌曲下载或导出为普通音频（MP3 / FLAC / M4A / WAV），再回到这里选择文件。带
            .qmc、.mflac、.mgg 等后缀的加密缓存无法解码，也无法导入。
          </p>
        </details>
        <details className="music-provider">
          <summary>
            <span className="provider-badge provider-netease" aria-hidden="true">
              云
            </span>
            网易云音乐音频怎么导入
          </summary>
          <p>
            在网易云音乐中，把你有权使用的歌曲下载或导出为本地音频，再回到这里选择文件。.ncm
            是加密缓存，网页无法读取；本工具不支持绕过版权保护。
          </p>
        </details>
      </div>

      <p className="music-app-limit">
        <Info size={14} aria-hidden="true" />
        暂不支持登录音乐 App 账号后直接读取在线曲库；那需要平台官方开放接口授权。这里只处理你主动选择的本地文件。
      </p>
    </section>
  );
}
