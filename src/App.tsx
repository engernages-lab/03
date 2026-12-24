import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { zipSync } from 'fflate';
import { CheckCircle2, Info, TriangleAlert } from 'lucide-react';
import { Hero } from './components/Hero';
import { HowItWorks } from './components/HowItWorks';
import { Library } from './components/Library';
import { ProcessingPanel } from './components/ProcessingPanel';
import { ResultWorkspace } from './components/ResultWorkspace';
import { SiteFooter } from './components/SiteFooter';
import { SiteHeader } from './components/SiteHeader';
import { UploadPanel } from './components/UploadPanel';
import { useScorePlayer } from './hooks/useScorePlayer';
import { decodeAudioFile } from './lib/audio';
import {
  DEFAULT_SETTINGS,
  LIBRARY_LIMIT,
} from './lib/constants';
import {
  bytesToArrayBuffer,
  canvasToPngBlob,
  downloadBlob,
} from './lib/download';
import { createScorePageCanvas, getScorePageCount } from './lib/canvas';
import {
  clamp,
  getErrorMessage,
  safeDownloadName,
  titleFromFileName,
} from './lib/format';
import { buildScoreGroups } from './lib/scoreLayout';
import { effectivePitchLevel } from './lib/pitch';
import { adaptRawNotes, buildSkyStudioBytes } from './lib/sky';
import { selectMelody, MELODY_DEFAULTS } from './lib/melody';
import { debugTranscription, debugMelodySelection } from './lib/melodyDebug';
import { extractCrepePitch, resampleTo16k, judgeCrepeQuality } from './lib/crepeEngine';
import {
  backupCorruptLibrary,
  loadLayouts,
  loadLibrary,
  loadPalette,
  loadLibraryState,
  saveLayouts,
  savePalette,
  type LibraryLoadState,
} from './lib/storage';
import {
  bootstrapLibraryStorage,
  loadLibraryFromIdb,
  persistLibraryToStorage,
  type LibraryStorageMode,
} from './lib/musicStorage';
import { transcribeAudio } from './lib/transcribe';
import type {
  PageLayouts,
  PipelineStage,
  ProcessingState,
  RawNote,
  ScorePaletteName,
  ScoreRecord,
  ScoreSettings,
  ViewMode,
} from './lib/types';

type Phase = 'idle' | 'processing' | 'result';
type ExportKind = 'txt' | 'png';
type ToastTone = 'success' | 'error' | 'info';
type ToastState = { id: number; message: string; tone: ToastTone };

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `score-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

function App() {
  const [library, setLibrary] = useState<ScoreRecord[]>(() => loadLibrary());
  const [phase, setPhase] = useState<Phase>('idle');
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [processing, setProcessing] = useState<ProcessingState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>('grid');
  const [layouts, setLayouts] = useState<PageLayouts>(() => loadLayouts());
  const [palette, setPalette] = useState<ScorePaletteName>(() => loadPalette());
  const [adapting, setAdapting] = useState(false);
  const [exporting, setExporting] = useState<ExportKind | null>(null);
  const [demoBusy, setDemoBusy] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [instrumentMode, setInstrumentMode] = useState<'instrumental' | 'vocal' | 'auto'>('auto');
  const toastTimerRef = useRef<number | null>(null);
  const pipelineBusyRef = useRef(false);
  const storageWarnedRef = useRef(false);
  const legacyStateRef = useRef<LibraryLoadState | null>(null);
  if (legacyStateRef.current === null) legacyStateRef.current = loadLibraryState();
  const storageModeRef = useRef<'booting' | LibraryStorageMode>('booting');

  const current = useMemo(
    () => library.find((score) => score.id === currentId) ?? null,
    [library, currentId],
  );

  const currentNotes = current?.notes;
  const groups = useMemo(
    () => (currentNotes ? buildScoreGroups(currentNotes) : null),
    [currentNotes],
  );

  const showToast = useCallback((message: string, tone: ToastTone = 'info') => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    const id = Date.now() + Math.random();
    setToast({ id, message, tone });
    toastTimerRef.current = window.setTimeout(() => {
      setToast((active) => (active && active.id === id ? null : active));
      toastTimerRef.current = null;
    }, 3600);
  }, []);

  // 引导：优先使用 IndexedDB 主存储；不可用时回退旧 localStorage 兼容存储。
  // 迁移在引导期完成；损坏旧数据只隔离/备份，绝不静默覆盖。
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const boot = await bootstrapLibraryStorage();
      if (cancelled) return;
      storageModeRef.current = boot.mode;
      if (boot.mode === 'idb') {
        try {
          const loaded = await loadLibraryFromIdb();
          if (!cancelled && loaded.length > 0) setLibrary(loaded);
          if (boot.migratedCount > 0) {
            showToast(`已从旧版数据迁移 ${boot.migratedCount} 份乐谱到本地数据库。`, 'success');
          }
        } catch {
          // IDB 读取失败：保留内存中的旧数据，后续保存仍会尝试写入 IDB。
        }
      }
      if (legacyStateRef.current?.status === 'corrupt') {
        storageWarnedRef.current = true;
        showToast('检测到旧版本地曲库数据损坏，已隔离保护，未覆盖原数据。', 'error');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [showToast]);

  // 持久化：IndexedDB 主存储 + localStorage 兼容镜像（TD-01：损坏旧数据
  // 绝不被空数组覆盖；若旧数据损坏且用户未新建曲目，则完全不写旧 key）。
  useEffect(() => {
    if (storageModeRef.current === 'booting') return;
    const initial = legacyStateRef.current;
    const legacySafe = initial === null || initial.status !== 'corrupt' || library.length > 0;
    if (!legacySafe) return;
    if (initial?.status === 'corrupt' && library.length > 0) {
      backupCorruptLibrary(initial);
    }
    let stale = false;
    void persistLibraryToStorage(library, { allowLegacyMirror: true }).then((result) => {
      if (stale) return;
      if (!result.idbOk && library.length > 0 && !storageWarnedRef.current) {
        storageWarnedRef.current = true;
        showToast(`本地数据库保存失败：${result.idbError ?? '未知错误'}`, 'error');
      } else if (
        storageModeRef.current === 'legacy' &&
        !result.legacyOk &&
        library.length > 0 &&
        !storageWarnedRef.current
      ) {
        storageWarnedRef.current = true;
        showToast('浏览器本地存储不可用，刷新后乐谱将不会保留。', 'error');
      }
    });
    return () => {
      stale = true;
    };
  }, [library, showToast]);

  useEffect(() => {
    saveLayouts(layouts);
  }, [layouts]);

  useEffect(() => {
    savePalette(palette);
  }, [palette]);

  useEffect(() => () => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
  }, []);

  const handlePlayerError = useCallback(
    (message: string) => showToast(message, 'error'),
    [showToast],
  );
  const currentPitchLevel = current
    ? effectivePitchLevel(current.info.transpose, current.settings.preserveKey !== false)
    : 0;
  const player = useScorePlayer(groups, handlePlayerError, currentPitchLevel);

  const patchScore = useCallback((id: string, patch: Partial<ScoreRecord>) => {
    setLibrary((previous) =>
      previous.map((score) => (score.id === id ? { ...score, ...patch } : score)),
    );
  }, []);

  // 主旋律优先：从 rawNotes 中选出主旋律候选音符。
  // 完整识别模式返回全部 rawNotes（保持既有行为）。
  const applyMelodyMode = useCallback((rawNotes: RawNote[], mode: 'melody' | 'full') => {
    if (mode !== 'melody' || !rawNotes.length) return { notes: rawNotes, selectedTimes: null };
    const selection = selectMelody(rawNotes, MELODY_DEFAULTS);
    const selected = selection.selectedIndices.map((i) => rawNotes[i]);
    const selectedTimes = selected.map((n) => Math.round(n.startTimeSeconds * 1000));
    debugMelodySelection(rawNotes, selection.selectedIndices);
    return { notes: selected, selectedTimes };
  }, []);

  const scrollToStudio = useCallback(() => {
    window.setTimeout(() => {
      document.getElementById('studio')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 40);
  }, []);

  const runPipeline = useCallback(
    async (file: File, displayTitle?: string) => {
      if (pipelineBusyRef.current) return;
      pipelineBusyRef.current = true;
      const title = (displayTitle ?? titleFromFileName(file.name)).slice(0, 60) || '未命名乐谱';

      setError(null);
      setPhase('processing');
      setProcessing({
        fileName: file.name,
        fileSize: file.size,
        title,
        stage: 0,
        percent: 0,
      });
      scrollToStudio();

      const setStage = (stage: PipelineStage, percent: number) => {
        setProcessing((previous) =>
          previous ? { ...previous, stage, percent: clamp(percent, 0, 100) } : previous,
        );
      };

      try {
        const decoded = await decodeAudioFile(file, (percent) => {
          setStage(0, percent * 0.08);
        });

        setStage(1, 9);
        // 纯乐器模式：先走 CREPE 单旋律提取；若 CREPE 输出质量差（复音特征），
        // 自动回退到 Basic Pitch 复音识别 + 主旋律筛选。
        let rawNotes: RawNote[];
        if (instrumentMode === 'instrumental') {
          const samples16k = resampleTo16k(decoded.samples, 22050);
          const crepe = await extractCrepePitch(samples16k, 'tiny');
          const quality = judgeCrepeQuality(crepe.notes);
          if (quality.monophonic) {
            rawNotes = crepe.notes.map((n) => ({
              startTimeSeconds: n.startTimeSeconds,
              durationSeconds: n.durationSeconds,
              pitchMidi: n.pitchMidi,
              amplitude: n.amplitude,
            }));
            if (!rawNotes.length) {
              throw new Error('纯乐器模式未提取到主旋律。请确认音频为单件乐器演奏，或切换回「自动」模式。');
            }
            showToast(`纯乐器模式（CREPE）：${quality.reason}`, 'success');
          } else {
            // CREPE 在复音上跳变 → 回退 Basic Pitch
            rawNotes = (await transcribeAudio(
              decoded.samples,
              (percent) => setStage(1, 9 + percent * 72),
            )).notes;
            showToast('检测到复音（可能含和弦/伴奏），纯乐器模式已自动回退到复音识别。', 'info');
          }
        } else {
          rawNotes = (await transcribeAudio(
            decoded.samples,
            (percent) => setStage(1, 9 + percent * 72),
          )).notes;
        }
        debugTranscription(rawNotes);

        setStage(2, 82);
        // 主旋律优先：默认完整识别（melodyMode 缺省 'full'），保留 rawNotes 全部；
        // 用户可在结果区切换到「主旋律优先」后重新适配。
        const settings = { ...DEFAULT_SETTINGS, melodyMode: 'full' as const };
        const adapted = await adaptRawNotes(
          rawNotes,
          title,
          '',
          settings,
        );
        setStage(3, 97);

        const record: ScoreRecord = {
          id: createId(),
          title,
          author: '',
          sourceName: file.name,
          createdAt: new Date().toISOString(),
          durationMs: Math.round(decoded.durationSeconds * 1000),
          rawCount: rawNotes.length,
          notes: adapted.notes,
          info: adapted.info,
          settings,
          rawNotes,
        };

        setLibrary((previous) => [record, ...previous].slice(0, LIBRARY_LIMIT));
        setCurrentId(record.id);
        setViewMode('grid');
        setProcessing(null);
        setPhase('result');
        showToast('乐谱已生成，并自动存入「我的乐谱」。', 'success');
      } catch (caught) {
        setProcessing(null);
        setPhase('idle');
        setError(getErrorMessage(caught));
        scrollToStudio();
      } finally {
        pipelineBusyRef.current = false;
      }
    },
    [instrumentMode, scrollToStudio, showToast],
  );

  const handleFile = useCallback(
    (file: File) => {
      if (pipelineBusyRef.current) return;
      void runPipeline(file);
    },
    [runPipeline],
  );

  const handleDemo = useCallback(async () => {
    if (demoBusy || pipelineBusyRef.current) return;
    setDemoBusy(true);
    setError(null);
    setCurrentId(null);
    setPhase('processing');
    setProcessing({
      fileName: 'C 大调示例曲.mp3',
      fileSize: 0,
      title: 'C 大调示例曲',
      stage: 0,
      percent: 0,
    });
    scrollToStudio();

    try {
      const response = await fetch(new URL('demo-c-major.mp3', document.baseURI).href);
      if (!response.ok) throw new Error('示例音频加载失败，请检查网络后重试。');
      const blob = await response.blob();
      if (!blob.size) throw new Error('示例音频是空文件，请稍后重试。');
      const file = new File([blob], 'C 大调示例曲.mp3', {
        type: blob.type || 'audio/mpeg',
      });
      await runPipeline(file, 'C 大调示例曲');
    } catch (caught) {
      setProcessing(null);
      setPhase('idle');
      setError(getErrorMessage(caught));
    } finally {
      setDemoBusy(false);
    }
  }, [demoBusy, runPipeline, scrollToStudio]);

  const handleTitleChange = useCallback(
    (title: string) => {
      if (currentId) patchScore(currentId, { title });
    },
    [currentId, patchScore],
  );

  const handleAuthorChange = useCallback(
    (author: string) => {
      if (currentId) patchScore(currentId, { author });
    },
    [currentId, patchScore],
  );

  const handleSettingsChange = useCallback(
    async (next: ScoreSettings) => {
      if (!current || adapting) return;
      setAdapting(true);
      player.stop();
      try {
        // 主旋律优先：先筛出主旋律候选，再适配；完整识别用全部 rawNotes。
        const mode = next.melodyMode ?? 'full';
        const { notes: sourceNotes, selectedTimes } = applyMelodyMode(current.rawNotes, mode);
        const adapted = await adaptRawNotes(sourceNotes, current.title, current.author, next);
        patchScore(current.id, {
          notes: adapted.notes,
          info: adapted.info,
          settings: next,
          melody:
            mode === 'melody' && selectedTimes
              ? { algorithm: 'salience-dp-1', selectedNoteTimes: selectedTimes }
              : undefined,
        });
        showToast(
          mode === 'melody' ? '已按「主旋律优先」重新生成谱面。' : '已按新的适配设置重新生成谱面。',
          'success',
        );
      } catch (caught) {
        showToast(getErrorMessage(caught), 'error');
      } finally {
        setAdapting(false);
      }
    },
    [adapting, current, applyMelodyMode, patchScore, player, showToast],
  );

  const handleReset = useCallback(() => {
    setCurrentId(null);
    setPhase('idle');
    setError(null);
    setProcessing(null);
    setAdapting(false);
    setExporting(null);
    scrollToStudio();
  }, [scrollToStudio]);

  const handleOpenScore = useCallback(
    (score: ScoreRecord) => {
      setError(null);
      setProcessing(null);
      setAdapting(false);
      setViewMode('grid');
      setCurrentId(score.id);
      setPhase('result');
      scrollToStudio();
    },
    [scrollToStudio],
  );

  const handleDeleteScore = useCallback(
    (id: string) => {
      setLibrary((previous) => previous.filter((score) => score.id !== id));
      if (currentId === id) {
        setCurrentId(null);
        setPhase('idle');
        setProcessing(null);
        setAdapting(false);
      }
      showToast('已从「我的乐谱」删除。', 'info');
    },
    [currentId, showToast],
  );

  const handleExportTxt = useCallback(async () => {
    if (!current || exporting) return;
    setExporting('txt');
    try {
      const exportInfo = {
        ...current.info,
        pitchLevel: effectivePitchLevel(
          current.info.transpose,
          current.settings.preserveKey !== false,
        ),
      };
      const bytes = await buildSkyStudioBytes({ ...current, info: exportInfo });
      const blob = new Blob([bytesToArrayBuffer(bytes)], {
        type: 'text/plain;charset=utf-16le',
      });
      downloadBlob(blob, `${safeDownloadName(current.title)}-SkyStudio.txt`);
      showToast('已导出 SkyStudio 琴谱（UTF-16LE .txt），可直接导入。', 'success');
    } catch (caught) {
      showToast(getErrorMessage(caught), 'error');
    } finally {
      setExporting(null);
    }
  }, [current, exporting, showToast]);

  const handleExportPng = useCallback(async () => {
    if (!current || !groups || exporting) return;
    setExporting('png');
    try {
      const config = layouts[viewMode];
      const pageCount = getScorePageCount(groups, viewMode, config);
      const label = viewMode === 'grid' ? '键位谱' : '数字谱';
      const layoutLabel =
        viewMode === 'numbers'
          ? `每行 ${config.columns} 小节 × 每页 ${config.rows} 行`
          : `每页 ${config.columns} 列 × ${config.rows} 行`;
      const baseName = `${safeDownloadName(current.title)}-${label}`;

      if (pageCount === 1) {
        const { canvas } = createScorePageCanvas(current, groups, viewMode, config, 0, {
          scale: 2,
          palette,
        });
        const blob = await canvasToPngBlob(canvas);
        downloadBlob(blob, `${baseName}.png`);
        showToast(
          `已导出${label} PNG（${layoutLabel}）。`,
          'success',
        );
        return;
      }

      // Render pages one at a time so a long score does not keep every
      // high-resolution canvas alive at once. PNGs are already compressed, so
      // storing them in the ZIP without re-deflating is fast and lossless.
      const entries: Record<string, Uint8Array> = {};
      for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
        const { canvas } = createScorePageCanvas(current, groups, viewMode, config, pageIndex, {
          scale: 2,
          palette,
        });
        const blob = await canvasToPngBlob(canvas);
        entries[`${baseName}-第${pageIndex + 1}页.png`] = new Uint8Array(
          await blob.arrayBuffer(),
        );
        canvas.width = 1;
        canvas.height = 1;
      }
      const archive = zipSync(entries, { level: 0 });
      downloadBlob(
        new Blob([bytesToArrayBuffer(archive)], { type: 'application/zip' }),
        `${baseName}-共${pageCount}页.zip`,
      );
      showToast(
        `已导出 ${pageCount} 页${label}（ZIP，${layoutLabel}）。`,
        'success',
      );
    } catch (caught) {
      showToast(getErrorMessage(caught), 'error');
    } finally {
      setExporting(null);
    }
  }, [current, exporting, groups, layouts, palette, showToast, viewMode]);

  const heroDemoBusy = demoBusy;
  const heroDemoDisabled = phase === 'processing';
  const currentForLibrary = phase === 'result' ? currentId : null;

  return (
    <div className="app-shell" id="top" data-palette={palette}>
      <SiteHeader />
      <main>
        <Hero onDemo={handleDemo} demoBusy={heroDemoBusy} demoDisabled={heroDemoDisabled} />

        <section className="studio-section container" id="studio">
          <div className="section-heading section-heading-compact">
            <span className="eyebrow">创作台</span>
            <h2>AI 扒谱工作台</h2>
            <p>把音频变成光遇 15 键乐谱，全程在浏览器里完成。</p>
          </div>

          {phase === 'idle' && (
            <UploadPanel
              error={error}
              onFile={handleFile}
              onDemo={() => {
                void handleDemo();
              }}
              demoBusy={demoBusy}
              onDismissError={() => setError(null)}
              instrumentMode={instrumentMode}
              onInstrumentModeChange={setInstrumentMode}
            />
          )}

          {phase === 'processing' && processing && <ProcessingPanel state={processing} />}

          {phase === 'result' && current && groups && (
            <ResultWorkspace
              score={current}
              groups={groups}
              mode={viewMode}
              layouts={layouts}
              palette={palette}
              player={player}
              adapting={adapting}
              exporting={exporting}
              onModeChange={setViewMode}
              onLayoutsChange={setLayouts}
              onPaletteChange={setPalette}
              onTitleChange={handleTitleChange}
              onAuthorChange={handleAuthorChange}
              onSettingsChange={(settings) => {
                void handleSettingsChange(settings);
              }}
              onReset={handleReset}
              onExportTxt={() => {
                void handleExportTxt();
              }}
              onExportPng={() => {
                void handleExportPng();
              }}
            />
          )}
        </section>

        <section className="library-section container" id="library">
          <div className="section-heading section-heading-compact">
            <span className="eyebrow">AI 曲库</span>
            <h2>我的乐谱</h2>
            <p>保存在这台设备的浏览器里，最多保留最近 {LIBRARY_LIMIT} 份，不需要登录。</p>
          </div>
          <Library
            scores={library}
            currentId={currentForLibrary}
            onOpen={handleOpenScore}
            onDelete={handleDeleteScore}
          />
        </section>

        <HowItWorks />
      </main>
      <SiteFooter />

      {toast && (
        <div className={`toast toast-${toast.tone}`} role="status" aria-live="polite">
          {toast.tone === 'success' ? (
            <CheckCircle2 size={18} aria-hidden="true" />
          ) : toast.tone === 'error' ? (
            <TriangleAlert size={18} aria-hidden="true" />
          ) : (
            <Info size={18} aria-hidden="true" />
          )}
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}

export default App;
