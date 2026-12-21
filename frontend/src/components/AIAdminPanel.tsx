import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Bot, RefreshCw, Search, Save, Loader2, CheckCircle2, UserRound, Sparkles, Upload } from 'lucide-react';
import { apiClient, UPLOAD_TIMEOUT } from '../api/client';
import { useToast } from './Toast';
import { AIAvatarDraft, useAIAvatarDraft } from './AIAvatarDraft';
import { CustomDropdown } from './CustomDropdown';

/** 内置厂商（与后端 ai_service.AI_VENDORS 对应），选「自定义」可自由填 base_url */
const ADMIN_SECTIONS = [
  ['profile', 'D 小妹形象'],
  ['model', '模型连接'],
  ['replies', '自动回复'],
] as const;
type AdminSection = typeof ADMIN_SECTIONS[number][0];

const VENDOR_PRESETS = [
  { value: 'openai', label: 'OpenAI', base: 'https://api.openai.com/v1' },
  { value: 'deepseek', label: 'DeepSeek', base: 'https://api.deepseek.com/v1' },
  { value: 'dashscope', label: '通义千问', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
  { value: 'zhipu', label: '智谱 GLM', base: 'https://open.bigmodel.cn/api/paas/v4' },
  { value: 'moonshot', label: 'Moonshot', base: 'https://api.moonshot.cn/v1' },
  { value: 'siliconflow', label: '硅基流动', base: 'https://api.siliconflow.cn/v1' },
  { value: 'gemini', label: 'Google Gemini', base: 'https://generativelanguage.googleapis.com/v1beta/openai' },
  { value: 'ark', label: '火山方舟 · 豆包', base: 'https://ark.cn-beijing.volces.com/api/v3' },
  { value: 'qianfan', label: '百度千帆 · 文心', base: 'https://qianfan.baidubce.com/v2' },
  { value: 'hunyuan', label: '腾讯混元', base: 'https://api.hunyuan.cloud.tencent.com/v1' },
  { value: 'openrouter', label: 'OpenRouter', base: 'https://openrouter.ai/api/v1' },
  { value: 'ollama', label: 'Ollama（本地）', base: 'http://localhost:11434/v1' },
  { value: 'custom', label: '自定义', base: '' },
];

type Emotion = { key: string; label: string; icon: string; hint: string; examples: string[] };
const EMOTION_FALLBACK: Emotion[] = [
  { key: 'humor', label: '梗王', icon: '😂', hint: '一句极客梗收尾', examples: [] },
  { key: 'normal', label: '冷面观察员', icon: '😐', hint: '零情绪、只陈述事实', examples: [] },
  { key: 'warm', label: '温柔前辈', icon: '🫶', hint: '共情 + 具体鼓励', examples: [] },
  { key: 'sharp', label: '毒舌评审', icon: '🔪', hint: '挑毛病 + 给解法', examples: [] },
  { key: 'hype', label: '捧场王', icon: '🎉', hint: '夸张夸奖 + 感叹号', examples: [] },
  { key: 'nerd', label: '考据党', icon: '🔍', hint: '必提一个技术细节', examples: [] },
  { key: 'poet', label: '文艺比喻', icon: '🌙', hint: '生活化比喻收尾', examples: [] },
  { key: 'curious', label: '好奇宝宝', icon: '❓', hint: '以具体问题结尾', examples: [] },
];

export const AIAdminPanel: React.FC = () => {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [section, setSection] = useState<AdminSection>('profile');
  const savedConfig = useRef('');
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [sample, setSample] = useState('');
  const [emotions, setEmotions] = useState<Emotion[]>(EMOTION_FALLBACK);
  const [cardInfo, setCardInfo] = useState<any>(null);
  const [uploadingCard, setUploadingCard] = useState(false);
  const [digestPreview, setDigestPreview] = useState<string>('');
  const [models, setModels] = useState<string[]>([]);
  const [modelQuery, setModelQuery] = useState('');
  const [fetchingModels, setFetchingModels] = useState(false);
  const avatar = useAIAvatarDraft();
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [cfg, setCfg] = useState({
    ai_vendor: 'openai',
    ai_base_url: 'https://api.openai.com/v1',
    ai_model: '',
    ai_user_name: 'AI 小助手',
    ai_user_avatar: '',
    ai_style: 'humor',
    ai_enabled: '0',
    ai_auto_comment: '1',
    ai_daily_limit: '50',
    ai_reply_buffer_sec: '20',
    ai_disable_thinking: '0',
    ai_persona_name: '',
    ai_persona_desc: '',
    ai_persona_card: '',
    ai_catchphrase: '',
    ai_reply_mode: 'hybrid',
    ai_reply_phrases: '',
    ai_emotion_intensity: '50',
    ai_mood_enabled: '1',
    ai_fun_enabled: '1',
    ai_api_key_masked: '',
    ai_api_key_set: false,
  });

  const load = async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      const res = await apiClient.get('/admin/ai/config');
      if (!res.data?.config || typeof res.data.config !== 'object') throw new Error('invalid config');
      setCfg((prev) => {
        const next = { ...prev, ...res.data.config };
        savedConfig.current = JSON.stringify(next);
        return next;
      });
      if (res.data?.emotions?.length) setEmotions(res.data.emotions);
      apiClient.get('/admin/ai/digest-preview')
        .then((r) => setDigestPreview(
          r.data?.mood ? `今日心情：${r.data.mood}｜今日已回复 ${r.data.count} 条` : ''
        ))
        .catch(() => undefined);
    } catch (err: any) {
      setLoadFailed(true);
      toast.error(err?.response?.data?.detail || '读取 AI 配置失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(); }, []);

  const filteredModels = useMemo(() => {
    const q = modelQuery.trim().toLowerCase();
    return q ? models.filter((m) => m.toLowerCase().includes(q)) : models;
  }, [models, modelQuery]);

  const handleVendorChange = (v: string) => {
    setModels([]); setModelQuery(''); setSample('');
    const preset = VENDOR_PRESETS.find((p) => p.value === v);
    setCfg((prev) => ({
      ...prev,
      ai_vendor: v,
      ai_base_url: preset?.base ? preset.base : prev.ai_base_url,
    }));
  };

  const fetchModels = async () => {
    setFetchingModels(true);
    try {
      const res = await apiClient.post('/admin/ai/models', {
        base_url: cfg.ai_base_url,
        api_key: apiKeyInput.trim() || undefined,
      });
      const list: string[] = res.data?.models || [];
      setModels(list);
      toast.success(`拉取到 ${list.length} 个模型`);
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || '拉取模型失败');
    } finally {
      setFetchingModels(false);
    }
  };

  const uploadPersonaCard = async (file: File) => {
    setUploadingCard(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiClient.post('/admin/ai/persona-card', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const card = res.data?.card || {};
      setCardInfo(card);
      setCfg((prev) => ({
        ...prev,
        ai_persona_card: res.data?.raw || '',
        ai_persona_name: card.name || prev.ai_persona_name,
        ai_persona_desc: [card.description, card.personality].filter(Boolean).join('\n').slice(0, 800) || prev.ai_persona_desc,
      }));
      toast.success(`已载入角色卡「${card.name || '未命名'}」`);
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || '角色卡解析失败');
    } finally {
      setUploadingCard(false);
    }
  };

  const save = async () => {
    if (saving || !avatar.ready) return;
    setSaving(true);
    try {
      const payload: any = { ...cfg };
      delete payload.ai_api_key_masked;
      delete payload.ai_api_key_set;
      if (apiKeyInput.trim()) payload.ai_api_key = apiKeyInput.trim();
      if (avatar.clear) payload.ai_user_avatar = '';
      let res;
      if (avatar.file) {
        const body = new FormData();
        body.append('config_json', JSON.stringify(payload));
        body.append('file', avatar.file);
        res = await apiClient.put('/admin/ai/config/avatar', body, {
          headers: { 'Content-Type': false }, timeout: UPLOAD_TIMEOUT,
        });
      } else {
        res = await apiClient.put('/admin/ai/config', payload);
      }
      if (!res.data?.ok || !res.data?.config) throw new Error('No save confirmation');
      avatar.reset();
      setCfg((prev) => {
        const next = { ...prev, ...(res.data?.config || {}) };
        savedConfig.current = JSON.stringify(next);
        return next;
      });
      setApiKeyInput('');
      setSample('');
      toast.success('AI 配置已保存（已持久化到服务端）');
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || '保存失败');
    } finally {
      setSaving(false);
    }
  };

  const test = async () => {
    setTesting(true);
    setSample('');
    try {
      const res = await apiClient.post('/admin/ai/test');
      setSample(res.data?.sample || '');
      toast.success('调用成功');
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || '调用失败');
    } finally {
      setTesting(false);
    }
  };

  const inputCls = 'w-full min-h-10 px-3 rounded-xl bg-wb-bg-subtle border border-wb-border-subtle text-xs text-wb-text-primary focus:outline-none focus:border-wb-border-strong';
  const labelCls = 'block text-xs font-semibold text-wb-text-secondary mb-1';

  const dirty = !!savedConfig.current &&
    (savedConfig.current !== JSON.stringify(cfg) || apiKeyInput.trim().length > 0 || avatar.dirty);
  const pending = saving || uploadingCard;
  const toggleRows = (
      <div className="p-4 rounded-2xl bg-wb-bg-surface border border-wb-border-subtle space-y-2">
        {[
          { key: 'ai_enabled', label: '启用 AI 用户', desc: '关闭后 AI 不出现在评论区' },
          { key: 'ai_auto_comment', label: '自动生成评论', desc: '每 5 分钟随机挑一篇未评论过的帖子补一条（排除日报/早报/周报）' },
          { key: 'ai_disable_thinking', label: '关闭模型思考过程', desc: '省 token、避免正文为空；仅部分厂商支持（硅基流动/通义等）' },
          { key: 'ai_mood_enabled', label: '每日心情', desc: '每天自动换一种心情底色' },
          { key: 'ai_fun_enabled', label: '趣味口癖', desc: '口头禅按概率出现在句尾，不会每句都加' },
        ].filter(it => section === 'model' ? it.key === 'ai_disable_thinking' :
          section === 'profile' ? ['ai_mood_enabled','ai_fun_enabled'].includes(it.key) :
          ['ai_enabled','ai_auto_comment'].includes(it.key)).map((it) => {
          const on = (cfg as any)[it.key] === '1';
          return (
            <div key={it.key} className="flex items-center justify-between gap-3 py-1.5">
              <div>
                <p className="text-xs font-semibold text-wb-text-primary">{it.label}</p>
                <p className="text-xs text-wb-text-muted">{it.desc}</p>
              </div>
              <button type="button" role="switch" aria-label={it.label} aria-checked={on}
                onClick={() => setCfg({ ...cfg, [it.key]: on ? '0' : '1' })}
                className={`wb-pressable relative w-11 h-6 rounded-capsule border transition-colors shrink-0 ${on ? 'bg-wb-text-primary border-wb-text-primary' : 'bg-wb-bg-subtle border-wb-border-subtle'}`}>
                <span className={`absolute top-0.5 w-4.5 h-4.5 rounded-full transition-all ${on ? 'left-[22px] bg-wb-bg-page' : 'left-0.5 bg-wb-text-muted'}`}
                  style={{ width: 18, height: 18 }} />
              </button>
            </div>
          );
        })}
      </div>

  );

  return (
    <div className="space-y-4">
      <header className="space-y-2 rounded-2xl border border-wb-border-subtle bg-wb-bg-surface p-4">
        <h3 className="flex flex-wrap items-center gap-2 text-sm font-bold text-wb-text-primary">
          <Bot className="h-4 w-4" aria-hidden="true" /> AI 管理
          <span className="rounded-capsule bg-wb-danger/10 px-2 py-0.5 text-xs text-wb-danger">仅超级管理员</span>
        </h3>
        <p className="text-xs leading-relaxed text-wb-text-secondary">配置评论区 AI 助手的模型、形象与自动回复。</p>
        <nav aria-label="AI 设置分区" className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {ADMIN_SECTIONS.map(([key,label]) => (
            <button type="button" key={key} aria-pressed={section === key} onClick={() => setSection(key)}
              className={'wb-pressable min-h-10 rounded-xl border px-2 text-xs font-semibold ' +
                (section === key ? 'border-wb-brand/50 bg-wb-brand/10 text-wb-text-primary' :
                  'border-wb-border-subtle bg-wb-bg-page text-wb-text-secondary')}>
              {label}
            </button>
          ))}
        </nav>
      </header>

      {loading ? (
        <p role="status" className="rounded-xl border border-wb-border-subtle p-4 text-sm text-wb-text-secondary">正在读取 D 小妹设置…</p>
      ) : loadFailed ? (
        <section role="alert" className="space-y-3 rounded-xl border border-wb-border-subtle p-4 text-sm">
          <p>没读到 D 小妹设置，不会用默认值覆盖已有配置。</p>
          <button type="button" className="wb-pressable rounded-capsule border border-wb-border-subtle px-3 py-2" onClick={() => void load()}>重试读取</button>
        </section>
      ) : (
        <>
          <fieldset disabled={saving} className="min-w-0 space-y-4">
            <legend className="sr-only">{ADMIN_SECTIONS.find(([key]) => key === section)?.[1]}</legend>
            {section === 'profile' && (<>
      {/* D 小妹的评论区名片 */}
      <div className="p-4 rounded-2xl bg-wb-bg-surface border border-wb-border-subtle space-y-3">
        <h4 className="text-xs font-bold text-wb-text-primary flex items-center gap-1.5">
          <UserRound className="w-3.5 h-3.5" /> D 小妹的评论区名片
        </h4>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="ai-display-name" className={labelCls}>名称（评论区显示）</label>
            <input id="ai-display-name" value={cfg.ai_user_name} onChange={(e) => setCfg({ ...cfg, ai_user_name: e.target.value })}
              placeholder="AI 小助手" className={inputCls} />
          </div>
          <AIAvatarDraft draft={avatar} saved={cfg.ai_user_avatar || null} disabled={saving} label="D 小妹" />
        </div>
      </div>

      {/* 人格与情感 */}
      <div className="p-4 rounded-2xl bg-wb-bg-surface border border-wb-border-subtle space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h4 className="text-xs font-bold text-wb-text-primary">人格与情感</h4>
          <span className="text-xs text-wb-text-muted font-mono">8 种可明显区分的说话方式</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label htmlFor="ai-persona-name" className={labelCls}>人格名称</label>
            <input id="ai-persona-name" value={cfg.ai_persona_name} onChange={(e) => setCfg({ ...cfg, ai_persona_name: e.target.value })}
              placeholder="如 大肥鱼 / 夜班运维老哥" className={inputCls} />
          </div>
          <div>
            <label htmlFor="ai-catchphrase" className={labelCls}>口头禅（按概率出现在句尾）</label>
            <input id="ai-catchphrase" value={cfg.ai_catchphrase} onChange={(e) => setCfg({ ...cfg, ai_catchphrase: e.target.value.slice(0, 30) })}
              placeholder="如 ——来自摸鱼办" className={inputCls} />
          </div>
        </div>

        <div>
          <label htmlFor="ai-persona-desc" className={labelCls}>性格 / 人设描述</label>
          <textarea id="ai-persona-desc" value={cfg.ai_persona_desc} onChange={(e) => setCfg({ ...cfg, ai_persona_desc: e.target.value })}
            rows={3} placeholder="例：嘴很碎但心很软，爱用运维梗，讨厌空话，看到认真写复盘的人会格外温柔。"
            className="w-full p-2.5 rounded-xl bg-wb-bg-subtle border border-wb-border-subtle text-xs text-wb-text-primary focus:outline-none focus:border-wb-border-strong resize-y" />
        </div>

        <div className="p-3 rounded-xl bg-wb-bg-subtle/60 border border-wb-border-subtle space-y-1.5">
          <div className="flex items-center gap-2 flex-wrap">
            <label className="wb-pressable h-8 px-3 rounded-capsule bg-wb-bg-surface border border-wb-border-subtle text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:text-wb-text-primary">
              {uploadingCard ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
              上传性格卡（JSON）
              <input type="file" accept=".json,application/json" className="hidden"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadPersonaCard(f); e.currentTarget.value = ''; }} />
            </label>
            {cfg.ai_persona_card && (
              <button type="button" onClick={() => { setCfg({ ...cfg, ai_persona_card: '' }); setCardInfo(null); }}
                className="h-8 px-3 rounded-capsule bg-wb-bg-surface border border-wb-border-subtle text-xs text-wb-text-muted hover:text-wb-danger">
                移除角色卡
              </button>
            )}
          </div>
          {cardInfo && (
            <p className="text-xs text-wb-success">
              已载入 {cardInfo.spec} · {cardInfo.name}{cardInfo.tags?.length ? ` · 标签：${cardInfo.tags.slice(0, 4).join(' / ')}` : ''}
            </p>
          )}
          <p className="text-xs text-wb-text-muted leading-relaxed">
            兼容开源 <span className="font-mono">SillyTavern / TavernAI Character Card V1 & V2</span> 的 JSON 格式
            （name / description / personality / scenario / mes_example / system_prompt）。仅采用其数据格式，不引入任何外部代码。
          </p>
        </div>

        <div className="space-y-1.5">
          <label className={labelCls}>情感预设（并行选择）</label>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {emotions.map((em) => {
              const on = cfg.ai_style === em.key;
              return (
                <button key={em.key} type="button" onClick={() => setCfg({ ...cfg, ai_style: em.key })}
                  aria-pressed={on}
                  title={em.hint}
                  className={`wb-pressable p-2 rounded-xl border text-left transition-colors ${
                    on ? 'bg-wb-text-primary text-wb-bg-page border-transparent' : 'bg-wb-bg-subtle/50 border-wb-border-subtle hover:bg-wb-bg-subtle'
                  }`}>
                  <span className="text-sm leading-none">{em.icon}</span>
                  <span className="block mt-1 text-xs font-semibold">{em.label}</span>
                  <span className={`block text-xs leading-snug mt-0.5 ${on ? 'opacity-75' : 'text-wb-text-muted'}`}>{em.hint}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between">
            <label htmlFor="ai-emotion-intensity" className={labelCls}>情绪强度</label>
            <span className="text-xs font-mono text-wb-text-primary">{cfg.ai_emotion_intensity}</span>
          </div>
          <input id="ai-emotion-intensity" type="range" min={0} max={100} step={5} value={cfg.ai_emotion_intensity}
            onChange={(e) => setCfg({ ...cfg, ai_emotion_intensity: e.target.value })}
            className="wb-range w-full" />
          <p className="text-xs text-wb-text-muted">影响句长上限、感叹号与 emoji 用量：越低越克制，越高越外放。</p>
        </div>
      </div>

              {toggleRows}
            </>)}
            {section === 'model' && (<>
      {/* 厂商与模型 */}
      <div className="p-4 rounded-2xl bg-wb-bg-surface border border-wb-border-subtle space-y-3">
        <h4 className="text-xs font-bold text-wb-text-primary">模型接入</h4>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className={labelCls}>厂商</label>
            <CustomDropdown
              value={cfg.ai_vendor}
              onChange={(v) => handleVendorChange(String(v))}
              options={VENDOR_PRESETS.map((p) => ({ value: p.value, label: p.label }))}
              size="sm"
            />
          </div>
          <div>
            <label htmlFor="ai-model-endpoint" className={labelCls}>接口地址 Base URL</label>
            <input id="ai-model-endpoint" value={cfg.ai_base_url} onChange={(e) => setCfg({ ...cfg, ai_base_url: e.target.value })}
              placeholder="https://api.openai.com/v1" className={inputCls} />
          </div>
        </div>

        <div>
          <label htmlFor="ai-provider-key" className={labelCls}>模型服务密钥</label>
          <div className="flex gap-2">
            <input
              id="ai-provider-key" type="password" autoComplete="new-password"
              value={apiKeyInput}
              onChange={(e) => setApiKeyInput(e.target.value)}
              placeholder={cfg.ai_api_key_set ? `已保存：${cfg.ai_api_key_masked}（留空则不修改）` : 'sk-...'}
              className={inputCls}
            />
            <button type="button" onClick={() => void fetchModels()} disabled={fetchingModels}
              className="wb-pressable shrink-0 h-9 px-3 rounded-capsule bg-wb-bg-subtle border border-wb-border-subtle text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50">
              {fetchingModels ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              拉取模型
            </button>
          </div>
        </div>

        <div>
          <div>
            <label className={labelCls}>
              模型名称 {models.length > 0 && <span className="text-wb-text-muted">（已拉取 {models.length} 个）</span>}
            </label>
            <details className="mb-2 text-xs text-wb-text-secondary">
              <summary className="cursor-pointer">如何选择模型？</summary>
              <p className="mt-1">尽量填具体模型，不用会随机切模型的路由名。这样更容易定位限流、空正文和跑题。</p>
            </details>
            {models.length > 0 ? (
              <>
                <div className="relative mb-1.5">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3 h-3 text-wb-text-muted pointer-events-none" />
                  <input value={modelQuery} onChange={(e) => setModelQuery(e.target.value)}
                    placeholder="搜索模型…" className={inputCls + ' pl-7'} />
                </div>
                <CustomDropdown ariaLabel="已拉取的模型" value={cfg.ai_model}
                  placeholder={filteredModels.length ? '选择模型…' : '无匹配模型'}
                  options={filteredModels.map(model => ({ value: model, label: model }))}
                  onChange={model => setCfg(prev => ({ ...prev, ai_model: String(model) }))} />
              </>
            ) : null}
              <input aria-label="手动填写模型名称" value={cfg.ai_model} onChange={(e) => setCfg({ ...cfg, ai_model: e.target.value })}
                placeholder="如 gpt-4o-mini / deepseek-chat" className={inputCls + ' mt-2'} />
          </div>
        </div>
      </div>

              {toggleRows}
      {sample && (
        <div className="p-3 rounded-2xl bg-wb-success/10 border border-wb-success/30 text-xs text-wb-text-primary">
          <p className="font-semibold mb-1 flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> 模型试生成</p>
          <p className="leading-relaxed">{sample}</p>
        </div>
      )}

            </>)}
            {section === 'replies' && (<>
              {toggleRows}
      {/* 回复语设置 */}
      <div className="p-4 rounded-2xl bg-wb-bg-surface border border-wb-border-subtle space-y-3">
        <h4 className="text-xs font-bold text-wb-text-primary">回复语</h4>
        <div className="flex flex-wrap items-center gap-1.5">
          {([
            ['ai', '只用模型生成'],
            ['hybrid', '模型优先 · 失败用回复语兜底'],
            ['fixed', '只用固定回复语（不调模型）'],
          ] as const).map(([k, label]) => (
            <button key={k} type="button" aria-pressed={cfg.ai_reply_mode === k} onClick={() => setCfg({ ...cfg, ai_reply_mode: k })}
              className={`wb-pressable h-8 px-3 rounded-capsule border text-xs transition-colors ${
                cfg.ai_reply_mode === k ? 'bg-wb-text-primary text-wb-bg-page border-transparent font-semibold' : 'bg-wb-bg-surface border-wb-border-subtle text-wb-text-secondary'
              }`}>{label}</button>
          ))}
        </div>
        <textarea value={cfg.ai_reply_phrases} onChange={(e) => setCfg({ ...cfg, ai_reply_phrases: e.target.value })}
          rows={4} aria-label="固定回复语，每行一条" placeholder="一行一条，AI 会随机挑一条；例如：看完顺手给缓存续了杯咖啡。"
          className="w-full p-2.5 rounded-xl bg-wb-bg-subtle border border-wb-border-subtle text-xs text-wb-text-primary focus:outline-none focus:border-wb-border-strong resize-y" />
        <p className="text-xs text-wb-text-muted leading-relaxed">
          固定模式不调用模型，限流 / 无 Key 也能照常回复；混合模式在模型失败时自动兜底，保证「自动去回复」不中断。
        </p>
      </div>

              <section className="space-y-3 rounded-2xl border border-wb-border-subtle bg-wb-bg-surface p-4">
                <h4 className="text-sm font-bold">回复频率</h4>
                <div className="grid gap-2 sm:grid-cols-2">
          <div>
            <label className={labelCls + ' mt-3'}>每日补评基础额度</label>
            <input value={cfg.ai_daily_limit} onChange={(e) => setCfg({ ...cfg, ai_daily_limit: e.target.value.replace(/[^\d]/g, '') })}
              className={inputCls} />
            <label className={labelCls + ' mt-3'}>回复间缓冲（秒）</label>
            <input value={cfg.ai_reply_buffer_sec} onChange={(e) => setCfg({ ...cfg, ai_reply_buffer_sec: e.target.value.replace(/[^\d]/g, '') })}
              className={inputCls} />
            <p className="text-xs text-wb-text-muted">相邻两条 AI 回复的最小间隔，防止高频调用返回空结果。</p>
            <p className="text-xs text-wb-text-muted leading-relaxed">
新帖发布后会立即回复；此额度为「基础额度」，实际每日上限取 2 倍且不低于 100（防刷屏硬熔断）。
            </p>
          </div>
                </div>
                {digestPreview && <p className="text-xs text-wb-text-secondary">{digestPreview} · 这是 D 小妹的评论情况，不是公开日报。</p>}
              </section>
            </>)}
          </fieldset>
          <footer className="wb-action-row wb-action-row--capsule sticky bottom-2 z-10 rounded-xl border border-wb-border-subtle bg-wb-bg-surface p-2.5 shadow-sm">
            <p role="status" className="mr-auto text-xs text-wb-text-secondary">{dirty ? '有未保存的改动' : '当前配置已保存'}</p>
            {section === 'model' && (
              <button type="button" disabled={pending || testing || dirty} onClick={() => void test()}
                className="wb-pressable inline-flex min-h-10 items-center gap-1.5 rounded-capsule border border-wb-border-subtle px-3 text-xs font-semibold disabled:opacity-50">
                {testing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                测试已保存连接
              </button>
            )}
            <button type="button" disabled={pending || !dirty || !avatar.ready} onClick={() => void save()}
              className="wb-pressable inline-flex min-h-10 items-center gap-1.5 rounded-capsule bg-wb-text-primary px-3 text-xs font-semibold text-wb-bg-page disabled:opacity-50">
              {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />} 保存 D 小妹配置
            </button>
          </footer>
        </>
      )}
    </div>
  );
};
