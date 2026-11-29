import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent } from 'react';
import { apiClient, formatApiErrorDetail } from '../../api/client';
import { DesktopPetBadge } from '../MedalIcon';
import './pet.css';

const animations = {
  IDLE_STAND: 'idle', WALK: 'walk', RUN: 'walk', DRAG: 'drag_dangle',
  POKE_GROUND: 'idle', JUMP_CHEER: 'jump_cheer', WORK_CODER: 'work_coder',
  DRINK_COFFEE: 'drink_coffee', SLEEP_ZZZ: 'sleep', BED_TUCK: 'sleep', TEA_TIME: 'drink_coffee',
  WORK_DELIVERY: 'work_delivery', WORK_BARISTA: 'work_barista', WORK_CLEANER: 'work_cleaner', EAT_HAPPY: 'eat_happy',
  EAT_DIZZY: 'eat_dizzy', ANGRY_POUT: 'angry_pout', SHY_BLUSH: 'shy_happy', CRY_WATERFALL: 'react_cry', SMUG_SUNGLASSES: 'idle',
  TRAVEL_BAG: 'game_net', GAME_NET: 'game_net', FORTUNE_SHAKE: 'fortune_shake', ACC_CATEAR: 'idle',
  ACC_CROWN: 'idle', ZEN_FLOAT: 'zen_pray', CHEER_FLAG: 'jump_cheer',
  IDLE_STRETCH: 'idle_stretch', IDLE_PHONE: 'idle_phone', IDLE_GLASSES: 'idle_glasses',
  IDLE_POKE: 'idle_poke_ground', IDLE_MUSIC: 'idle_music', IDLE_PEEK: 'idle_peek',
  REACT_COPY: 'react_copy', REACT_404: 'react_404', REACT_CRY: 'react_cry', REACT_PET_HEAD: 'react_pet_head', RPS_READY: 'rps_ready',
  WORK_STREAMER: 'work_streamer', WORK_OPS: 'work_ops', WORK_MINER: 'work_miner', WORK_GUARD: 'work_guard',
} as const;
type Pose = keyof typeof animations;
type SpriteAction = keyof SpriteManifest;
type SpriteConfig = { file: string; frames: number; cols: number; rows: number; frameSize: number; fps: number; loopStartFrame?: number; loop: boolean; loopCount?: number };
type SpriteManifest = Record<string, SpriteConfig>;

const extraSprites = Object.fromEntries(Object.values(animations).filter(action => /^(idle_|react_|work_(delivery|streamer|ops|miner|guard)$|zen_pray$|rps_ready$)/.test(action)).map(action => [action, {
  file: `${action}.webp`, frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12,
  loop: action.startsWith('work_') || ['react_cry', 'zen_pray', 'rps_ready'].includes(action),
  loopCount: ['idle_phone', 'idle_poke_ground', 'idle_music'].includes(action) ? 2 : undefined,
}]));
const bundledSpriteManifest = {
  angry_pout: { file: 'angry_pout.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: true },
  drag_dangle: { file: 'drag_dangle.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: true },
  react_404: { file: 'react_404.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: false },
  react_copy: { file: 'react_copy.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: false },
  react_cry: { file: 'react_cry.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: true },
  react_pet_head: { file: 'react_pet_head.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: false },
  rps_ready: { file: 'rps_ready.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: true },
  zen_pray: { file: 'zen_pray.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: true },
  work_guard: { file: 'work_guard.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: true },
  work_miner: { file: 'work_miner.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: true },
  work_ops: { file: 'work_ops.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: true },
  work_streamer: { file: 'work_streamer.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: true },
  drink_coffee: { file: 'drink_coffee.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: false },
  eat_dizzy: { file: 'eat_dizzy.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: false },
  eat_happy: { file: 'eat_happy.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: false },
  fortune_shake: { file: 'fortune_shake.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: true },
  game_net: { file: 'game_net.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: false },
  idle: { file: 'idle.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: true },
  jump_cheer: { file: 'jump_cheer.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: false },
  shy_happy: { file: 'shy_happy.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: false },
  sleep: { file: 'sleep.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: true },
  walk: { file: 'walk.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: true, loopStartFrame: 4 },
  work_barista: { file: 'work_barista.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: true },
  work_cleaner: { file: 'work_cleaner.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: true },
  work_coder: { file: 'work_coder.webp', frames: 36, cols: 6, rows: 6, frameSize: 240, fps: 12, loop: true },
  ...extraSprites,
} as const satisfies Record<string, SpriteConfig>;
function useSpriteManifest() {
  const [manifest, setManifest] = useState<SpriteManifest>(bundledSpriteManifest);
  useEffect(() => {
    const controller = new AbortController();
    void fetch('/assets/pet/sprites_manifest.json', { signal: controller.signal })
      .then(response => response.ok ? response.json() : null)
      .then((remote: SpriteManifest | null) => {
        if (!remote || controller.signal.aborted) return;
        const next: SpriteManifest = { ...bundledSpriteManifest };
        for (const [action, config] of Object.entries(remote)) {
          if (Object.hasOwn(next, action) && config && typeof config.file === 'string' && config.frames > 0 && config.cols > 0 && config.rows > 0 && config.fps > 0) {
            next[action] = { ...next[action], ...config };
          }
        }
        setManifest(next);
      }).catch(() => undefined);
    return () => controller.abort();
  }, []);
  return manifest;
}
type State = { name: string; personality: string; satiety: number; mood: number; energy: number; exp: number; coins: number; renameCount: number; inventory: Record<string, number>; communityBadge: number | null; souvenirs: string[]; jobExp: number; coffeeClaims: number; fortune: string | null; lastFedAt?: number | null; updatedAt?: number; pets?: number; activity: { kind: 'work' | 'travel' | 'tea' | 'sleep'; key: string; start: number; end: number } | null; game: { end: number } | null };
type Reply = { state: State | null; serverNow: number; testMode?: boolean; workBlocks?: Record<string, string | null>; event?: string; settledEvent?: string; actionError?: string };
const foods: Record<string, [string, number | null, Pose]> = {
  coffee: ['冰美式', 10, 'DRINK_COFFEE'], burger: ['双层汉堡', 25, 'EAT_HAPPY'], cake: ['草莓蛋糕', 20, 'SHY_BLUSH'], noodles: ['深夜泡面', 15, 'EAT_HAPPY'], candy: ['青轴糖', null, 'JUMP_CHEER'], sesame: ['黑芝麻糊', 15, 'SMUG_SUNGLASSES'], spicy: ['火鸡面', 10, 'EAT_DIZZY'], bug: ['过期 Bug', null, 'EAT_DIZZY'],
};
const jobs: Record<string, [string, Pose, number?, string?]> = {
  coder: ['代码除虫工 · 60 分钟', 'WORK_CODER'], delivery: ['社区快递员 · 30 分钟', 'WORK_DELIVERY'],
  barista: ['深夜咖啡师 · 60 分钟', 'WORK_BARISTA'], cleaner: ['极客保洁员 · 30 分钟', 'WORK_CLEANER'],
  streamer: ['极客技术主播 · 2 小时 · 80 DC币 / 5 EXP', 'WORK_STREAMER', 3, '欢迎来到 D小妹直播间，今天手把手教大家排查生产环境 OOM！🎙️'],
  ops: ['机房运维救火员 · 1 小时 · 30 DC币 / 9 EXP', 'WORK_OPS', 1, '警报！服务器 CPU 飙满啦，看我拿扳手紧急抢修！🔧'],
  miner: ['算力挖矿工 · 1 小时 · 42 DC币 / 0 EXP', 'WORK_MINER', 1, '嘿咻嘿咻！挖出一块高纯度数据矿石，又能换冰美式了⛏️'],
  guard: ['社区风控保安 · 30 分钟 · 14 DC币 / 2 EXP', 'WORK_GUARD', 1, '墨镜一戴，谁都不爱！本保安正在巡逻维护社区秩序🕶️'],
};
const idlePool: Pose[] = ['IDLE_STRETCH', 'IDLE_PHONE', 'IDLE_GLASSES', 'IDLE_POKE', 'IDLE_MUSIC', 'IDLE_PEEK'];
const idleWeights = [1, 1.3, 1, 1, 1.1, 0.8];
const throws = ['石头', '剪刀', '布'] as const;
const isLucky = (text: string) => /上上签|大吉/.test(text);
const clickStreakLines = ['等一下！呆毛不是连点测试按钮。', '收到四条消息啦，容我一条一条看。', '你的手速很快，但我的呆毛需要缓冲。', '暂停一下，好话也要一条条听嘛。'];
const workActions: Record<string, Pose> = { coder: 'WORK_CODER', delivery: 'WORK_DELIVERY', barista: 'WORK_BARISTA', cleaner: 'WORK_CLEANER', streamer: 'WORK_STREAMER', ops: 'WORK_OPS', miner: 'WORK_MINER', guard: 'WORK_GUARD' };
const fortunes = ['宜：给旧代码补上测试｜忌：没看 diff 就点合并', '宜：拆小任务、喝水活动｜忌：把 TODO 留到下个季度', '宜：清理一个小 Bug｜忌：在生产环境靠直觉改配置', '宜：写清变量名、准时吃饭｜忌：把临时日志提交上去', '宜：保存进度、分享经验｜忌：深夜重写整个项目'];
const deliveryStartedLines = ['快递员出发！我会把包裹安全送到社区邻居手中。', '今天的配送路线已确认，送完包裹就回来找你。', '系好背包，社区快递准时出发啦！', '包裹正在配送中，期待收到签收回执。'];
const gameStartedLines = ['抓 Bug 小队出发！一起找出藏起来的像素虫。', '准备好了吗？眼疾手快，别让 Bug 溜走！', '启动捕虫模式，十五秒挑战现在开始！', '发现可疑像素，快来帮我把它抓住！'];
const levels = [0, 20, 60, 150, 300, 600, 1200];
const dialogue: Record<string, string[]> = {
  tsundere: ['想找我聊天？看在你没忘记我的份上，陪你一会儿。', '需要帮忙就直说。才不是一直等着你。', '你终于想起我了？我、我只是刚好在这里。', '代码写得不错嘛，才不是在夸你。', '休息一下也不会掉经验，笨蛋。', '我没有偷看你写代码，只是在检查。', '今天也有认真完成任务呢，勉强给你点赞。', '别熬太晚，我可不想明天看见你打哈欠。', '你要是卡住了，可以先喝口水再看。', '这段代码的思路……还挺清楚的。', '你工作 8 小时，我不工作 8 小时。到点就走。', '事先说好，下班之后不接需求。', '新任务开始啦，记得分段休息，别一口气憋到底。', '先列个小目标，一个一个完成更轻松。', '专注一会儿，喝水休息也要安排上。', '今天的进度从这一小步开始。', '记得给新改动补一个测试，别只靠我看着。', '如果问题暂时没头绪，先复现，再找最小原因。', '先别急着重写整个模块，确认瓶颈在哪里。', '今晚按时收工的话，我会给你一个特别的晚安。', '写完记得看一遍 diff，未来的自己会感谢你。', '分支名字起清楚一点，找回代码会更轻松。', '这次先做最小可行版本，之后再慢慢打磨。', '你今天很认真，不过也该给肩膀放个假。', '我不催你，完成当前这一小步就很好。', '咖啡可以提神，但别忘了水和正经饭。', '遇到复杂问题先画流程图，比对着代码发愁有效。', '把成功条件写出来，完成时就知道该停在哪。', '给自己留一个可回滚版本，试新想法会更安心。', '你已经比昨天多懂一点点，这就很值得开心。'],
  encourage: ['给你比个心，今天的努力都值得被看见！', '遇到难题先拆小一点，我陪你一步一步来。', '你已经做得很好啦，别忘了也照顾自己。', '为你现在的认真应援，累了就休息一下再出发。'],
  click: ['咦，叫我有什么事吗？我刚好有空才不是特意等你。', '今天也辛苦啦，想先休息一下还是继续加油？', '摸摸头可以，但不准把我的呆毛弄乱。', '我在这里陪你，遇到难题就先深呼吸。', '记得保存进度哦，电脑可不会替你记住。', '你回来啦！我才没有一直盯着门口看。', '要不要起来活动一下？坐太久会腰酸的。', '我刚刚巡视了一圈，今天的桌面还挺整洁。', '现在感觉怎么样？别忘了喝水和休息。', '再点一下也可以，不过要温柔一点。', '做完一件小事就值得给自己一个赞。', '如果有点累，就闭上眼睛休息十秒钟吧。', '我帮你看着窗口，你安心做自己的事。', '今天先从最容易的一步开始，好不好？', '是不是需要一点灵感？先看看窗外再回来。', '键盘敲得很认真嘛，记得让手腕放松。', '我会乖乖待在这里，不打扰你工作。', '刚刚那段代码写得怎么样？需要我鼓鼓劲吗？', '你专心忙，我就在旁边给你加油。', '嘿，我听见你叫我啦。今天过得还顺利吗？', '别忘了给自己安排一个小小的休息时间。', '遇到卡住的地方，拆成几步就没那么难啦。', '看到你回来，我的心情也变好了一点点。', '今天已经很棒了，剩下的慢慢来就好。', '刚保存的改动记得再跑一次测试，稳稳的才安心。', '有没有一个小任务已经拖了很久？现在只做五分钟也行。', '屏幕边上那杯水记得喝几口，别让我提醒第二次。', '写到这里可以先提交一个小版本，给自己留个检查点。', '如果脑子卡住了，先把问题写成一句话再拆解。', '今天最值得开心的事是什么？我愿意听你讲。', '我刚刚把呆毛理顺了，状态恢复，可以继续陪你。', '先深呼吸三次，复杂问题也可以一小步一小步来。', '键盘和肩膀都休息十秒，回来思路可能就通了。', '你负责认真生活，我负责在旁边闪闪发光。', '点我不收费，摸头可要看我心情哦。', '这会儿适合喝水、保存文件，再继续下一段。', '不必把每件事一次做好，先有一个能运行的版本。', '今天的你已经比刚开始时多走了一段路。', '我在这儿，不催进度，只陪你把眼前一步走好。', '你最近做了什么新尝试？成功与否都值得记录。', '先暂停十秒给眼睛放个假，回来我们继续。', '写代码的时候记得也给自己留一点耐心。', '新问题别怕，逐个排查总能找到线索。', '今天值得庆祝的小事，哪怕只是一杯好喝的茶。', '记得给项目留一个能回退的稳定版本。', '把桌面稍微收拾一下，找东西会更省心。', '做完当前这一步就站起来走走，身体也需要提交更新。', '有时候最好的优化是删掉不必要的复杂度。', '你的专注力很可靠，累的时候及时休息也一样可靠。', '我替你保管这份勇气，遇到难题随时来取。', '一口水、一段小休息，都是认真工作的好搭档。', '完成一个小目标后，给自己一个真心的赞。', '愿你今天写的每一行都离目标更近一点。', '遇到不确定的地方先做实验，别让猜测变成事实。', '忙完记得保存，做得再好也要有备份。', '你可以慢一点，稳定地前进也很了不起。', '今天先照顾好自己，再照顾好代码。', '说说看，现在最想解决的一个小问题是什么？', '我在旁边陪着你，今天也一起加油。', '复杂任务拆成三步，第一步现在就能开始。', '手腕放松，肩颈舒展，工作也要讲究姿势。', '把注意力放回眼前这一件事，其他的稍后再说。', '你已经积累了不少经验，别忘了认可自己的进步。', '今天也为自己留点下班后的时间，好不好？', '测试、提交、休息，都是认真完成工作的一部分。', '如果这次没成功，我们就从结果里找一条新线索。', '给自己一个小小的休息奖励，然后再继续。', '点一下换个新话题；连点太快我可会申请冷静时间。', '我刚检查过计时器，休息时间也算重要任务。', '先喝水，再读一遍需求，顺序对了会轻松很多。', '如果灵感暂时离线，就先把已有想法记下来。', '把今天的成果写成一句话，看看自己走了多远。', '给自己一点鼓励，进度条会慢慢往前走的。', '你可以随时打开设置，调整我的大小和散步习惯。', '保持好奇，也记得保持睡眠。', '此刻最重要的不是速度，是找到正确的下一步。', '我会在这里陪你，直到你决定该休息啦。'],
  rapidClick: ['等一下！呆毛不是连点测试按钮。', '收到四条消息啦，容我一条一条看。', '你的手速很快，但我的呆毛需要缓冲。', '暂停一下，好话也要一条条听嘛。'],
  fortunes: ['宜：给旧代码补上测试｜忌：没看 diff 就点合并', '宜：拆小任务、喝水活动｜忌：把 TODO 留到下个季度', '宜：清理一个小 Bug｜忌：在生产环境靠直觉改配置', '宜：写清变量名、准时吃饭｜忌：把临时日志提交上去', '宜：保存进度、分享经验｜忌：深夜重写整个项目'],
  gameWon: ['抓到 Bug 了！这次胜利属于我们。', '太棒啦，像素虫被我们一举拿下！', '目标清除，抓 Bug 行动大获全胜！', '漂亮的手速，今天的代码又少一个 Bug！'],
  clickExtra: ['每次点击都能陪我换一个话题，不怕聊重样。', '今天也记得给正在努力的自己点个赞。', '卡住的时候，离开屏幕两分钟常常能找到新思路。', '喝水提醒已送达，水杯正在桌边等你。', '先把一个小功能做好，完成感会帮你开启下一个。', '记得让眼睛看看远处，屏幕不会跑掉。', '今天也可以只完成一小步，不必一口气解决全部。', '你想聊聊今天最顺利的一件事吗？', '保存一个检查点，安心尝试新想法。', '肩膀放松一点，键盘不需要用力说服。', '先验证一个假设，就比盲目改十处更快。', '完成后记得庆祝一下，哪怕只是伸个懒腰。', '我数到三，我们一起暂停一下：一、二、三。', '要不要给自己安排一个五分钟的散步？', '今天的进度不用和别人比较，按自己的节奏来。', '把报错信息读完，说不定答案就在最后一行。', '小小重构也值得记录，未来回看会很有成就感。', '记得提交代码之前检查一下改动范围哦。', '如果很累，先休息不是放弃，是给自己充电。', '你愿意分享最近学到的一个小技巧吗？'],
  workStarted: ['工作任务开始啦，结束时我会提醒你回来收工。', '出发打工咯，记得中途也要照顾好自己。', '新的工作排班已开始，倒计时结束就来领报酬吧。', '认真工作一小段，经验和金币都慢慢积累。'],
  clickHead: ['头发有点乱了……好啦，只准摸一下。', '嗯？是想摸摸头吗？那我就勉强答应你。', '被你摸到啦，我才没有觉得开心。', '轻一点哦，我的呆毛可是很敏感的。', '嘿嘿……再摸一下就要收摸头费啦。', '这次摸得很轻，我就当作是在整理呆毛啦。', '摸头许可已批准，有效期只有三秒钟。', '呼噜呼噜……今天这下摸摸头还挺舒服的。', '再摸一下的话，我就要把皇冠戴歪给你看了。', '你手心暖暖的，今天也辛苦啦。', '好啦，呆毛已经恢复出厂设置，请勿重复校准。', '被摸头之后心情加一格，不过我才不承认。', '嗯哼，这次表现合格，下一次请提前预约。', '摸摸头可以缓解一点疲惫，你也记得休息。', '别把发型弄乱哦，我刚刚才整理好的。', '如果今天不太顺利，先让我给你一点勇气。', '这个力度刚刚好，再多一点就要收 DC 币啦。', '呆毛检测完成：状态良好，继续陪你工作。', '你回来摸摸头，我就知道今天还没结束。', '好吧，今天允许你多摸一秒钟。'],
  clickBody: ['戳我做什么？好吧，我陪你说会儿话。', '哎呀，肚子可不能乱戳，会痒的。', '我在这里呢，有什么想分享的吗？', '被发现摸鱼了？我明明是在监督你。', '戳一下就想让我帮忙？先说声拜托嘛。'],

  clickNight: ['这么晚还没休息呀？我陪你一小会儿，然后一起睡觉。', '夜深啦，保存好进度就去休息吧。', '还在努力吗？记得不要把明天的精神也透支掉。', '我都快打哈欠了，你也该放下屏幕啦。', '晚安预告：忙完这一步就去睡觉，好不好？'],
  clickLowMood: ['今天状态不太好吗？先喝口水，慢慢来就好。', '不用逼自己一直保持高效率，休息也很重要。', '如果有点烦，就暂时离开屏幕几分钟吧。', '今天能坚持到现在已经很不容易了。', '先做一件小事，找回一点点节奏。'],
  clickLowSatiety: ['肚子饿得咕咕叫啦，先去吃点东西吧。', '忙归忙，记得按时吃饭，别只喝咖啡哦。', '你的午餐计划呢？我已经替你担心起来了。', '先补充一点能量，再回来继续写代码吧。', '工作不会跑掉，饭凉了可就不好吃啦。'],
  clickMood: ['你回来啦，我刚好想和你说说话。', '今天想做的事，有一件完成就很不错啦。', '给自己一点耐心，也给自己一点掌声。', '要不要听个小建议：起来走两步再回来？', '现在的你值得一个短暂的休息时间。'],
  clickPersonality: ['有新想法就试试看，先做出一个小版本。', '今天也要记得让好奇心带着你前进。', '不着急一次做完，进步一点点也很好。', '碰到难题时，换个角度可能就有答案啦。', '专注当下，下一步自然会慢慢清晰。'],
  sharp: ['变量名 a1、a2、a3，这是在写代码还是点名？', '先把测试补了，再说那句「肯定没问题」。', '这段逻辑最好加个边界测试，别等线上替你发现。', '提交前跑一下检查，未来的你会感谢现在的你。', '注释写清楚原因，不要把代码翻译成中文。', '先复现问题，再修复问题，别对着屏幕许愿。', '复杂度有点高，拆成小函数会更好读。', '错误处理别只写在理想情况里。', '命名要表达意图，未来维护的人也是你自己。', '测试通过很好，再看看有没有遗漏的边界条件。'],
  lazy: ['今日建议：少加班，多喝水。', '键盘先放一放，摸会儿鱼。', '屏幕看久了，眺望一下远处吧。', '起来活动两分钟，椅子不会想念你的。', '喝口水再回来，代码不会趁机逃跑。', '肩膀放松一点，你不是在和键盘摔跤。', '今天已经很努力了，给自己一点喘息时间。', '休息不是偷懒，是给大脑重新加载。', '眼睛离屏幕一会儿，我替你盯着页面。', '先伸个懒腰，再决定要不要继续。'],
  workDone: ['下班！工资结了，冰美式呢？', '任务收工，辛苦啦！去休息一下吧。', '这一段工作完成，给自己一个小小的奖励。', '收尾做得不错，保存进度再离开吧。'],
  deliveryStarted: deliveryStartedLines,
  workRecalled: ['提前下班？这次批准了。', '中途收工也可以，照顾好自己最重要。', '先暂停一下，休息好再回来继续。'],
  workProgress: ['专注了十五分钟，站起来伸展一下吧。', '手腕和肩膀放松一会儿，喝口水再继续。', '这段进度不错，记得保存一下工作。', '起来走两步，让眼睛休息一下。', '别一直盯着屏幕，远眺二十秒吧。', '当前任务推进中，慢慢来就好。', '工作一阵啦，活动一下肩颈再回来。', '小小休息能让接下来的思路更清楚。', '记得保存进度，给自己一点喘息时间。', '喝水提醒：你的水杯还在旁边等你。'],
  travelStarted: ['{petName}出门了，带了地图，应该不会迷路。', '{petName}去社区转转，回来给你讲见闻。', '旅途开始啦，记得给我留一份小纪念品。'],
  travelDone: ['{petName}回来啦，快看看带回了什么！', '旅途结束，带回来一些新鲜见闻。', '我回来啦，社区今天也很热闹呢。'],
  teaStarted: ['谁都不许在茶歇时间提需求。', '下午茶时间到，先放下手头的事情。', '休息五分钟，补充一点甜甜的能量。'],
  teaDone: ['休息好了。先别急着找活。', '茶歇结束，心情和能量都充好一点啦。', '谢谢你的陪伴，我们继续慢慢来。'],
  renamed: ['从今天起我就叫「{petName}」了？还挺顺耳。', '新名字记住啦，以后就这样叫我吧。'],
  petted: ['也……也就允许你摸一下。', '嗯？是你呀。摸摸头就原谅你没理我。', '呆毛被摸乱了，记得帮我整理好。', '再摸一下也不是不可以。'],
  workStartedStreamer: ['欢迎来到 D小妹直播间，今天手把手教大家排查生产环境 OOM！🎙️'],
  workStartedOps: ['警报！服务器 CPU 飙满啦，看我拿扳手紧急抢修！🔧'],
  workStartedMiner: ['嘿咻嘿咻！挖出一块高纯度数据矿石，又能换冰美式了⛏️'],
  workStartedGuard: ['墨镜一戴，谁都不爱！本保安正在巡逻维护社区秩序🕶️'],
  apiError: ['接口请求失败了，我先检查一下连接和服务状态。'],
  notFound: ['这里好像是 404 页面，目标地址是不是迷路啦？'],
  reactCopy: ['Ctrl+C 这么熟练，粘贴过去记得改变量名哦😏'],
  idlePeek: ['页面翻得真快，我也探头看看下面有什么。'],
  zenLucky: ['上上签！今天适合小步部署、顺手备份，继续保持好手气。'],
  rockWin: ['我出拳赢啦！这回反应真快。'],
  rockLose: ['这局你赢了……下次我一定准备得更充分。'],
  rockTie: ['平局！再来一局看看谁先猜中。'],
  gameStarted: gameStartedLines,

  petLimit: ['呆毛已经很整齐了，不用再顺啦。', '摸太多次我会害羞的，先停一下。'],
  fed: ['哼，算你懂事。', '刚好有点饿，谢谢你啦。', '能量补充完成，继续陪你一会儿。'],
  bug: ['这是祖传报错的味道！拿杯冰美式来。', '这个 Bug 味道有点奇怪，快检查一下代码。'],
  coffee: ['冰美式领到啦，记得放冰箱。', '咖啡到手，今天也要记得适量饮用。'],
  gameReward: ['今天第一局的奖励，收好！', '抓得漂亮，像素虫今天被我们拿下了。'],
  gameDone: ['又扫清了一片像素虫。', '游戏结束，手速不错嘛。'],
  sleepStarted: ['晚安，别一边催我睡一边熬夜。', '我要去睡啦，你也别太晚休息。', '夜深了，保存进度然后准备睡觉吧。'],
  sleepDone: ['睡饱了。你呢？', '早上好，我已经充满电啦。', '新的一天开始了，慢慢来就好。'],
};
const timeDialogue: Record<string, string[]> = {
  morning: ['早上好！先吃点东西再开始忙吧。', '新的一天开始啦，今天也慢慢来。', '早晨记得喝水，别只顾着看屏幕。', '今天的第一件事，可以从整理待办开始。', '太阳出来啦，给自己一个清醒的早晨。', '早饭吃了吗？空腹工作容易没精神。', '先拉开窗帘，让阳光进来一点。', '早上好，今天想先完成哪件小事？', '给自己定个轻松的目标，逐步完成。', '新的一天，别忘了照顾好自己。', '早晨好，先挑一件最重要的小事开始吧。', '今天的计划不用排太满，留点喘气空间。', '醒来先活动一下肩颈，身体也要开机。', '早餐可以简单些，但别忘记吃。', '先把桌面收拾好，给新一天留点空间。', '晨光正好，记得让眼睛看看窗外。', '今天也从容一点，不用一开始就冲刺。', '新的一天，先给自己倒杯水吧。', '早上好，慢慢进入状态就很棒。', '今天准备先处理哪个小任务？'],
  lunch: ['到午饭时间啦，今天中午吃什么？', '该吃饭了，先放下键盘去补充能量吧。', '忙了一上午，午餐想吃点什么呢？', '中午别只喝咖啡，记得吃点正经的。', '午饭时间到，出去走走再回来也不错。', '今天想吃米饭、面条，还是来点清淡的？', '肚子在提醒你啦，先去吃饭吧。', '吃饱了下午才有力气继续加油。', '午休一会儿，让眼睛和肩膀都放松下。', '中午阳光不错的话，可以出门透透气。', '上午辛苦啦，午饭给自己安排好一点。', '吃饭的时候先别看工作消息，好好休息。', '今天的午餐菜单决定了吗？', '先去吃饭，待办清单不会自己长腿跑掉。', '午间小休息，是下午专注的好帮手。'],
  afternoon: ['下午容易犯困，起来活动一下吧。', '喝口水、伸个懒腰，给下午重新充电。', '眼睛休息一下，看看窗外的远处。', '下午的任务拆小一点，会更容易开始。', '肩颈记得放松，别一直保持同一个姿势。', '现在适合检查一下上午完成了哪些事。', '如果开始走神，休息几分钟再回来。', '下午茶时间到了吗？可以起来走走。', '给自己一点时间，慢慢推进手头的事情。', '长时间盯屏幕的话，记得眨眨眼。'],
  evening: ['快到下班时间啦，记得整理并保存进度。', '今天做得够多了，别忘记准时休息。', '下班前把明天要做的事简单记下来吧。', '收拾一下桌面，给今天画个句号。', '今天辛苦啦，回家路上注意安全。', '忙完记得吃晚饭，不要饿着肚子加班。', '工作可以暂停，生活也要好好过。', '今天完成的一小步，也值得肯定。', '准备下班了吗？关掉电脑后就好好放松。', '夜色渐深，给自己留一点休息时间。'],
  night: ['夜深啦，保存工作后准备休息吧。', '别再和屏幕比谁更能熬，早点睡。', '今天到这里就好，明天还能继续。', '睡前喝点水，放下手机让眼睛休息。', '晚安，愿你明天醒来精神满满。', '熬夜不会让 Bug 自己消失，先休息吧。', '已经很晚了，记得给自己一个好梦。', '把没完成的事记下来，明天再接着做。', '现在最重要的任务，是好好睡一觉。', '晚安，辛苦一天的你该休息啦。'],
};
const eventPoses: Record<string, Pose> = { workDone: 'JUMP_CHEER', travelDone: 'JUMP_CHEER', teaDone: 'DRINK_COFFEE', gameReward: 'JUMP_CHEER', petted: 'SHY_BLUSH', petLimit: 'SHY_BLUSH', fortune: 'FORTUNE_SHAKE', sleepDone: 'JUMP_CHEER' };
const care: [string, number, number][] = [
  ['morning', 420, 510], ['lunch', 690, 765], ['afternoon', 840, 930], ['evening', 1020, 1110], ['night', 1320, 1500],
];
for (const key of Object.keys(timeDialogue)) dialogue[key] = timeDialogue[key];
const baseTabs = ['状态', '喂食', '打工', '玩耍', '黄历', '勋章', '设置'];
const panelClamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), Math.max(min, max));
const formatter = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const isNightHour = (hour: number) => hour >= 23 || hour < 6;
const freshPosition = () => ({ x: 0, y: 0, tilt: 0 });
function local<T>(key: string, fallback: T): T { try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback; } catch { return fallback; } }
function save(key: string, value: unknown) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage disabled */ } }
const animationAliases: Partial<Record<Pose, SpriteAction>> = {
  DRINK_COFFEE: 'drink_coffee', EAT_HAPPY: 'eat_happy', EAT_DIZZY: 'eat_dizzy',
  ANGRY_POUT: 'angry_pout', SHY_BLUSH: 'shy_happy', JUMP_CHEER: 'jump_cheer',
  FORTUNE_SHAKE: 'fortune_shake', GAME_NET: 'game_net',
  POKE_GROUND: 'idle_poke_ground', SMUG_SUNGLASSES: 'idle_glasses', ACC_CATEAR: 'idle', ACC_CROWN: 'idle',
  WORK_STREAMER: 'work_streamer', WORK_OPS: 'work_ops', WORK_MINER: 'work_miner', WORK_GUARD: 'work_guard',
  WORK_CODER: 'work_coder', WORK_DELIVERY: 'work_delivery', WORK_BARISTA: 'work_barista', WORK_CLEANER: 'work_cleaner',
};
const defaultSpriteManifest: SpriteManifest = bundledSpriteManifest;
const oneShotActions = new Set(Object.keys(defaultSpriteManifest).filter(action => !defaultSpriteManifest[action].loop));

const poseAction = (pose: Pose): SpriteAction => animationAliases[pose] ?? animations[pose];
const allSpriteActions = new Set(Object.keys(defaultSpriteManifest));
const petAction = (pose: Pose): SpriteAction => allSpriteActions.has(pose) ? pose : poseAction(pose);

type SpriteProps = { pose: Pose; manifest: SpriteManifest; facing: number; hidden: boolean; displaySize: number; accessory?: string | null; onOneShotEnd: (action: SpriteAction) => void };
function Sprite({ pose, manifest, facing, hidden, displaySize, accessory, onOneShotEnd }: SpriteProps) {
  const action = petAction(pose);
  const config = useMemo(() => {
    const sprite = manifest[action] ?? bundledSpriteManifest.idle;
    return action.startsWith('idle_') && sprite.loop === false && sprite.loopCount !== undefined ? { ...sprite, loop: true, loopCount: undefined } : sprite;
  }, [action, manifest]);
  const loopStartFrame = config.loopStartFrame ?? 0;
  const loopFrameCount = config.frames - loopStartFrame;
  const [frame, setFrame] = useState(0);
  const callbackRef = useRef(onOneShotEnd);
  useEffect(() => { callbackRef.current = onOneShotEnd; }, [onOneShotEnd]);
  const accumulator = useRef(0);
  const previousTime = useRef(0);
  const ended = useRef(false);
  const loopCount = useRef(0);
  const useStaticIdlePose = action === 'idle_glasses' || action === 'idle_peek';
  useEffect(() => {
    setFrame(0); accumulator.current = 0; previousTime.current = 0; ended.current = false; loopCount.current = 0;
  }, [action, config]);
  useEffect(() => {
    if (hidden || (matchMedia('(prefers-reduced-motion: reduce)').matches && !useStaticIdlePose)) return;
    let raf = 0;
    const step = (timestamp: number) => {
      if (!document.hidden) {
        if (previousTime.current) accumulator.current += Math.min(timestamp - previousTime.current, 100);
        const frameDuration = 1000 / config.fps;
        if (accumulator.current >= frameDuration) {
          const advances = Math.floor(accumulator.current / frameDuration);
          accumulator.current %= frameDuration;
          setFrame(current => {
            const next = current + advances;
            if (useStaticIdlePose) return 0;
            if (!config.loop && next >= config.frames) {
              if (!ended.current) { ended.current = true; callbackRef.current(action); }
              return config.frames - 1;
            }
            if (config.loop && next >= config.frames) {
              loopCount.current += Math.floor(next / config.frames);
              if (config.loopCount && loopCount.current >= config.loopCount) {
                if (!ended.current) { ended.current = true; callbackRef.current(action); }
                return config.frames - 1;
              }
              const overrun = next - config.frames;
              return loopStartFrame === 0 ? overrun % config.frames : loopStartFrame + overrun % loopFrameCount;
            }
            return next;
          });
        }
        previousTime.current = timestamp;
      } else previousTime.current = 0;
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [action, config, hidden, onOneShotEnd]);
  useEffect(() => { if (hidden) { accumulator.current = 0; previousTime.current = 0; } }, [hidden]);
  const col = frame % config.cols;
  const row = Math.floor(frame / config.cols);
  const url = `/assets/pet/${config.file}`;
  return <span className="dcpet-facing" style={{ transform: `scaleX(${facing})` }}><span className="dcpet-sprite" data-pose={pose} style={{ width: displaySize, height: displaySize, backgroundImage: `url("${url}")`, backgroundSize: `${config.cols * displaySize}px ${config.rows * displaySize}px`, backgroundPosition: `-${col * displaySize}px -${row * displaySize}px` }}>{accessory && <span className="dcpet-accessory" data-accessory={accessory} aria-hidden="true">{accessory === 'catear' ? '⌃  へ  ⌃' : accessory === 'crown' ? '♛' : '⌐■_■'}</span>}</span></span>;
}

export default function DesktopPet({ userId, onDisable }: { userId: string; onDisable: () => void }) {
  const storage = `dcpet-preview:${userId}`;
  const spriteManifest = useSpriteManifest();
  const [locked, setLocked] = useState(() => local(`${storage}:locked`, false));
  const [size, setSize] = useState(() => local(`${storage}:size`, 120));
  const [state, setState] = useState<State | null>(null);
  const [synced, setSynced] = useState(false);
  const [testMode, setTestMode] = useState(false);
  const [workBlocks, setWorkBlocks] = useState<Record<string, string | null>>({});
  const [actionError, setActionError] = useState('');
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('状态');
  const tabs = testMode ? [...baseTabs, '动作预览'] : baseTabs;
  const [fullPanel, setFullPanel] = useState(false);
  const [sleeping, setSleeping] = useState(false);
  const [autoWalk, setAutoWalk] = useState(false);
  const [autoWalkEnabled, setAutoWalkEnabled] = useState(() => local(`${storage}:autoWalk`, true));
  const [idleActionsEnabled, setIdleActionsEnabled] = useState(() => local(`${storage}:idleActions`, true));
  const [hidden, setHidden] = useState(document.hidden);
  const [clock, setClock] = useState(Date.now);
  const [timeReady, setTimeReady] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [motion, setMotion] = useState<Pose | null>(null);
  const [petPulse, setPetPulse] = useState(0);
  const [rpsOpen, setRpsOpen] = useState(false);
  const [rpsRound, setRpsRound] = useState<{ player: (typeof throws)[number]; pet: (typeof throws)[number]; label: string } | null>(null);
  const [prayerOpen, setPrayerOpen] = useState(false);
  const [zenUntil, setZenUntil] = useState(0);
  const [techContext, setTechContext] = useState(false);
  const [recentScroll, setRecentScroll] = useState(0);
  const [preview, setPreview] = useState<Pose | null>(null);
  const [position, setPosition] = useState(() => freshPosition());
  const positionHydrated = useRef(false);
  const [panelSide, setPanelSide] = useState<'left' | 'right'>('left');
  const [panelPosition, setPanelPosition] = useState({ left: 12, top: 12, width: 360 });
  const [viewport, setViewport] = useState({ width: window.innerWidth, height: window.innerHeight });
  const minX = Math.min(0, size + 24 - viewport.width);
  const minY = Math.min(0, size + 36 - viewport.height);
  const visiblePosition = { x: panelClamp(position.x, minX, 0), y: panelClamp(position.y, minY, 0), tilt: position.tilt };
  const petCenterX = window.innerWidth - 16 - size / 2 + visiblePosition.x;
  const petTopY = window.innerHeight - 12 - size + visiblePosition.y;
  const positionRef = useRef(visiblePosition);
  useEffect(() => {
    positionRef.current = visiblePosition;
  }, [visiblePosition.x, visiblePosition.y, visiblePosition.tilt]);
  useEffect(() => {
    setPosition(current => ({ ...current, x: panelClamp(current.x, minX, 0), y: panelClamp(current.y, minY, 0) }));
  }, [minX, minY]);
  useEffect(() => {
    if (!synced || positionHydrated.current) return;
    const saved = local(`${storage}:position`, freshPosition());
    setPosition(Number.isFinite(saved.x) && Number.isFinite(saved.y) ? saved : freshPosition());
    positionHydrated.current = true;
  }, [synced, storage]);
  const [facing, setFacing] = useState(1);
  const lastInteractionAction = useRef<SpriteAction | null>(null);
  const onOneShotEnd = useCallback((action: SpriteAction) => {
    if (action.startsWith('idle_')) { if (action === 'idle_poke_ground' && userInactive.current) { lastFeedback.current = Date.now(); say(pick('idlePeek') ?? '', 'IDLE_PEEK'); } else setMotion(null); lastIdleAt.current = Date.now(); return; }
    if (action === 'react_cry') return;
    if (action === 'react_copy' || action === 'react_404' || action === 'react_pet_head') { setMotion(null); return; }
    if (action === 'zen_pray') { if (zenUntil <= Date.now() && !prayerOpen) setMotion(null); return; }
    if (lastInteractionAction.current !== action) return;
    lastInteractionAction.current = null;
    setMotion(current => current && petAction(current) === action ? null : current);
  }, [zenUntil, prayerOpen]);
  const previewOneShotEnd = useCallback(() => setPreview(null), []);
  const suppressNextClick = useRef(false);
  const [drag, setDrag] = useState(false);
  const pressing = useRef(false);
  const [landing, setLanding] = useState(false);
  const [hits, setHits] = useState(0);
  const [target, setTarget] = useState({ x: 50, y: 50 });
  const [travelFood, setTravelFood] = useState('coffee');
  const [fortuneReveal, setFortuneReveal] = useState(false);
  const [dailyFortune, setDailyFortune] = useState('');
  const floatingRef = useRef<HTMLDivElement>(null);
  const dialogueBags = useRef(new Map<string, { remaining: string[]; previous: string }>());
  const lastIdleAt = useRef(Date.now());
  const lastCopyAt = useRef(0);
  const scrollTimer = useRef(0);
  const lastScrollAt = useRef(0);
  const lastPageActionAt = useRef(0);
  const pageActionCount = useRef(0);
  const userInactive = useRef(false);
  const copyPosition = useRef<{ x: number; y: number } | null>(null);
  const idleDelay = useRef(16000);
  const lastTimedCare = useRef<Record<string, string>>({});
  const offset = useRef(0);
  const inFlight = useRef<AbortController | null>(null);
  const timer = useRef(0);
  const interactionTimers = useRef(new Set<number>());
  const scheduleInteraction = (callback: () => void, delay: number) => {
    const id = window.setTimeout(() => { interactionTimers.current.delete(id); callback(); }, delay);
    interactionTimers.current.add(id);
  };
  const replayFrame = useRef(0);
  const flightFrame = useRef(0);
  const angryUntil = useRef(0);
  const clickStreak = useRef({ count: 0, last: 0 });
  const workNotice = useRef('');
  const lastFeedback = useRef(0);
  const pending = useRef<{ action: string; value: string; requestId: string } | null>(null);
  const pointer = useRef<{ id: number; x: number; y: number; lastX: number; at: number; velocity: number; base: typeof position; moved: boolean } | null>(null);
  const choosePanelSide = () => {
    const pet = floatingRef.current?.getBoundingClientRect();
    const side = pet && pet.left + pet.width / 2 < viewport.width / 2 ? 'right' : 'left';
    setPanelSide(side);
    const panelWidth = Math.min(360, Math.max(240, viewport.width * .46), viewport.width - 24);
    const left = side === 'right' ? Math.max(12, viewport.width - panelWidth - 12) : 12;
    setPanelPosition({ left, top: 12, width: panelWidth });
  };
  useEffect(() => {
    if (!open && !fullPanel) return;
    const frame = window.requestAnimationFrame(choosePanelSide);
    return () => window.cancelAnimationFrame(frame);
  }, [viewport.width, viewport.height, visiblePosition.x, visiblePosition.y, size, open, fullPanel]);
  const say = (text: string, pose?: Pose, name = state?.name ?? 'D小妹') => {
    window.clearTimeout(timer.current);
    lastFeedback.current = Date.now();
    setNotice(text.replaceAll('{petName}', name));
    lastInteractionAction.current = pose && oneShotActions.has(petAction(pose)) ? petAction(pose) : null;
    setMotion(pose ?? null);
    timer.current = window.setTimeout(() => { setNotice(''); setMotion(current => current && !oneShotActions.has(petAction(current)) ? null : current); }, 6400);
  };
  const replayAction = (pose: Pose) => {
    if (motion !== pose) return;
    setMotion(null);
    cancelAnimationFrame(replayFrame.current);
    replayFrame.current = requestAnimationFrame(() => setMotion(pose));
  };
  const pick = (event: string, lines = event === 'click' ? [...dialogue.click, ...dialogue.clickExtra] : dialogue[event]) => {
    if (!lines?.length) return undefined;
    const unique = [...new Set(lines)];
    const bag = dialogueBags.current.get(event) ?? { remaining: [], previous: '' };
    if (!bag.remaining.length) {
      bag.remaining = unique;
      for (let i = unique.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [unique[i], unique[j]] = [unique[j], unique[i]];
      }
      if (unique.length > 1 && unique[unique.length - 1] === bag.previous) {
        [unique[0], unique[unique.length - 1]] = [unique[unique.length - 1], unique[0]];
      }
    }
    const line = bag.remaining.pop()!;
    bag.previous = line;
    dialogueBags.current.set(event, bag);
    return line;
  };
  const applyReply = (reply: Reply, action?: string, submittedValue = '') => {
    const event = reply.event ?? '';
    const settledEvent = reply.settledEvent ?? '';
    if (event === 'fortune') {
      const fortuneDay = new Date(reply.serverNow).toISOString().slice(0, 10);
      const dailyKey = `${storage}:fortune:${fortuneDay}`;
      const savedFortune = window.localStorage.getItem(dailyKey);
      if (savedFortune) {
        setDailyFortune(savedFortune); setFortuneReveal(true);
        say('今天的签已经摇过啦，再看一眼宜忌，记得按时休息哦。', 'SHY_BLUSH', reply.state?.name);
        return;
      }
      setFortuneReveal(false);
      const todayFortune = reply.state?.fortune ?? fortunes[Math.floor(Math.random() * fortunes.length)];
      window.localStorage.setItem(dailyKey, todayFortune);
      setDailyFortune(todayFortune);
      say('黄历摇摇签正在摇动，今天的代码运势马上揭晓！', 'FORTUNE_SHAKE', reply.state?.name);
      scheduleInteraction(() => { setFortuneReveal(true); if (isLucky(todayFortune)) setZenUntil(Date.now() + 10000); say(todayFortune, isLucky(todayFortune) ? 'ZEN_FLOAT' : 'JUMP_CHEER', reply.state?.name); }, 1100);
      return;
    }
    if (event === 'workCap' || settledEvent === 'workCap') {
      say(pick('workCap') ?? '', 'ANGRY_POUT', reply.state?.name);
      return;
    }
    if (settledEvent === 'workDone') {
      say(pick('workDone') ?? '', 'JUMP_CHEER', reply.state?.name);
      return;
    }
    const text = pick(action === 'feed' && submittedValue === 'bug' ? 'bug' : event === 'gameStarted' ? 'gameStarted' : event === 'travelStarted' ? 'travelStarted' : event === 'workStarted' ? submittedValue === 'delivery' ? 'deliveryStarted' : 'workStarted' : event === 'workDone' ? 'workDone' : event === 'workRecalled' ? 'workRecalled' : event === 'gameReward' ? 'gameWon' : event === 'click' ? 'clickExtra' : event) ?? pick(settledEvent) ?? '';
    const value = submittedValue;
    const startedWork = event === 'workStarted' && submittedValue !== 'delivery' ? jobs[submittedValue]?.[3] : undefined;
    if (startedWork) { say(startedWork, workActions[submittedValue], reply.state?.name); return; }
    const settledPose: Pose | undefined = settledEvent === 'workDone' || settledEvent === 'gameReward' || settledEvent === 'travelDone' || settledEvent === 'teaDone' || settledEvent === 'sleepDone' ? 'JUMP_CHEER' : undefined;
    const resolvedAction = action === 'feed' ? value === 'coffee' || value === 'sesame' ? 'drink_coffee' : value === 'bug' || value === 'spicy' ? 'eat_dizzy' : value === 'candy' ? 'jump_cheer' : 'eat_happy' : action === 'tea' ? 'drink_coffee' : action === 'rename' && event === 'renamed' ? 'shy_happy' : ['gameStarted', 'travelStarted'].includes(event) ? 'game_net' : event === 'workStarted' ? workActions[value] : event === 'renamed' ? 'shy_happy' : event === 'gameReward' || settledEvent === 'gameReward' ? 'jump_cheer' : undefined;
    const pose = action === 'feed' ? foods[value]?.[2] : eventPoses[event] ?? eventPoses[settledEvent];
    const actionPose = resolvedAction as Pose | undefined;
    if (action === 'pet') {
      if (event !== 'petted' && event !== 'petLimit') say(pick('clickHead') ?? '', 'SHY_BLUSH', reply.state?.name);
    } else if (text || pose || actionPose || settledPose) say(text, actionPose ?? pose ?? settledPose, reply.state?.name);
    else if (action && ['adopt', 'coffee'].includes(action)) say(pick('click') ?? '', undefined, reply.state?.name);
  };
  const request = async (action?: string, value = '') => {
    if (inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller; setBusy(true); setError('');
    try {
      if (action && (pending.current?.action !== action || pending.current.value !== value)) {
        pending.current = { action, value, requestId: crypto.randomUUID() };
      }
      const config = { signal: controller.signal };
      const { data } = action === 'fortune' && window.localStorage.getItem(`${storage}:fortune:${new Date(clock).toISOString().slice(0, 10)}`) ? await apiClient.get<Reply>('/desktop-pet', config) : action ? await apiClient.post<Reply>('/desktop-pet', pending.current, config) : await apiClient.get<Reply>('/desktop-pet', config);
      if (controller.signal.aborted) return;
      const submittedAction = action ?? pending.current?.action;
      const submittedValue = action ? value : pending.current?.value ?? '';
      offset.current = data.serverNow - Date.now(); setClock(data.serverNow); setTestMode(Boolean(data.testMode)); setWorkBlocks(data.workBlocks ?? {}); setActionError(data.actionError ?? ''); setState(data.state); setSynced(true);
      applyReply(data, submittedAction, submittedValue);
      if (action || submittedAction) pending.current = null;
      if (action) lastFeedback.current = Date.now();
      if (data.event === 'gameStarted') { setHits(0); moveTarget(); }
      if (data.actionError) {
        if (action) pending.current = null;
        setError(data.actionError);
        return;
      }
      if (action === 'adopt' && !data.state) { setError('领养状态未返回，请刷新重试。'); setSynced(false); }
    } catch (e) {
      if (controller.signal.aborted) return;
      const response = (e as { response?: { status: number; data?: { detail?: unknown } } }).response;
      if (action === 'fortune' && !response) {
        const day = new Date(clock).toISOString().slice(0, 10);
        const key = `${storage}:fortune:${day}`;
        const savedFortune = window.localStorage.getItem(key);
        const fortuneIndex = Math.floor(Math.random() * fortunes.length);
        const todayFortune = savedFortune ?? fortunes[fortuneIndex];
        window.localStorage.setItem(key, todayFortune); setDailyFortune(todayFortune); setFortuneReveal(true);
        say(todayFortune, 'FORTUNE_SHAKE');
        pending.current = null;
        return;
      }
      if (response && response.status < 500) pending.current = null;
      if (action && !response && action !== 'fortune') {
        const interaction: { id: number; message: string; status?: number } = { id: ++pageActionCount.current, message: e instanceof Error ? e.message : '网络连接失败' };
        window.dispatchEvent(new CustomEvent('desktop-pet:api-error', { detail: interaction }));
        if (state?.satiety !== undefined && state.satiety >= 15 && Date.now() - lastPageActionAt.current > 10000) {
          lastPageActionAt.current = Date.now(); say(pick('apiError') ?? '', 'REACT_404');
        }
      }
      setError(response ? formatApiErrorDetail(response.data?.detail) : '网络连接失败，请重试。');
    } finally { if (inFlight.current === controller) { inFlight.current = null; setBusy(false); } }
  };
  useEffect(() => {
    const visibility = () => { setHidden(document.hidden); if (document.hidden) cancelAnimationFrame(flightFrame.current); };
    const resize = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
      window.requestAnimationFrame(() => { if (open || fullPanel) choosePanelSide(); });
    };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('resize', resize);
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('resize', resize);
      inFlight.current?.abort();
      inFlight.current = null;
      window.clearTimeout(timer.current);
      interactionTimers.current.forEach(id => window.clearTimeout(id));
      interactionTimers.current.clear();
      cancelAnimationFrame(replayFrame.current);
      cancelAnimationFrame(flightFrame.current);
    };
  }, []);
  useEffect(() => {
    if (hidden) return;
    void request();
    const interval = window.setInterval(() => { setClock(Date.now() + offset.current); setTimeReady(true); }, 1000);
    return () => { window.clearInterval(interval); inFlight.current?.abort(); inFlight.current = null; setBusy(false); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hidden]);
  const end = state?.activity?.end ?? state?.game?.end;
  useEffect(() => {
    if (hidden || !end) return;
    const id = window.setTimeout(() => { void request(state?.game ? 'finishGame' : undefined); }, Math.max(0, end - Date.now() - offset.current) + (busy ? 1200 : 250));
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hidden, end, busy, state?.game]);
  const canWalk = autoWalkEnabled && !hidden && synced && Boolean(state) && !end && !open && !fullPanel && !locked && !drag && !pressing.current && !sleeping && (!motion || motion === 'WALK') && (testMode || (state?.satiety ?? 0) >= 15);
  const canWork = Boolean(state) && !end;
  useEffect(() => {
    if (!canWalk) { setAutoWalk(false); return; }
    let timeout = 0;
    let raf = 0;
    let scheduled = false;
    const schedule = (delay: number) => {
      if (scheduled) return;
      scheduled = true;
      timeout = window.setTimeout(() => { scheduled = false; start(); }, delay);
    };
    const start = () => {
      if (motion && motion !== 'WALK' || pointer.current || document.hidden || Date.now() - lastFeedback.current < 1800) { schedule(3000); return; }
      const { x: from, y } = positionRef.current;
      const distance = 140 + Math.random() * 140;
      const direction = Math.random() < .5 ? -1 : 1;
      let to = panelClamp(from + direction * distance, minX, 0);
      if (Math.abs(to - from) < 90) to = panelClamp(from - direction * distance, minX, 0);
      if (Math.abs(to - from) < 8) { schedule(8000); return; }
      const duration = Math.abs(to - from) / Math.max(48, size * .48) * 1000;
      const startedAt = performance.now();
      setAutoWalk(true); setMotion('WALK'); setFacing(to > from ? 1 : -1);
      const tick = (now: number) => {
        const progress = panelClamp((now - startedAt) / duration, 0, 1);
        if (pointer.current || open || fullPanel || locked || document.hidden) { setAutoWalk(false); setMotion(null); return; }
        const next = { x: from + (to - from) * progress, y, tilt: 0 };
        setPosition(next);
        if (progress < 1) { raf = requestAnimationFrame(tick); return; }
        if (pointer.current || open || fullPanel || locked || document.hidden) { setAutoWalk(false); setMotion(null); return; }
        save(`${storage}:position`, next);
        setAutoWalk(false); setMotion(null);
        schedule(11000 + Math.random() * 7000);
      };
      raf = requestAnimationFrame(tick);
    };
    schedule(3500 + Math.random() * 2500);
    return () => { window.clearTimeout(timeout); cancelAnimationFrame(raf); };
  }, [canWalk, minX, minY, size, storage]);

  const careClock = useRef(clock);
  const [minutePulse, setMinutePulse] = useState(0);
  useEffect(() => {
    careClock.current = clock;
  }, [clock]);
  useEffect(() => {
    const id = window.setInterval(() => { careClock.current = Math.max(careClock.current + 60000, Date.now() + offset.current); setMinutePulse(value => value + 1); }, 60000);
    return () => window.clearInterval(id);
  }, []);
  useEffect(() => {
    if (hidden || !state || !synced || !timeReady || open || fullPanel || drag || testMode || Date.now() - lastFeedback.current < 18000) return;
    const careNow = careClock.current;
    const [h, m] = formatter.format(careNow).split(':').map(Number);
    const minutes = h * 60 + m;
    const windowState = care.find(([, start, stop]) => minutes >= start && minutes < stop || minutes + 1440 >= start && minutes + 1440 < stop);
    const localDay = new Date(careNow + 8 * 3600000).toISOString().slice(0, 10);
    const activity = state.activity;
    if (activity?.kind === 'work') {
      const quarter = Math.floor((careNow - activity.start) / 900000);
      const workKey = `${activity.start}:${quarter}`;
      if (quarter > 0 && careNow < activity.end && workNotice.current !== workKey && !notice) {
        const text = pick('workProgress') ?? '键盘敲了好一阵啦，起来活动一下吧。';
        workNotice.current = workKey;
        say(text, 'WORK_CODER');
        return;
      }
    }
    if (!notice && windowState && lastTimedCare.current[windowState[0]] !== localDay) {
      const key = `${storage}:care:${windowState[0]}`;
      if (local(key, '') !== localDay) {
        const lines = timeDialogue[windowState[0]];
        const text = pick(windowState[0]) ?? lines[Math.floor(Math.random() * lines.length)];
        lastTimedCare.current[windowState[0]] = localDay;
        save(key, localDay);
        say(text);
        return;
      }
    }
    if (minutes >= 690 && minutes < 765 && !activity && !notice && lastTimedCare.current.lunchPrompt !== localDay) {
      const key = `${storage}:care:lunchPrompt`;
      if (local(key, '') !== localDay) {
        const text = pick('lunch') ?? '午饭时间到，今天中午吃什么？';
        lastTimedCare.current.lunchPrompt = localDay;
        save(key, localDay);
        say(text);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hidden, minutePulse, timeReady, state, notice, open, fullPanel, drag, testMode]);
  useEffect(() => {
    if (open || fullPanel || hidden) return;
    const onActivity = () => { lastFeedback.current = Date.now(); userInactive.current = false; };
    window.addEventListener('pointerdown', onActivity, { passive: true });
    window.addEventListener('keydown', onActivity);
    let prevScroll = window.scrollY, prevAt = performance.now();
    const feedback = (text: string, pose: Pose) => { if (Date.now() - lastFeedback.current < 16000 || pointer.current || state?.activity || state?.satiety !== undefined && state.satiety < 15) return; lastFeedback.current = Date.now(); say(text, pose); };
    const scroll = () => { const now = performance.now(), y = window.scrollY; if (Math.abs(y - prevScroll) > Math.max(140, (now - prevAt) * 2.5)) { lastScrollAt.current = Date.now(); feedback(pick('idlePeek') ?? '', 'IDLE_PEEK'); } prevScroll = y; prevAt = now; };
    const copy = () => { const selection = getSelection(); if (!selection?.toString() || selection.rangeCount === 0 || Date.now() - lastCopyAt.current < 10000) return; lastCopyAt.current = Date.now(); const rect = selection.getRangeAt(0).getBoundingClientRect(); if (!locked) setPosition({ x: panelClamp(rect.left - innerWidth + 16, Math.min(0, size + 24 - innerWidth), 0), y: 0, tilt: 0 }); feedback(pick('reactCopy') ?? '', 'REACT_COPY'); };
    window.addEventListener('scroll', scroll, { capture: true, passive: true }); document.addEventListener('copy', copy);
    return () => { window.removeEventListener('scroll', scroll, true); document.removeEventListener('copy', copy); window.removeEventListener('pointerdown', onActivity); window.removeEventListener('keydown', onActivity); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hidden, open, locked, size, state?.name]);
  const [idlePulse, setIdlePulse] = useState(0);
  useEffect(() => { const id = window.setInterval(() => setIdlePulse(value => value + 1), 1000); return () => window.clearInterval(id); }, []);
  useEffect(() => {
    if (hidden || !synced || !state || !idleActionsEnabled || open || fullPanel || drag || state.activity || state.game || preview || motion || sleeping || autoWalk || Date.now() - lastIdleAt.current < idleDelay.current) return;
    if (!testMode && state.satiety < 15) { setMotion('REACT_CRY'); lastIdleAt.current = Date.now(); return; }
    if (Date.now() - (state.lastFedAt ?? state.updatedAt ?? Date.now()) > 30 * 60_000 && Math.random() < 0.45) { setMotion('IDLE_STRETCH'); lastIdleAt.current = Date.now(); return; }
    const idle = idlePool.map((pose, index) => ({ pose, weight: idleWeights[index] * (index === 2 && techContext ? 1.5 : 1) * (index === 3 && (state.satiety < 35 || userInactive.current) ? 2.5 : 1) * (index === 5 && Date.now() - lastScrollAt.current < 1800 ? 8 : 1) * (index === 4 && new Date(clock).getHours() >= 14 && new Date(clock).getHours() < 23 ? 2 : 1) * (index === 0 && Date.now() - (state.lastFedAt ?? Date.now()) > 30 * 60_000 ? 2 : 1) }));
    const total = idle.reduce((sum, entry) => sum + entry.weight, 0);
    let roll = Math.random() * total;
    const chosen = idle.find(entry => (roll -= entry.weight) < 0)?.pose ?? 'IDLE_STRETCH';
    lastIdleAt.current = Date.now();
    idleDelay.current = 12000 + Math.random() * 8000;
    setMotion(chosen);
    if (chosen === 'IDLE_PHONE') say('刷会儿社区热帖，别告诉站长我在摸鱼📱', chosen);
  }, [hidden, synced, state, testMode, open, fullPanel, drag, preview, motion, sleeping, autoWalk, idleActionsEnabled, idlePulse, techContext, clock]);
  useEffect(() => {
    const onActivity = () => { userInactive.current = false; lastFeedback.current = Date.now(); };
    const onError = (event: Event) => {
      if (hidden || sleeping || state?.activity || state?.satiety !== undefined && state.satiety < 15 || Date.now() - lastPageActionAt.current < 10000) return;
      const detail = (event as CustomEvent<{ status?: number }>).detail;
      if (detail?.status && detail.status < 500 && detail.status !== 404) return;
      lastPageActionAt.current = Date.now(); say(pick('apiError') ?? '', 'REACT_404');
    };
    const onCopy = () => {
      if (hidden || sleeping || state?.activity || state?.satiety !== undefined && state.satiety < 15) return;
      const now = Date.now();
      if (now - lastCopyAt.current < 10000) return;
      lastCopyAt.current = now;
      const rect = window.getSelection()?.rangeCount ? window.getSelection()!.getRangeAt(0).getBoundingClientRect() : null;
      copyPosition.current = { x: rect && rect.width ? rect.left + rect.width / 2 : window.innerWidth / 2, y: rect && rect.height ? rect.top : window.innerHeight - size - 30 };
      const character = floatingRef.current?.getBoundingClientRect();
      if (character && !locked) setPosition(position => ({ ...position, x: panelClamp((copyPosition.current?.x ?? character.left) - size / 2, minX, 0), y: panelClamp((copyPosition.current?.y ?? character.top) - size / 2, minY, 0) }));
      say(pick('reactCopy') ?? '', 'REACT_COPY');
    };
    const onScroll = () => {
      const now = Date.now();
      if (now - lastScrollAt.current < 140) return;
      if (lastScrollAt.current && now - lastScrollAt.current < 260 && Math.abs(window.scrollY - (Number(sessionStorage.getItem('dcpet:scrollY')) || 0)) > 90) setRecentScroll(value => value + 1);
      lastScrollAt.current = now;
      sessionStorage.setItem('dcpet:scrollY', String(window.scrollY));
      if (!scrollTimer.current) scrollTimer.current = window.setTimeout(() => { setRecentScroll(0); scrollTimer.current = 0; }, 800);
    };
    const activities = ['mousemove', 'keydown', 'pointerdown', 'touchstart'] as const;
    activities.forEach(name => window.addEventListener(name, onActivity, { passive: true }));
    window.addEventListener('copy', onCopy);
    window.addEventListener('desktop-pet:api-error', onError);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => { activities.forEach(name => window.removeEventListener(name, onActivity)); window.removeEventListener('copy', onCopy); window.removeEventListener('desktop-pet:api-error', onError); window.removeEventListener('scroll', onScroll); window.clearTimeout(scrollTimer.current); };
  }, [hidden, sleeping, state?.activity, size]);
  useEffect(() => {
    setTechContext(Boolean(document.querySelector('article, main pre code, main article, [data-page="docs"]')));
    const timer = window.setInterval(() => setPetPulse(value => value + 1), 15000);
    const observer = new MutationObserver(() => setTechContext(Boolean(document.querySelector('article, main pre code, main article, [data-page="docs"]'))));
    observer.observe(document.body, { childList: true, subtree: true });
    const activityCheck = window.setInterval(() => { userInactive.current = Date.now() - lastFeedback.current > 60000; }, 5000);
    return () => { window.clearInterval(timer); window.clearInterval(activityCheck); observer.disconnect(); };
  }, []);
  useEffect(() => {
    if (hidden || !synced || !state || open || fullPanel || drag || sleeping || state.activity || motion || preview || state.satiety >= 15 || Date.now() - lastPageActionAt.current < 10000) return;
    lastPageActionAt.current = Date.now(); setMotion('REACT_CRY');
    say('肚子咕咕叫啦，快给我一点吃的吧。', 'REACT_CRY');
  }, [hidden, synced, state, open, fullPanel, drag, sleeping, motion, preview, petPulse]);
  useEffect(() => {
    if (hidden || !synced || testMode || state?.activity || sleeping || drag || state?.satiety !== undefined && state.satiety < 15) return;
    if (recentScroll >= 2 && Date.now() - lastPageActionAt.current > 1800) { lastPageActionAt.current = Date.now(); setMotion('IDLE_PEEK'); say(pick('idlePeek') ?? '', 'IDLE_PEEK'); setRecentScroll(0); }
  }, [recentScroll, hidden, synced, state, testMode, sleeping, drag]);
  const moveTarget = () => {
    const next = 9 + Math.random() * 82;
    const current = visiblePosition.x + size / 2;
    setFacing(next * viewport.width > current ? 1 : -1);
    setTarget({ x: next, y: 18 + Math.random() * 65 });
  };
  const playRps = (choice: (typeof throws)[number]) => {
    if (rpsRound) return;
    const petChoice = throws[Math.floor(Math.random() * throws.length)];
    const difference = (throws.indexOf(petChoice) - throws.indexOf(choice) + throws.length) % throws.length;
    const label = difference === 0 ? '平局' : difference === 1 ? '你赢了' : '桌宠赢了';
    setRpsRound({ player: choice, pet: petChoice, label });
    say(`我出${petChoice}！${pick(difference === 0 ? 'rockTie' : difference === 1 ? 'rockLose' : 'rockWin') ?? ''}`, difference === 2 ? 'JUMP_CHEER' : difference === 1 ? 'ANGRY_POUT' : 'SHY_BLUSH');
  };
  const quickDash = (event: React.MouseEvent<HTMLButtonElement>) => {
    const nextX = panelClamp(event.clientX - size / 2, minX, 0);
    const nextY = Math.max(minY, Math.min(0, event.clientY - size / 2));
    setFacing(nextX < visiblePosition.x ? -1 : 1);
    setMotion('RUN'); setAutoWalk(false);
    setPosition({ x: nextX, y: nextY, tilt: 0 });
    scheduleInteraction(() => setMotion(current => current === 'RUN' ? null : current), 2200);
  };
  const resetRps = () => { setRpsOpen(false); setRpsRound(null); };
  const closePanels = () => { setOpen(false); setFullPanel(false); setPreview(null); resetRps(); };
  useEffect(() => {
    if (!open && !fullPanel) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closePanels();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open, fullPanel]);
  const togglePanel = () => {
    if (open || fullPanel) { closePanels(); return; }
    lastFeedback.current = Date.now();
    choosePanelSide();
    setOpen(true);
    if (!synced) void request();
  };
  const chooseTab = (next: string) => { lastFeedback.current = Date.now(); setOpen(false); setTab(next); setFullPanel(true); setPreview(null); if (next === '喂食' || next === '黄历' || next === '打工' || next === '玩耍') void request(); if (next === '黄历') { const key = `${storage}:fortune:${new Date(clock).toISOString().slice(0, 10)}`; const saved = window.localStorage.getItem(key); setDailyFortune(saved ?? state?.fortune ?? ''); setFortuneReveal(Boolean(saved || state?.fortune)); } };
  const handlePetHit = (head: boolean) => {
    if (drag) return;
    if (!state) {
      say(synced ? '你好！从右上角的三个点可以打开领养面板。' : '我正在同步状态，先跟你打个招呼！');
      if (!synced) void request();
      return;
    }
    if (!testMode && (sleeping || state.activity?.kind === 'sleep')) { say(pick('clickNight') ?? '', 'SLEEP_ZZZ'); return; }
    if (state.activity || state.game) { say(pick('clickBody') ?? '我正在忙，一会儿再聊！'); return; }
    const now = Date.now();
    if (now < angryUntil.current) { say(pick('rapidClick') ?? '', 'ANGRY_POUT'); return; }
    clickStreak.current.count = now - clickStreak.current.last < 3000 ? clickStreak.current.count + 1 : 1;
    clickStreak.current.last = now;
    if (clickStreak.current.count >= 4) {
      clickStreak.current.count = 0; angryUntil.current = now + 5000;
      say(pick('rapidClick') ?? clickStreakLines[Math.floor(Math.random() * clickStreakLines.length)], 'ANGRY_POUT');
      return;
    }
    if (head) {
      const advancedPet = (state.pets ?? 0) >= 3;
      if (!inFlight.current) void request('pet');
      say(pick(advancedPet ? 'petted' : 'clickHead') ?? '', advancedPet ? 'REACT_PET_HEAD' : 'SHY_BLUSH');
      return;
    }
    const hour = Number(formatter.format(clock).split(':')[0]);
    const event = !testMode && isNightHour(hour) ? 'clickNight' : !testMode && state.satiety < 30 ? 'clickLowSatiety' : !testMode && state.mood < 30 ? 'clickLowMood' : state.mood > 75 ? 'clickMood' : 'click';
    const lines = [...(event === 'click' ? [] : dialogue[event] ?? []), ...(dialogue[state.personality] ?? []), ...dialogue.click, ...dialogue.clickExtra];
    say(pick(`${event}:${state.personality}`, lines) ?? '', !testMode && isNightHour(hour) ? 'SLEEP_ZZZ' : undefined);
  };
  const down = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || locked) return;
    pressing.current = true;
    lastFeedback.current = Date.now();
    if (motion === 'WALK') { setMotion(null); setSleeping(false); }
    cancelAnimationFrame(flightFrame.current); setLanding(false);
    e.currentTarget.setPointerCapture(e.pointerId);
    pointer.current = { id: e.pointerId, x: e.clientX, y: e.clientY, lastX: e.clientX, at: performance.now(), velocity: 0, base: visiblePosition, moved: false };
  };
  const move = (e: PointerEvent<HTMLButtonElement>) => {
    const p = pointer.current;
    if (!p || p.id !== e.pointerId) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (!p.moved && Math.hypot(dx, dy) < 6) return;

    p.moved = true; setDrag(true); const at = performance.now();
    p.velocity = (e.clientX - p.lastX) / Math.max(8, at - p.at); p.lastX = e.clientX; p.at = at;
    if (Math.abs(dx) > 2) setFacing(dx < 0 ? -1 : 1);
    setPosition({ x: panelClamp(p.base.x + dx, minX, 0), y: panelClamp(p.base.y + dy, minY, 0), tilt: Math.max(-24, Math.min(24, p.velocity * 13)) });
  };
  const up = (e: PointerEvent<HTMLButtonElement>) => {
    const p = pointer.current;
    if (!p || p.id !== e.pointerId) return;
    pointer.current = null;
    pressing.current = false;
    if (!p.moved) return;
    suppressNextClick.current = true;
    scheduleInteraction(() => { suppressNextClick.current = false; }, 0);
    setDrag(false);
    if (e.type === 'pointerup') { save(`${storage}:position`, position); if (autoWalk) { setAutoWalk(false); setMotion(null); } return; }
    const start = performance.now(), origin = visiblePosition;
    const velocity = start - p.at < 90 ? Math.max(-1.5, Math.min(1.5, p.velocity)) : 0;
    if (Math.abs(velocity) > 1) { setFacing(velocity > 0 ? -1 : 1); say('慢一点，我的呆毛都要转晕了。', 'EAT_DIZZY'); }
    const fall = (now: number) => {
      const t = Math.min(now - start, 700), y = Math.min(0, origin.y + .0026 * t * t);
      const x = panelClamp(origin.x + velocity * t * .48, minX, 0);
      if (Math.abs(x - origin.x) > 2) setFacing(x < origin.x ? -1 : 1);
      setPosition({ x, y, tilt: origin.tilt * Math.max(0, 1 - t / 260) });
      if (y < 0 && t < 700) flightFrame.current = requestAnimationFrame(fall);
      else { setPosition(prev => ({ ...prev, y: 0, tilt: 0 })); setLanding(true); }
    };
    flightFrame.current = requestAnimationFrame(fall);
  };
  const activity = state?.activity;
  const activityPose = activity?.kind === 'work' ? jobs[activity.key]?.[1] : activity?.kind === 'travel' ? 'TRAVEL_BAG' : activity?.kind === 'tea' ? 'TEA_TIME' : activity?.kind === 'sleep' ? 'BED_TUCK' : state?.game ? 'GAME_NET' : undefined;
  const hour = Number(formatter.format(clock).split(':')[0]);
  const lowEnergySleep = Boolean(!testMode && state && state.energy < 15);
  const extremeHunger = Boolean(!testMode && state && state.satiety < 15);
  const interactionPose = Boolean(motion && ['REACT_COPY', 'REACT_404', 'REACT_PET_HEAD', 'ZEN_FLOAT', 'RPS_READY', 'SHY_BLUSH', 'JUMP_CHEER', 'ANGRY_POUT'].includes(motion));
  const sleepPose: Pose | undefined = !testMode && (sleeping || hour >= 1 && hour < 7 || lowEnergySleep) ? 'SLEEP_ZZZ' : undefined;
  const basePose: Pose = motion ?? activityPose ?? sleepPose ?? (!testMode && state?.satiety !== undefined && state.satiety < 15 ? 'REACT_CRY' : !testMode && state && state.satiety < 30 ? 'IDLE_POKE' : state && state.mood < 25 ? 'ANGRY_POUT' : 'IDLE_STAND');
  const pose: Pose = drag ? 'DRAG' : preview ?? (prayerOpen || zenUntil > Date.now() ? 'ZEN_FLOAT' : undefined) ?? (rpsOpen ? 'RPS_READY' : undefined) ?? (interactionPose ? motion! : undefined) ?? (activity?.kind === 'work' ? activityPose : undefined) ?? sleepPose ?? (extremeHunger ? 'REACT_CRY' : undefined) ?? basePose;
  const bubbleMin = panelSide === 'left' ? viewport.width / 2 + 12 : 12;
  const bubbleMax = panelSide === 'right' ? viewport.width / 2 - 12 : viewport.width - 12;
  const bubbleWidth = Math.max(0, Math.min(260, bubbleMax - bubbleMin));
  const bubbleAbove = petTopY >= 128;
  const bubblePosition = {
    width: bubbleWidth,
    left: panelClamp(petCenterX - bubbleWidth / 2, bubbleMin, bubbleMax - bubbleWidth),
    ...(bubbleAbove ? { bottom: viewport.height - petTopY + 10 } : { top: petTopY + size + 10 }),
    maxHeight: bubbleAbove ? petTopY - 22 : viewport.height - petTopY - size - 22,
  };
  const remain = end ? Math.max(0, Math.ceil((end - clock) / 1000)) : 0;
  const time = [Math.floor(remain / 3600), Math.floor(remain / 60) % 60, remain % 60].map(n => String(n).padStart(2, '0')).join(':');
  const level = state ? levels.filter(exp => state.exp >= exp).length : 1;
  const shownFortune = state?.fortune ?? dailyFortune;
  const command = (action: string, value?: string) => { setPreview(null); void request(action, value); };
  const button = (label: string, action: string, value?: string, disabled = false) => <button type="button" disabled={busy || disabled} onClick={() => command(action, value)}>{label}</button>;
  return <aside className="dcpet" aria-label="D小妹桌面宠物" data-hidden={hidden} data-drag={drag} data-walk={motion === 'WALK'}>
    {notice && <div className="dcpet-bubble" role="status" style={bubblePosition}>{notice}</div>}
    <div ref={floatingRef} className="dcpet-floating" style={{ width: size, transform: `translate3d(${visiblePosition.x}px,${visiblePosition.y}px,0)` }}>
      <button type="button" className="dcpet-character" style={{ height: size, transform: `rotate(${position.tilt}deg)` }} aria-label={`和${state?.name ?? 'D小妹'}说话`} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onDoubleClick={quickDash} onClick={e => { if (suppressNextClick.current) { suppressNextClick.current = false; return; } handlePetHit(e.detail > 0 && e.clientY - e.currentTarget.getBoundingClientRect().top < size * .45); }}>
        <span className={landing ? 'dcpet-land' : 'dcpet-body'} onAnimationEnd={e => { if (e.target === e.currentTarget) setLanding(false); }}><Sprite pose={pose} manifest={spriteManifest} facing={facing} hidden={hidden} displaySize={size} onOneShotEnd={preview ? previewOneShotEnd : onOneShotEnd} /></span>
      </button>
      <button type="button" className="dcpet-menu" aria-label="桌宠菜单" aria-expanded={open || fullPanel} aria-haspopup="dialog" onClick={togglePanel}>⋯</button>
    </div>
    {open && <section className="dcpet-panel" data-side={panelSide} style={{ left: panelPosition.left, top: panelPosition.top, width: panelPosition.width }} role="dialog" aria-label="桌宠快捷面板">
      <header><strong>{state?.name ?? 'D小妹'} <small>快捷面板</small></strong><button type="button" onClick={closePanels}>收起</button></header>
      <div>
      {!state ? <div>{busy ? <p>读取桌宠中…</p> : <p>{button('领养 D小妹', 'adopt')}</p>}</div> : <>
        {testMode && <div role="status" className="dcpet-test-badge">超级管理员测试模式 · 状态与食物保持满值</div>}
        <label className="dcpet-row"><span>大小 {size}px</span><input type="range" min="80" max="160" step="10" value={size} onChange={e => { const value = +e.target.value; setSize(value); save(`${storage}:size`, value); }} /></label>
        <label className="dcpet-row"><span>锁定位置</span><input type="checkbox" checked={locked} onChange={e => { setLocked(e.target.checked); save(`${storage}:locked`, e.target.checked); }} /></label>
        <label className="dcpet-row"><span>允许自动散步</span><input type="checkbox" checked={autoWalkEnabled} onChange={e => { setAutoWalkEnabled(e.target.checked); save(`${storage}:autoWalk`, e.target.checked); }} /></label>
        <label className="dcpet-row"><span>待机动作与敲键盘</span><input type="checkbox" checked={idleActionsEnabled} onChange={e => { setIdleActionsEnabled(e.target.checked); save(`${storage}:idleActions`, e.target.checked); }} /></label>
      </>}
        <div className="dcpet-actions">
          {state && <button type="button" onClick={() => chooseTab('状态')}>桌宠状态</button>}
          <button type="button" onClick={() => chooseTab('设置')}>打开桌宠设置</button>
          <button type="button" onClick={onDisable}>关闭桌宠</button>
        </div>
      </div>
    </section>}
    {fullPanel && <section className="dcpet-panel" data-side={panelSide} style={{ left: panelPosition.left, top: panelPosition.top, width: panelPosition.width }} role="dialog" aria-label="桌宠控制台">
      <header><strong>{state?.name ?? 'D小妹'} <small>{testMode ? '超级管理员特权' : '桌宠控制台'}</small></strong><button type="button" onClick={onDisable}>关闭桌宠</button><button type="button" aria-label="关闭面板" onClick={closePanels}>×</button></header>
      <nav>{tabs.map(item => <button type="button" key={item} aria-pressed={tab === item} onClick={() => chooseTab(item)}>{item}</button>)}</nav>
      {testMode && <div role="status" className="dcpet-test-badge">超级管理员测试模式 · 饱食、心情、精力及食物均保持满值</div>}
      {actionError && <div role="status" className="dcpet-test-badge">{actionError}</div>}
      {error && <div role="alert" className="dcpet-error">{error} <button type="button" disabled={busy} onClick={() => void request()}>重新同步</button>{pending.current && <button type="button" disabled={busy} onClick={() => void request(pending.current!.action, pending.current!.value)}>重试上次操作</button>}</div>}
      {!state && tab !== '动作预览' && (busy ? <p>读取桌宠数据中…</p> : <p>{button('领养 D小妹', 'adopt')}</p>)}
      {state && tab === '状态' && <><p>Lv.{level} · {state.exp} EXP · {state.coins} DC币 {state.communityBadge && <DesktopPetBadge level={state.communityBadge} />}</p>{level < 7 && <progress max={levels[level] - levels[level - 1]} value={state.exp - levels[level - 1]} aria-label="升级进度" />}{([['饱食', state.satiety], ['心情', state.mood], ['精力', state.energy]] as const).map(([label, value]) => <label className="dcpet-meter" key={label}><span>{label}</span><progress value={value} max={100} /><span>{Math.round(value)}</span></label>)}<p>今日打工经验：{state.jobExp}/10 EXP</p><div className="dcpet-actions">{button('摸摸头', 'pet')}{button('哄睡', 'sleep', '', Boolean(end))}<button type="button" onClick={() => { say(pick('encourage') ?? '今天的努力都算数，继续加油！', 'JUMP_CHEER'); replayAction('JUMP_CHEER'); }}>应援</button></div></>}
      {state && tab === '喂食' && <><p>{state.coins} DC币 · 免费冰美式 {state.coffeeClaims}/2 {button('领一杯', 'coffee', '', state.coffeeClaims >= 2)}</p>{Object.entries(foods).map(([key, [name, price]]) => <div className="dcpet-row" key={key}><span>{name} × {state.inventory[key] ?? 0}</span>{price !== null ? button(`买 ${price} 币`, 'buyFood', key, state.coins < price) : <small>掉落</small>}{button('投喂', 'feed', key, !(state.inventory[key] > 0))}</div>)}</>}
      {state && tab === '黄历' && <section className="dcpet-fortune" aria-live="polite"><span className="dcpet-fortune-icon" aria-hidden="true">{fortuneReveal ? '签' : '卜'}</span><h3>{fortuneReveal ? '今日极客黄历' : '黄历摇摇签'}</h3><p>{fortuneReveal ? shownFortune || '今日签文尚未生成，摇一签看看吧。' : '每天一签，只抽一次；抽过后可随时回来看。'}</p><button type="button" disabled={busy} onClick={() => { if (shownFortune) setFortuneReveal(true); else { setFortuneReveal(false); command('fortune'); } }}>{shownFortune ? '查看今日签' : '摇签揭晓'}</button></section>}
      {state && tab === '打工' && <>{Object.entries(jobs).map(([key, [label]]) => { const blocked = workBlocks[key] ?? null; return <div className="dcpet-row" key={key}><span>{label}{blocked && <small className="dcpet-work-block"> · {blocked}</small>}</span>{button(activity?.key === key ? '打工中' : '开始工作', 'startWork', key, !canWork || Boolean(blocked))}</div>; })}{!activity && state.game && <p>抓 Bug 挑战进行中 · {time}</p>}{activity?.kind === 'work' && <p>工作进行中 · {time} {button('提前结束', 'recall')}</p>}{activity && activity.kind !== 'work' && <p>当前活动：{activity.kind === 'sleep' ? '睡觉' : activity.kind === 'tea' ? '下午茶' : '赛博游历'} · {time} <button type="button" disabled={busy} onClick={() => command('restCancel')}>取消活动并打工</button></p>}<p>今日打工经验：{state.jobExp}/{testMode ? '不限' : 10} EXP；经验封顶后除主播、运维、保安外仍可接单赚币。</p></>}
      {state && tab === '黄历' && <button type="button" onClick={() => { setPrayerOpen(true); setMotion('ZEN_FLOAT'); scheduleInteraction(() => { setPrayerOpen(false); setMotion(current => current === 'ZEN_FLOAT' ? null : current); }, 10000); }}>祈福彩蛋</button>}
      {prayerOpen && <button type="button" aria-label="关闭祈福彩蛋" onClick={() => { setPrayerOpen(false); setMotion(null); }}>关闭祈福</button>}
      {state && tab === '玩耍' && <><div className="dcpet-row"><span>极客猜拳 · 石头剪刀布</span><button type="button" onClick={() => { setRpsOpen(true); setRpsRound(null); setMotion('RPS_READY'); }}>开始猜拳</button></div>{rpsOpen && <div className="dcpet-rps" role="group" aria-label="石头剪刀布对决"><p>{rpsRound ? `你出${rpsRound.player} · D小妹出${rpsRound.pet}` : '选一个出拳，看看谁会赢！'}</p>{rpsRound && <strong className="dcpet-rps-result" aria-live="polite">{rpsRound.label}</strong>}<div className="dcpet-actions">{throws.map(choice => <button type="button" key={choice} disabled={Boolean(rpsRound)} onClick={() => playRps(choice)}>{choice}</button>)}</div>{rpsRound && <button type="button" onClick={() => { setRpsRound(null); setMotion('RPS_READY'); }}>再来一局</button>}<button type="button" onClick={() => { resetRps(); setMotion(null); }}>关闭</button></div>}<div className="dcpet-row"><span>抓 Bug · 15 秒挑战 · 命中可获奖励</span>{button(state.game ? '挑战进行中' : '开始抓 Bug', 'startGame', '', Boolean(end))}</div>{state.game && <><p>剩余 {time} · 命中 {hits}</p><div className="dcpet-game"><button type="button" aria-label="抓住 Bug" style={{ left: `${target.x}%`, top: `${target.y}%` }} disabled={remain === 0} onClick={() => { setHits(v => v + 1); moveTarget(); }}>Bug</button></div></>}
        <div className="dcpet-row"><span>赛博游历 · 2 小时</span><select aria-label="旅行便当" value={travelFood} onChange={e => setTravelFood(e.target.value)}>{Object.entries(foods).map(([key, [name]]) => <option key={key} value={key}>{name} × {state.inventory[key] ?? 0}</option>)}</select>{button('出发', 'startTravel', travelFood, Boolean(end) || !state.inventory[travelFood])}</div>{activity?.kind === 'travel' && <p>旅途目的地：{activity.key} · {time}</p>}
        <p>纪念品：{state.souvenirs.join('、') || '暂无'}</p><div className="dcpet-row"><span>下午茶 · 5 分钟</span>{button('蛋糕 + 咖啡', 'tea', '', Boolean(end) || !state.inventory.coffee || !state.inventory.cake)}</div></>}
      {state && tab === '勋章' && <><p>勋章不会出现在公开主页或评论。</p><div className="dcpet-actions">{levels.map((_, i) => <button type="button" disabled={busy || level <= i} aria-pressed={state.communityBadge === i + 1} key={i} onClick={() => command('badge', String(i + 1))}><DesktopPetBadge level={i + 1} /></button>)}{button('隐藏勋章', 'badge')}</div></>}
      {tab === '设置' && <>{state && <><form className="dcpet-row" onSubmit={e => { e.preventDefault(); command('rename', String(new FormData(e.currentTarget).get('name'))); }}><input key={state.name} name="name" aria-label="宠物名" defaultValue={state.name} required /><button disabled={busy}>改名{state.renameCount ? ' · 15 币' : ' · 首次免费'}</button></form><label className="dcpet-row"><span>人格</span><select value={state.personality} disabled={busy} onChange={e => command('personality', e.target.value)}><option value="tsundere">傲娇常态</option><option value="sharp">毒舌干活</option><option value="lazy">深夜摸鱼</option></select></label></>}<label className="dcpet-row"><span>形象大小 {size}px</span><input type="range" min="80" max="160" step="10" value={size} onChange={e => { const value = +e.target.value; setSize(value); save(`${storage}:size`, value); }} /></label><label className="dcpet-row"><span>锁定位置</span><input type="checkbox" checked={locked} onChange={e => { setLocked(e.target.checked); save(`${storage}:locked`, e.target.checked); }} /></label></>}
      {tab === '动作预览' && <><label className="dcpet-row"><span>36 帧动作检查</span><select aria-label="预览动作" value={preview ?? ''} onChange={e => setPreview((e.target.value || null) as Pose | null)}><option value="">自动</option>{Object.keys(animations).map(key => <option key={key}>{key}</option>)}</select></label><button type="button" onClick={() => setFacing(v => -v)}>镜像翻转</button></>}
    </section>}
  </aside>;
}
