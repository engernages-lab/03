import { useRef, useState } from 'react';
import {
  AudioLines,
  FileAudio,
  Info,
  Lock,
  Music2,
  Mic2,
  Play,
  Sparkles,
  TriangleAlert,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import { MusicAppImport } from './MusicAppImport';
import { ACCEPTED_AUDIO, ACCEPTED_AUDIO_LABEL, MAX_DURATION_SECONDS, MAX_FILE_MB } from '../lib/constants';
import { formatFileSize } from '../lib/format';

export type InstrumentMode = 'instrumental' | 'vocal' | 'auto';

type UploadPanelProps = {
  error: string | null;
  onFile: (file: File) => void;
  onDemo: () => void;
  demoBusy: boolean;
  onDismissError: () => void;
  instrumentMode: InstrumentMode;
  onInstrumentModeChange: (mode: InstrumentMode) => void;
};

export function UploadPanel({
  error,
  onFile,
  onDemo,
  demoBusy,
  onDismissError,
  instrumentMode,
  onInstrumentModeChange,
}: UploadPanelProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);

  const chooseFile = (file: File | undefined | null) => {
    if (file) onFile(file);
  };

  return (
    <div className="card upload-card">
      <div className="card-topline">
        <div>
          <span className="step-kicker">01 · 上传音频</span>
          <h2>把你想弹的歌，交给 AI 听一听</h2>
        </div>
        <span className="local-badge">
          <Lock size={13} aria-hidden="true" />
          只在本机处理
        </span>
      </div>

      <div className="mode-picker" role="group" aria-label="扒谱模式">
        <button
          type="button"
          className={`mode-chip ${instrumentMode === 'auto' ? 'is-active' : ''}`}
          aria-pressed={instrumentMode === 'auto'}
          onClick={() => onInstrumentModeChange('auto')}
          title="自动判断，使用复音识别（Basic Pitch）"
        >
          <Wand2 size={15} aria-hidden="true" />
          自动扒谱
        </button>
        <button
          type="button"
          className={`mode-chip ${instrumentMode === 'instrumental' ? 'is-active' : ''}`}
          aria-pressed={instrumentMode === 'instrumental'}
          onClick={() => onInstrumentModeChange('instrumental')}
          title="纯乐器（笛子/八音盒/口琴/钢琴等）单旋律提取，更适合光遇 15 键主旋律"
        >
          <Music2 size={15} aria-hidden="true" />
          纯乐器
        </button>
        <button
          type="button"
          className={`mode-chip ${instrumentMode === 'vocal' ? 'is-active' : ''}`}
          aria-pressed={instrumentMode === 'vocal'}
          onClick={() => onInstrumentModeChange('vocal')}
          title="人声歌曲（后续版本支持，当前回退自动模式）"
          disabled
        >
          <Mic2 size={15} aria-hidden="true" />
          人声歌曲
        </button>
        <span className="mode-picker-hint">
          {instrumentMode === 'instrumental'
            ? '纯乐器：用 CREPE 提取单件乐器的主旋律，伴奏更少'
            : instrumentMode === 'vocal'
              ? '人声歌曲：即将支持'
              : '自动：识别整段音频的所有音符，适合复音乐曲'}
        </span>
      </div>

      <div
        className={`dropzone ${dragging ? 'is-dragging' : ''}`}
        onDragEnter={(event) => {
          event.preventDefault();
          dragDepth.current += 1;
          setDragging(true);
        }}
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'copy';
        }}
        onDragLeave={(event) => {
          event.preventDefault();
          dragDepth.current -= 1;
          if (dragDepth.current <= 0) {
            dragDepth.current = 0;
            setDragging(false);
          }
        }}
        onDrop={(event) => {
          event.preventDefault();
          dragDepth.current = 0;
          setDragging(false);
          chooseFile(event.dataTransfer.files?.[0]);
        }}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            inputRef.current?.click();
          }
        }}
        role="button"
        tabIndex={0}
        aria-label="选择或拖入音频文件"
      >
        <input
          ref={inputRef}
          className="sr-only"
          type="file"
          accept={ACCEPTED_AUDIO}
          tabIndex={-1}
          onClick={(event) => event.stopPropagation()}
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.currentTarget.value = '';
            chooseFile(file);
          }}
        />
        <span className="dropzone-icon" aria-hidden="true">
          <AudioLines size={30} strokeWidth={1.8} />
          <span className="dropzone-icon-star">✦</span>
        </span>
        <p className="dropzone-title">{dragging ? '松开鼠标，开始听音' : '把音频拖到这里，或点击选择'}</p>
        <p className="dropzone-hint">
          支持 {ACCEPTED_AUDIO_LABEL} 等浏览器可解码的格式
          <br />
          QQ音乐 / 网易云音乐里已导出到本地的普通音频也可以选进来（不支持加密缓存）
          <br />
          单个文件 ≤ {MAX_FILE_MB} MB，建议 {Math.round(MAX_DURATION_SECONDS / 60)} 分钟以内 · 单件乐器、清晰旋律效果更好
        </p>
        <span className="btn btn-primary dropzone-button">
          <Upload size={17} aria-hidden="true" />
          选择音频文件
        </span>
      </div>

      {error && (
        <div className="alert alert-error" role="alert">
          <TriangleAlert size={18} aria-hidden="true" />
          <div className="alert-body">
            <strong>这次没能生成乐谱</strong>
            <p>{error}</p>
          </div>
          <button className="icon-button" type="button" onClick={onDismissError} aria-label="关闭错误提示">
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      )}

      <MusicAppImport onChooseFile={() => inputRef.current?.click()} />

      <div className="upload-lower">
        <div className="upload-benefits">
          <div className="benefit">
            <span className="benefit-icon">
              <Sparkles size={17} aria-hidden="true" />
            </span>
            <div>
              <strong>AI 听音辨谱</strong>
              <span>Basic Pitch 复音识别，直接读取真实音符</span>
            </div>
          </div>
          <div className="benefit">
            <span className="benefit-icon">
              <FileAudio size={17} aria-hidden="true" />
            </span>
            <div>
              <strong>15 键自动适配</strong>
              <span>自动移调、八度折叠与半音吸附，并列出明细</span>
            </div>
          </div>
          <div className="benefit">
            <span className="benefit-icon">
              <Play size={17} aria-hidden="true" />
            </span>
            <div>
              <strong>试听与导出</strong>
              <span>键位谱按列×行、数字谱按小节×行分页，多页 PNG 自动打 ZIP，也可导出 SkyStudio .txt</span>
            </div>
          </div>
        </div>

        <div className="demo-box">
          <div className="demo-box-copy">
            <span className="demo-flag">没有现成音频？</span>
            <p>用一段清晰的 C 大调旋律，先看看完整流程。</p>
          </div>
          <button className="btn btn-secondary" type="button" onClick={onDemo} disabled={demoBusy}>
            {demoBusy ? <span className="spinner spinner-small" aria-hidden="true" /> : <Play size={16} aria-hidden="true" />}
            {demoBusy ? '正在准备示例…' : '试用示例曲'}
          </button>
          <p className="demo-size">示例音频约 {formatFileSize(41 * 1024)}，加载后同样在本机完成识别。</p>
        </div>
      </div>

      <div className="upload-footnote">
        <Info size={14} aria-hidden="true" />
        <span>
          请只处理你拥有权利或已获授权的音频。AI 扒谱结果可能存在错音，试听后可在结果页调整适配设置与页面排版。
        </span>
      </div>
    </div>
  );
}
