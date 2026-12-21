import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, BookOpen, Bookmark, BookmarkPlus, ChevronLeft, ChevronRight, List, MessageSquare, Search, Settings2, X, Maximize2, Minimize2 } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkBreaks from 'remark-breaks';
import { ReadingImage } from '../../components/ReadingImage';
import { useDialogA11y } from '../../hooks/useDialogA11y';
import { remarkRichTypography } from '../../utils/richMarkdown';
import { paragraphBookmarkKey, type ParagraphBookmark } from './novelLocations';
import { useNovelLocations } from './useNovelLocations';
import { useNovelCheckpoint } from './useNovelCheckpoint';
import { novelProgress, novelScrollTarget } from './novelProgress';
import './novel-reader.css';

type Palette = 'paper' | 'night' | 'system';
type Typeface = 'serif' | 'sans';
export type NovelPrefs = { palette: Palette; size: number; spacing: number; face: Typeface; measure: 'narrow' | 'standard' | 'wide'; auto: boolean };
const defaults: NovelPrefs = { palette: 'system', size: 19, spacing: 1.95, face: 'serif', measure: 'standard', auto: false };
const key = 'wb:novel:preferences:v1';

export function readNovelPrefs(): NovelPrefs {
  try {
    const prefs = JSON.parse(localStorage.getItem(key) || '{}');
    return {
      palette: ['paper', 'night', 'system'].includes(prefs.palette) ? prefs.palette : defaults.palette,
      size: [17, 19, 21, 23].includes(prefs.size) ? prefs.size : defaults.size,
      spacing: [1.65, 1.95, 2.25].includes(prefs.spacing) ? prefs.spacing : defaults.spacing,
      face: prefs.face === 'sans' ? 'sans' : 'serif',
      measure: prefs.measure === 'narrow' || prefs.measure === 'wide' ? prefs.measure : 'standard',
      auto: prefs.auto === true,
    };
  } catch { return { ...defaults }; }
}
export function writeNovelPrefs(value: NovelPrefs) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Storage can be disabled. */ }
}

type Props = {
  title: string;
  work: string;
  bookId: string;
  chapterId: string;
  owner: string;
  entryBookmark?: ParagraphBookmark;
  onBookmarkChapter: (mark: ParagraphBookmark) => void;
  author: string;
  number?: number;
  content: string;
  plain: boolean;
  finished: boolean;
  serial: boolean;
  prefs: NovelPrefs;
  scroller: RefObject<HTMLElement | null>;
  bookmarked: boolean;
  bookmarkPending: boolean;
  onPrefs: (prefs: NovelPrefs) => void;
  onClose: () => void;
  onCatalog: () => void;
  onBookmark: () => void;
  onPrevious?: () => void;
  onNext?: () => void;
  onComments: () => void;
  onImage: (src: string, alt?: string) => void;
};

export function NovelReader(props: Props) {
  const { prefs, scroller, content, plain, onImage } = props;
  const progress = useRef<HTMLSpanElement>(null);
  const percent = useRef<HTMLOutputElement>(null);
  const options = useRef<HTMLDetailsElement>(null);
  const [focusMode, setFocusMode] = useState(false);
  const [progressOpen, setProgressOpen] = useState(false);
  const [seek, setSeek] = useState(0);
  const progressOpenRef = useRef(false);
  const seekInput = useRef<HTMLInputElement>(null);
  const seekTrigger = useRef<HTMLButtonElement>(null);
  const checkpoint = useNovelCheckpoint(scroller, props.owner, props.bookId, props.chapterId);
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const bookmarkTrigger = useRef<HTMLButtonElement>(null);
  const tools = useNovelLocations(scroller, paragraphBookmarkKey(props.owner, props.bookId),
    props.chapterId, props.title, content, props.entryBookmark, props.onBookmarkChapter);
  const panelTrigger = () => tools.panel === 'search' ? searchTrigger.current : bookmarkTrigger.current;
  const closeTools = () => {
    panelTrigger()?.focus({ preventScroll: true });
    tools.setPanel(null);
  };
  const toggleTools = (panel: 'search' | 'bookmarks') => {
    setProgressOpen(false);
    if (options.current) options.current.open = false;
    tools.setPanel(tools.panel === panel ? null : panel);
  };
  const closeOptions = () => {
    if (!options.current) return;
    options.current.open = false;
    options.current.querySelector('summary')?.focus({ preventScroll: true });
  };
  const closeSeek = () => {
    setProgressOpen(false);
    seekTrigger.current?.focus({ preventScroll: true });
  };
  const toggleFocus = () => {
    if (options.current) options.current.open = false;
    tools.setPanel(null);
    setProgressOpen(false);
    setFocusMode(value => !value);
  };
  const showSeek = () => {
    if (progressOpen) { closeSeek(); return; }
    const root = scroller.current;
    if (!root) return;
    if (options.current) options.current.open = false;
    tools.setPanel(null);
    setSeek(novelProgress(root.scrollTop, root.scrollHeight, root.clientHeight));
    setProgressOpen(true);
  };
  const seekTo = (value: number) => {
    const root = scroller.current;
    if (!root) return;
    setSeek(value);
    root.scrollTo({ top: novelScrollTarget(value, root.scrollHeight, root.clientHeight), behavior: 'instant' });
  };
  useLayoutEffect(() => {
    progressOpenRef.current = progressOpen;
    if (progressOpen) seekInput.current?.focus({ preventScroll: true });
  }, [progressOpen]);

  const frame = useDialogA11y(true, () => {
    if (options.current?.open) closeOptions();
    else if (tools.panel) closeTools();
    else if (progressOpen) closeSeek();
    else if (focusMode) setFocusMode(false);
    else props.onClose();
  }, 110);

  useLayoutEffect(() => {
    const root = scroller.current;
    const prose = root?.querySelector('.wb-article-prose');
    if (!root || !prose) return;
    let raf = 0;
    let shown = -1;
    const measure = () => {
      raf = 0;
      const read = novelProgress(root.scrollTop, root.scrollHeight, root.clientHeight);
      if (read === shown) return;
      shown = read;
      if (progress.current) progress.current.style.transform = 'scaleX(' + read / 100 + ')';
      if (percent.current) percent.current.textContent = read + '%';
      if (progressOpenRef.current) setSeek(read);
    };
    const schedule = () => { if (!raf) raf = requestAnimationFrame(measure); };
    const observer = new ResizeObserver(schedule);
    observer.observe(prose);
    observer.observe(root);
    root.addEventListener('scroll', schedule, { passive: true });
    measure();
    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      root.removeEventListener('scroll', schedule);
    };
  }, [scroller, content]);

  const imageHandler = useRef(onImage);
  useLayoutEffect(() => { imageHandler.current = onImage; }, [onImage]);
  const body = useMemo(() => plain ? (
    <div className="wb-novel-plain">{content.split(/\r?\n/).map((line, index) => <span data-plain-line key={index}>{line || '\u00a0'}</span>)}</div>
  ) : (
    <ReactMarkdown remarkPlugins={[remarkGfm, remarkBreaks, remarkRichTypography]} components={{
      a: ({ href, children }) => <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>,
      img: ({ src, alt, title, width, height }) => src ? <ReadingImage src={src} alt={alt} title={title} width={width} height={height}
        className="wb-novel-image" maxHeight="65dvh" onOpen={(original, caption) => imageHandler.current(original, caption)} /> : null,
    }}>{content}</ReactMarkdown>
  ), [plain, content]);

  return createPortal(
    <div ref={frame} role="dialog" aria-modal="true" aria-label="小说模式" tabIndex={-1}
      className="wb-novel-reader" data-palette={prefs.palette} data-face={prefs.face} data-measure={prefs.measure} data-focus={focusMode || undefined}
      style={{ '--novel-size': prefs.size + 'px', '--novel-leading': prefs.spacing } as React.CSSProperties}>
      <header className="wb-novel-top">
        <div className="wb-novel-row">
          <button type="button" data-initial-focus onClick={props.onClose}><ArrowLeft aria-hidden size={17} />退出<span className="wb-novel-wide">小说模式</span></button>
          <strong title={props.work}><BookOpen aria-hidden size={15} /> <span>{props.work}</span></strong>
          <button type="button" aria-label={focusMode ? '退出专注阅读' : '专注阅读'} aria-pressed={focusMode}
            className="wb-novel-tool" onClick={toggleFocus}>
            {focusMode ? <Minimize2 aria-hidden size={17} /> : <Maximize2 aria-hidden size={17} />}
          </button>
          <button hidden={focusMode} type="button" ref={searchTrigger} aria-label="章内搜索" aria-expanded={tools.panel === 'search'}
            className="wb-novel-tool" onClick={() => toggleTools('search')}><Search aria-hidden size={18} /></button>
          <button hidden={focusMode} type="button" ref={bookmarkTrigger} aria-label="段落书签" aria-expanded={tools.panel === 'bookmarks'}
            className="wb-novel-tool" onClick={() => toggleTools('bookmarks')}><BookmarkPlus aria-hidden size={18} /></button>
          <details hidden={focusMode} ref={options} className="wb-novel-options" onToggle={event => {
            if (event.currentTarget.open) { tools.setPanel(null); setProgressOpen(false); }
          }}>
            <summary aria-label="阅读设置"><Settings2 aria-hidden size={17} /> Aa</summary>
            <div className="wb-novel-settings">
              <div className="wb-novel-setting-title"><b>阅读设置</b><button type="button" onClick={closeOptions}>完成</button></div>
              <fieldset><legend>背景</legend>{([['system', '跟随主题'], ['paper', '纸色'], ['night', '夜间']] as const).map(([value, label]) =>
                <button key={value} type="button" aria-pressed={prefs.palette === value} onClick={() => props.onPrefs({ ...prefs, palette: value })}>{label}</button>)}</fieldset>
              <fieldset><legend>字体</legend>{([['serif', '宋体'], ['sans', '黑体']] as const).map(([value, label]) =>
                <button key={value} type="button" aria-pressed={prefs.face === value} onClick={() => props.onPrefs({ ...prefs, face: value })}>{label}</button>)}</fieldset>
              <fieldset><legend>字号</legend>{[17, 19, 21, 23].map(value =>
                <button key={value} type="button" aria-label={value + ' 像素'} aria-pressed={prefs.size === value} onClick={() => props.onPrefs({ ...prefs, size: value })}>{value}</button>)}</fieldset>
              <fieldset><legend>行距</legend>{([[1.65, '紧凑'], [1.95, '舒适'], [2.25, '宽松']] as const).map(([value, label]) =>
                <button key={value} type="button" aria-pressed={prefs.spacing === value} onClick={() => props.onPrefs({ ...prefs, spacing: value })}>{label}</button>)}</fieldset>
              <fieldset><legend>正文宽度</legend>{([['narrow', '窄'], ['standard', '标准'], ['wide', '宽']] as const).map(([value, label]) =>
                <button key={value} type="button" aria-pressed={prefs.measure === value} onClick={() => props.onPrefs({ ...prefs, measure: value })}>{label}</button>)}</fieldset>
              <label className="wb-novel-auto"><input type="checkbox" checked={prefs.auto} onChange={e => props.onPrefs({ ...prefs, auto: e.target.checked })}/> 打开作品正文时自动进入小说模式</label>
            </div>
          </details>
        </div>
        {tools.panel === 'search' && <div className="wb-novel-search" role="search" aria-label="本章内查找">
          <input type="search" autoFocus aria-label="输入章内关键词" placeholder="在本章搜索" maxLength={120}
            value={tools.query} onChange={event => tools.setQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.keyCode !== 229) {
                event.preventDefault();
                tools.move(event.shiftKey ? -1 : 1);
              }
            }} />
          <span className="wb-novel-hit-count" role="status">{!tools.term ? '' : !tools.current ? '查找中'
            : tools.current.hits.length ? `${tools.hitIndex + 1} / ${tools.current.hits.length}${tools.current.capped ? '+' : ''}` : '未找到'}</span>
          <button type="button" aria-label="上一处匹配" disabled={!tools.current?.hits.length} onClick={() => tools.move(-1)}>
            <ChevronLeft aria-hidden size={18} /></button>
          <button type="button" aria-label="下一处匹配" disabled={!tools.current?.hits.length} onClick={() => tools.move(1)}>
            <ChevronRight aria-hidden size={18} /></button>
          <button type="button" aria-label="关闭章内搜索" onClick={closeTools}><X aria-hidden size={17} /></button>
        </div>}
        {tools.panel === 'bookmarks' && <section className="wb-novel-settings wb-novel-bookmarks" aria-label="本书段落书签">
          <div className="wb-novel-setting-title"><b>段落书签</b><button type="button" onClick={closeTools}>完成</button></div>
          <p>可选中文字，或保存阅读区上缘的段落。仅保存在当前浏览器。</p>
          <button type="button" className="wb-novel-add-mark" onClick={tools.save}><BookmarkPlus aria-hidden size={17} /> 保存当前段落</button>
          {tools.bookmarks.length ? <ul className="wb-novel-marks">
            {tools.bookmarks.map(mark => <li key={mark.id}>
              <button type="button" className="wb-novel-mark-link" onClick={() => tools.openMark(mark)}>
                <strong>{mark.chapterTitle} · 第 {mark.index + 1} 段</strong>
                <span>{mark.preview}</span>
              </button>
              <button type="button" aria-label={`移除段落书签：${mark.chapterTitle} 第 ${mark.index + 1} 段`} onClick={() => tools.remove(mark.id)}><X aria-hidden size={16} /></button>
            </li>)}
          </ul> : <p>还没有本书的段落书签。</p>}
        </section>}
      </header>
      <section ref={scroller} className="wb-novel-scroll" tabIndex={0} aria-label="小说正文">
        <article className="wb-novel-page">
          <header className="wb-novel-chapter">
            <p>{props.number ? '第 ' + props.number + ' 章' : props.serial ? '正文' : '作品正文'}{props.author ? ' · ' + props.author : ''}</p>
            <h1>{props.title}</h1>
          </header>
          <div className="wb-article-prose wb-novel-prose">{body}</div>
          <nav className="wb-novel-end" aria-label="章末操作">
            {props.onNext ? <button type="button" onClick={props.onNext}>继续读下一章 <ChevronRight aria-hidden size={16} /></button> :
              props.serial && <span>{props.finished ? '全书完' : '已读到最新章'}</span>}
            <button type="button" onClick={props.onComments}><MessageSquare aria-hidden size={16} />查看评论</button>
          </nav>
        </article>
      </section>
      <footer className="wb-novel-bottom">
        {(tools.notice || checkpoint.notice) && <p role="status" className="wb-novel-notice">{tools.notice || checkpoint.notice}</p>}
        {progressOpen && <section className="wb-novel-seek" aria-label="本章进度">
          <div className="wb-novel-setting-title"><b>本章进度</b><button type="button" onClick={closeSeek}>完成</button></div>
          <label><span>跳到 {seek}%</span><input ref={seekInput} type="range" min={0} max={100} step={1} value={seek}
            aria-label="本章进度百分比" onChange={event => seekTo(Number(event.target.value))} /></label>
          <div className="wb-novel-seek-actions">
            <button type="button" onClick={() => { seekTo(0); closeSeek(); }}>从头读</button>
            {checkpoint.saved && <button type="button" onClick={() => { checkpoint.restore(); closeSeek(); }}>继续上次位置</button>}
          </div>
        </section>}
        <div className="wb-novel-track" aria-hidden="true"><span ref={progress} /></div>
        <div className="wb-novel-row">
          {props.serial && <>
            <button type="button" onClick={props.onPrevious} disabled={!props.onPrevious}><ChevronLeft aria-hidden size={16} />上一章</button>
            <button type="button" onClick={props.onCatalog}><List aria-hidden size={17} />目录</button>
          </>}
          <button type="button" ref={seekTrigger} aria-label="调整本章阅读进度" aria-expanded={progressOpen} onClick={showSeek}>
            <output ref={percent} aria-live="off" aria-label="本章阅读进度">0%</output>
          </button>
          {props.serial ? <>
            <button type="button" aria-pressed={props.bookmarked} disabled={props.bookmarkPending} onClick={props.onBookmark}><Bookmark aria-hidden size={16} />书签</button>
            <button type="button" onClick={props.onNext} disabled={!props.onNext}>下一章<ChevronRight aria-hidden size={16} /></button>
          </> : <button type="button" onClick={props.onComments}><MessageSquare aria-hidden size={16} />评论</button>}
        </div>
      </footer>
    </div>, document.body,
  );
}
