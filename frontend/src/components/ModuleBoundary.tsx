import React from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, RefreshCw, ArrowLeft } from 'lucide-react';

type Props = {
  name: string;
  children: React.ReactNode;
  onBack?: () => void;
  backLabel?: string;
  active?: boolean;
  floating?: boolean;
};
type State = { failed: boolean; error: unknown; revision: number };
export function isModuleChunkError(error: unknown): boolean {
  return /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(String((error as Error)?.message || error || ''));
}

/** Keep the shell, navigation, other permanent views and connections mounted
 * if one feature throws during rendering. Explicit retry remounts just this
 * feature; React.lazy import rejection needs a full reload, not a retry loop. */
export class ModuleBoundary extends React.Component<Props, State> {
  state: State = { failed: false, error: null, revision: 0 };
  static getDerivedStateFromError(error: unknown): Partial<State> {
    return { failed: true, error };
  }
  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('[DeepCommunity module]', this.props.name, error, info.componentStack);
  }
  retry = () => {
    if (isModuleChunkError(this.state.error)) {
      window.location.reload();
      return;
    }
    this.setState(state => ({ failed: false, error: null, revision: state.revision + 1 }));
  };
  render() {
    if (!this.state.failed) return <React.Fragment key={this.state.revision}>{this.props.children}</React.Fragment>;
    if (this.props.active === false) return null;
    const chunk = isModuleChunkError(this.state.error);
    const box = <section className={(this.props.floating
      ? 'fixed inset-x-3 bottom-20 z-[150] mx-auto max-w-sm shadow-2xl '
      : 'mx-auto my-8 max-w-xl ') + 'surface rounded-2xl border border-wb-border-subtle bg-wb-bg-surface px-4 py-5 text-wb-text-primary sm:px-6'}
      role="alert" aria-live="assertive">
      <div className="flex items-start gap-3">
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-wb-warn" aria-hidden="true" />
        <div className="min-w-0 flex-1 space-y-2">
          <h2 className="text-base font-semibold">{this.props.name}暂时无法打开</h2>
          <p className="text-sm leading-relaxed text-wb-text-secondary">
            {chunk ? '页面资源可能已更新，请刷新以加载最新版本。' : '其他功能仍可正常使用。可以重新打开此功能，或先返回。'}
          </p>
          <div className="wb-action-row wb-action-row--compact pt-1">
            <button type="button" className="wb-control rounded-lg bg-wb-text-primary px-3 text-wb-bg-page"
              onClick={this.retry}><RefreshCw className="h-4 w-4" aria-hidden="true" />{chunk ? '刷新页面' : '重新打开'}</button>
            {this.props.onBack && <button type="button" className="wb-control rounded-lg border border-wb-border-subtle px-3"
              onClick={this.props.onBack}><ArrowLeft className="h-4 w-4" aria-hidden="true" />{this.props.backLabel || "返回"}</button>}
          </div>
        </div>
      </div>
    </section>;
    return this.props.floating ? createPortal(box, document.body) : box;
  }
}
