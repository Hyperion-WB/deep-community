import type { ReactNode } from 'react';
import './DiscoverySearch.css';

export function ViewSwitch({ label, options, selected, onSelect, compact = false }: {
  label: string;
  options: readonly ReactNode[];
  selected: number;
  onSelect: (index: number) => void;
  compact?: boolean;
}) {
  return <div role="group" aria-label={label}
    className={`rounded-xl bg-wb-bg-subtle p-1 ${compact ? 'sm:w-fit' : ''}`}>
    <div className="relative grid auto-cols-fr grid-flow-col">
      <span aria-hidden="true" className="view-indicator absolute inset-y-0 left-0 rounded-lg bg-wb-bg-surface shadow-sm"
        style={{ width: `${100 / options.length}%`, transform: `translateX(${selected * 100}%)` }} />
      {options.map((option, index) => (
        <button key={index} type="button" aria-pressed={selected === index} onClick={() => onSelect(index)}
          className={`relative flex min-w-0 items-center justify-center gap-1 rounded-lg px-1 py-2 text-sm font-semibold sm:px-4 ${selected === index ? 'text-wb-brand' : 'text-wb-text-secondary hover:text-wb-text-primary'}`}>
          {option}
        </button>
      ))}
    </div>
  </div>;
}
