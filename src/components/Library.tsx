import { useMemo, useState } from 'react';
import { ArrowRight, Music2, Search, Trash2 } from 'lucide-react';
import { KEY_LABELS } from '../lib/constants';
import { formatDate, formatDuration } from '../lib/format';
import type { ScoreRecord } from '../lib/types';

type LibraryProps = {
  scores: ScoreRecord[];
  currentId: string | null;
  onOpen: (score: ScoreRecord) => void;
  onDelete: (id: string) => void;
};

function UsedKeys({ notes }: { notes: ScoreRecord['notes'] }) {
  const used = new Set(notes.map((note) => note.key));
  return (
    <span className="mini-keys" aria-hidden="true">
      {KEY_LABELS.map((label, key) => (
        <span
          key={key}
          className={`mini-key mini-key-row-${Math.floor(key / 5)} ${used.has(key) ? 'is-used' : ''}`}
        >
          {label}
        </span>
      ))}
    </span>
  );
}

export function Library({ scores, currentId, onOpen, onDelete }: LibraryProps) {
  const [query, setQuery] = useState('');

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return scores;
    return scores.filter(
      (score) =>
        score.title.toLowerCase().includes(needle) ||
        score.author.toLowerCase().includes(needle) ||
        score.sourceName.toLowerCase().includes(needle),
    );
  }, [scores, query]);

  if (!scores.length) {
    return (
      <div className="library-empty">
        <span className="library-empty-icon" aria-hidden="true">
          <Music2 size={26} />
        </span>
        <h3>你的第一份乐谱，还在等一段旋律</h3>
        <p>生成的乐谱会自动保存在这台设备上。不需要登录，也不会上传到云端。</p>
        <a className="btn btn-secondary" href="#studio">
          去上传音频
          <ArrowRight size={15} aria-hidden="true" />
        </a>
      </div>
    );
  }

  return (
    <div className="library-wrap">
      <div className="library-tools">
        <p>
          已保存 <strong>{scores.length}</strong> 份乐谱 · 仅存于当前浏览器
        </p>
        <label className="search-box">
          <Search size={16} aria-hidden="true" />
          <span className="sr-only">搜索我的乐谱</span>
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索曲名或作者"
          />
        </label>
      </div>

      {visible.length ? (
        <div className="library-grid">
          {visible.map((score) => (
            <article
              className={`library-card ${currentId === score.id ? 'is-current' : ''}`}
              key={score.id}
            >
              <button className="library-card-main" type="button" onClick={() => onOpen(score)}>
                <span className="library-preview">
                  <UsedKeys notes={score.notes} />
                  <span className="library-preview-tag">
                    {Math.abs(score.info.transpose) > 0
                      ? `${score.info.transpose > 0 ? '+' : ''}${score.info.transpose} 半音`
                      : '原调'}
                  </span>
                </span>
                <span className="library-card-body">
                  <span className="library-date">
                    {formatDate(score.createdAt)} · 光遇 15 键
                  </span>
                  <strong className="library-title">{score.title || '未命名乐谱'}</strong>
                  <span className="library-author">{score.author || '未署名'}</span>
                  <span className="library-stats">
                    <span>{score.notes.length} 个音符</span>
                    <i />
                    <span>{formatDuration(score.durationMs / 1000)}</span>
                    <i />
                    <span>{score.settings.maxPoly === 0 ? '复音不限' : `最多 ${score.settings.maxPoly} 音`}</span>
                  </span>
                </span>
              </button>
              <button
                className="library-delete"
                type="button"
                onClick={() => onDelete(score.id)}
                aria-label={`从我的乐谱删除《${score.title || '未命名乐谱'}》`}
                title="从我的乐谱删除"
              >
                <Trash2 size={16} aria-hidden="true" />
              </button>
            </article>
          ))}
        </div>
      ) : (
        <div className="library-no-result">
          <p>没有找到和「{query.trim()}」匹配的乐谱。</p>
          <button className="btn btn-ghost btn-small" type="button" onClick={() => setQuery('')}>
            清空搜索
          </button>
        </div>
      )}
    </div>
  );
}
