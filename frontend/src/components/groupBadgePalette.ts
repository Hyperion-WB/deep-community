/** Web display catalog; the backend contract test checks names and range. */
export const GROUP_BADGE_NAMES = [
  '刚来蹭网', '潜水观光', '偶尔冒泡', '水群新兵', '稳定出没',
  '话题搭子', '吃瓜选手', '消息机器', '群聊常客', '活跃选手',
  '话题发动机', '楼王预备役', '抬杠大师', '爆料观察员', '气氛支柱',
  '常驻原住民', '群里老面孔', '传说路人', '群内传说',
  '星火巡游', '晴海报信', '茶楼说书', '竹间知音', '月下领航',
  '云台执笔', '熔金旅人', '青岚守望', '夜航观星', '飞花掌柜',
  '长街拾光', '霓光织手', '深海听潮', '绛雪来客', '山门领路',
  '层云放歌', '琥珀见证', '松风信使', '长夜点灯', '赤霞奏鸣',
  '镜湖浮影', '苍穹引路', '玫瑰星轨', '银湾归帆', '极光漫游',
  '曙光织梦', '云外踏歌', '余晖收藏', '流光见证', '天幕点星',
  '次元锚点',
] as const;

type Triplet = readonly [string, string, string];
type Finish = 'metal' | 'gem' | 'prism';

const LEVEL_STOPS: readonly Triplet[] = [
  // 01–06: slate, mist, leaf, indigo, lavender, cobalt; preserve the original hue order.
  ['218 17% 26%', '217 17% 38%', '220 18% 29%'],
  ['199 38% 26%', '194 37% 35%', '205 35% 26%'],
  ['157 35% 23%', '152 34% 34%', '166 29% 25%'],
  ['219 49% 25%', '216 41% 40%', '229 35% 31%'],
  ['257 44% 25%', '258 39% 42%', '270 41% 29%'],
  ['225 51% 29%', '229 51% 43%', '241 54% 31%'],
  // 07–19: original gem and metal families with a controlled, legible specular stop.
  ['157 65% 22%', '149 66% 27%', '172 51% 18%'],
  ['184 63% 23%', '178 60% 29%', '222 55% 30%'],
  ['221 67% 33%', '218 63% 45%', '244 56% 29%'],
  ['273 57% 27%', '273 51% 40%', '281 54% 24%'],
  ['320 61% 29%', '325 56% 38%', '321 48% 24%'],
  ['11 63% 32%', '14 60% 39%', '347 53% 25%'],
  ['32 63% 21%', '34 64% 32%', '25 50% 20%'],
  ['218 29% 25%', '214 24% 41%', '229 28% 25%'],
  ['163 69% 18%', '174 64% 27%', '200 49% 23%'],
  ['342 58% 25%', '345 62% 38%', '317 57% 22%'],
  ['227 55% 24%', '223 64% 42%', '246 49% 33%'],
  ['271 43% 24%', '283 39% 39%', '317 38% 32%'],
  ['35 38% 24%', '38 52% 33%', '278 27% 24%'],
  // 20–39: alternate warm and cool highlights so neighboring ranks are easy to distinguish.
  ['349 61% 22%', '9 65% 39%', '329 47% 26%'],   // ember
  ['215 59% 23%', '189 66% 28%', '238 47% 29%'], // clear sea
  ['21 52% 20%', '30 57% 34%', '356 50% 25%'],   // tea house
  ['142 42% 20%', '157 48% 31%', '195 39% 24%'], // bamboo
  ['224 47% 19%', '266 47% 42%', '292 49% 28%'], // moon
  ['208 41% 22%', '219 33% 42%', '232 28% 29%'], // cloud slate
  ['24 59% 22%', '45 63% 30%', '15 50% 26%'],    // forged gold
  ['172 64% 16%', '161 59% 30%', '213 51% 22%'], // green haze
  ['232 74% 19%', '235 63% 44%', '274 53% 29%'], // night sea
  ['304 46% 22%', '329 54% 37%', '351 52% 26%'], // hibiscus
  ['357 49% 24%', '26 67% 33%', '278 38% 26%'],  // lantern street
  ['258 66% 24%', '287 48% 41%', '197 58% 24%'], // neon
  ['207 62% 17%', '205 70% 35%', '185 61% 22%'], // deep tide
  ['341 56% 19%', '355 64% 38%', '256 51% 26%'], // crimson snow
  ['102 33% 20%', '93 53% 29%', '152 47% 22%'],  // mountain grove
  ['217 53% 23%', '198 58% 34%', '275 41% 28%'], // cloudbank
  ['42 63% 18%', '38 67% 31%', '327 53% 25%'],   // amber
  ['162 56% 18%', '140 42% 32%', '216 50% 23%'], // pine
  ['287 44% 20%', '310 59% 35%', '11 55% 29%'],  // late light
  ['8 66% 23%', '359 64% 40%', '38 59% 26%'],    // red dawn
  // 40–49: jewel-tone pairings with iridescent edges, not repeated hues.
  ['207 51% 22%', '183 64% 29%', '278 48% 30%'], // mirror lake
  ['238 58% 22%', '216 67% 41%', '322 53% 29%'], // open sky
  ['319 50% 22%', '330 54% 41%', '245 64% 28%'], // rose orbit
  ['221 37% 24%', '211 31% 41%', '160 57% 24%'], // silver bay
  ['163 58% 19%', '172 62% 31%', '280 56% 32%'], // aurora
  ['7 62% 23%', '40 68% 31%', '311 54% 29%'],    // dawn
  ['267 55% 22%', '254 59% 42%', '197 58% 26%'], // cloud song
  ['326 50% 24%', '14 63% 39%', '36 65% 26%'],   // afterglow
  ['184 62% 18%', '220 61% 40%', '287 60% 30%'], // flowing light
  ['235 59% 18%', '280 60% 42%', '162 62% 23%'], // starlit sky
  ['339 61% 24%', '261 64% 43%', '182 63% 23%'], // AI-exclusive anchor
];

export const GROUP_BADGE_MAX_LEVEL = GROUP_BADGE_NAMES.length;

export function normalizeGroupBadgeLevel(level: number) {
  const parsed = Math.floor(Number(level));
  return Math.min(GROUP_BADGE_MAX_LEVEL, Math.max(1, Number.isNaN(parsed) ? 1 : parsed));
}

export function groupBadgeAppearance(level: number) {
  const lv = normalizeGroupBadgeLevel(level);
  const stops = LEVEL_STOPS[lv - 1].map((color) => `hsl(${color})`);
  const hue = Number(LEVEL_STOPS[lv - 1][1].split(' ', 1)[0]);
  const finish: Finish | undefined = lv >= 39 ? 'prism' : lv >= 17 ? 'gem' : lv >= 13 ? 'metal' : undefined;

  return {
    level: lv,
    name: GROUP_BADGE_NAMES[lv - 1],
    stops,
    finish,
    gradient: `linear-gradient(${lv >= 39 ? '116' : '135'}deg, ${stops[0]}, ${stops[1]} 46%, ${stops[2]})`,
    glow: `hsl(${hue} ${lv >= 39 ? '64' : '52'}% ${lv >= 39 ? '71' : '63'}%)`,
  };
}
