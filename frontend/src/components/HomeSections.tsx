import { Suspense, useState, type ReactNode } from 'react';
import { ViewSwitch } from './ViewSwitch';

export type HomePanels = { books: ReactNode; habit: ReactNode };

export function useHomeSections(categories: string[], share: string, panels: HomePanels) {
  const [selected, setSelected] = useState('全部');
  const [shelf, setShelf] = useState(false);
  const habit = selected === '自律打卡';
  const sharing = selected === share;
  const names = categories.filter(name => name !== share && name !== '好文分享' && name !== '自律打卡');
  names.push(share, '自律打卡');

  function select(name: string) {
    setShelf(false);
    setSelected(name);
  }

  const panel = habit ? panels.habit : sharing && shelf ? panels.books : null;
  const content = panel && <Suspense fallback={<p role="status" className="p-4 text-sm text-wb-text-muted">加载中…</p>}>
    {panel}
  </Suspense>;
  const tabs = sharing && <ViewSwitch label="好文分享视图" options={['分享帖子', '作品书架']}
    selected={Number(shelf)} onSelect={index => setShelf(index === 1)} />;

  return { names, sharing, selected, select, category: habit ? '全部' : selected, tabs, content, inPanel: !!panel };
}
