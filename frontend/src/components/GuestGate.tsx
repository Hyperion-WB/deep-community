import { BookOpen, LogIn } from 'lucide-react';

interface Props {
  onOpenAuth: () => void;
  onGoRules: () => void;
  onGoLegal: () => void;
  onGoHelp: () => void;
  authOpen?: boolean;
}

export function GuestGate({ onOpenAuth, onGoRules, onGoLegal, onGoHelp, authOpen }: Props) {
  if (authOpen) return null;
  return (
    <section className="mx-auto flex min-h-[65vh] max-w-xl flex-col items-center justify-center gap-6 px-6 py-12 text-center">
      <div className="space-y-3">
        <h1 className="text-2xl font-semibold text-wb-text-primary">找到同好，分享你的日常</h1>
        <p className="text-sm leading-6 text-wb-text-secondary">
          在社区里读文章、聊兴趣，和朋友一起打卡、种菜。登录后可浏览帖子和加入讨论。
        </p>
      </div>
      <div className="flex flex-wrap justify-center gap-3">
        <button onClick={onGoHelp} className="wb-pressable inline-flex items-center gap-2 rounded-capsule border border-wb-border-subtle px-5 py-3 text-sm">
          <BookOpen className="size-4" /> 先看公开帮助
        </button>
        <button onClick={onOpenAuth} className="wb-pressable inline-flex items-center gap-2 rounded-capsule bg-wb-text-primary px-5 py-3 text-sm text-wb-bg-page">
          <LogIn className="size-4" /> 登录 / 注册
        </button>
      </div>
      <p className="text-xs leading-6 text-wb-text-secondary">继续访问前请阅读
        <button onClick={onGoRules} className="mx-1 underline">社区公约与入站准则</button>和
        <button onClick={onGoLegal} className="mx-1 underline">免责与法律声明</button>
      </p>
    </section>
  );
}
