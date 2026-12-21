import { SafeImage } from './SafeImage';
import type { BookSummary } from '../types/books';

export function BookCover({ book }: { book: BookSummary }) {
  const fallback = (
    <div className="absolute inset-0 flex flex-col justify-between border-l-8 border-black/15 bg-gradient-to-br from-[#46635b] to-[#253b38] px-3 py-4 text-[#fff7e9] sm:px-4">
      <span className="line-clamp-4 break-words font-serif text-sm font-semibold leading-snug sm:text-lg">{book.title}</span>
      <span className="truncate border-t border-white/30 pt-2 text-xs">{book.author_nickname || book.author_username}</span>
    </div>
  );
  return (
    <div className="relative aspect-[2/3] w-full overflow-hidden rounded-lg bg-wb-bg-subtle shadow-sm">
      {book.cover_image ? <SafeImage src={book.cover_image} alt={`《${book.title}》封面`} loading="lazy"
        compatiblePreview className="h-full w-full object-cover" fallback={fallback} /> : fallback}
    </div>
  );
}
