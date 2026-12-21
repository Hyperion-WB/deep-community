export interface BookDraft {
  kind: 'short' | 'long' | 'chapter';
  book_id?: string;
  title: string;
  description: string;
  cover_image?: string | null;
  source_type: '' | 'original' | 'repost';
  source_note: string;
  source_ack: boolean;
  request_id?: string;
}

export interface BookSummary {
  id: string;
  title: string;
  description: string;
  cover_image?: string | null;
  kind: 'short' | 'long';
  completed: boolean;
  author_id: string;
  author_username: string;
  author_nickname?: string | null;
  chapter_count: number | null;
  updated_at: string | null;
  latest_title: string | null;
  latest_post_id: string | null;
  next_chapter: number;
}

export interface ChapterPosition {
  post_id: string;
  number?: number;
  paragraph: number;
  fingerprint: string;
  fraction: number;
}

export interface BookDetail extends BookSummary {
  first_bookmark_id?: string | null;
  window_size?: number | null;
  position?: ChapterPosition | null;
  position_revision?: number;
  following?: boolean;
  bookmark_ids: string[];
  chapters: { id: string; number: number; title: string; comment_count: number }[];
}

export const chapterTitle = (number: number, title: string) => `第 ${number} 章 · ${title}`;

export interface FeedBook {
  id: string;
  chapter_count: number;
  latest_number: number;
  latest_title: string;
}

export const bookFeedUpdate = (book: FeedBook) =>
  `长篇 · ${book.chapter_count} 章 · 最新 ${chapterTitle(book.latest_number, book.latest_title)}`;
