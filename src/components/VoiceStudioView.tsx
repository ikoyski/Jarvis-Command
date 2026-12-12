import { ArrowDown, ArrowUp, Check, Play, RefreshCw, Sliders, Volume2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { VOICE_PERSONAS } from '../config/voices.ts';
import type { WakePhraseSettings } from '../config/wakePhrase.ts';
import type { PrebuiltVoiceName, VoicePersona } from '../types/assistant.ts';
import type { TtsProviderCatalog, TtsProviderId, TtsRouterSettings } from '../types/providers.ts';

interface VoiceStudioViewProps {
  selectedVoiceId: string;
  customStylePrompt: string;
  customPrebuiltVoice: PrebuiltVoiceName;
  useCustomVoice: boolean;
  onSelectPreset: (voiceId: string) => void;
  onApplyCustomVoice: (prebuiltVoice: PrebuiltVoiceName, stylePrompt: string) => void;
  onAuditionVoice: (opts: {
    text: string;
    voiceId: string;
    prebuiltVoice?: PrebuiltVoiceName;
    stylePrompt?: string;
    ttsProvider?: TtsProviderId;
  }) => Promise<void>;
  wakePhraseSettings: WakePhraseSettings;
  onChangeWakePhraseSettings: (settings: WakePhraseSettings) => void;
  ttsSettings: TtsRouterSettings;
  onChangeTtsSettings: (settings: TtsRouterSettings) => void;
}

const PREBUILT_VOICES: Array<{ name: PrebuiltVoiceName; timbre: string }> = [
  { name: 'Charon', timbre: 'Deep, calm baritone' },
  { name: 'Fenrir', timbre: 'Resonant, gravelly bass-baritone' },
  { name: 'Kore', timbre: 'Crisp, articulate alto' },
  { name: 'Puck', timbre: 'Warm, expressive mid-register' },
  { name: 'Zephyr', timbre: 'Clear, balanced studio voice' },
];

export function VoiceStudioView({
  selectedVoiceId,
  customStylePrompt,
  customPrebuiltVoice,
  useCustomVoice,
  onSelectPreset,
  onApplyCustomVoice,
  onAuditionVoice,
  wakePhraseSettings,
  onChangeWakePhraseSettings,
  ttsSettings,
  onChangeTtsSettings,
}: VoiceStudioViewProps) {
  const [auditioningId, setAuditioningId] = useState<string | null>(null);
  const [draftPrebuilt, setDraftPrebuilt] = useState<PrebuiltVoiceName>(customPrebuiltVoice);
  const [draftStyle, setDraftStyle] = useState<string>(
    customStylePrompt ||
      'Warm Scottish aerospace engineer, composed pacing, clear technical diction'
  );
  const [draftSample, setDraftSample] = useState<string>(
    'Telemetry verified. All external MCP bridges and smart home relays are responsive.'
  );
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [providerCatalog, setProviderCatalog] = useState<TtsProviderCatalog | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const refreshProviderCatalog = async () => {
    setCatalogLoading(true); setCatalogError(null);
    try {
      const response = await fetch('/api/tts/providers');
      if (!response.ok) throw new Error('Unable to load TTS provider configuration.');
      const data = await response.json() as TtsProviderCatalog;
      setProviderCatalog(data);
      if (!ttsSettings.elevenLabsVoiceId && data.elevenLabsDefaultVoiceId) onChangeTtsSettings({ ...ttsSettings, elevenLabsVoiceId: data.elevenLabsDefaultVoiceId });
      if (data.elevenLabsError) setCatalogError(data.elevenLabsError);
    } catch (error) { setCatalogError(error instanceof Error ? error.message : 'Unable to load TTS providers.'); }
    finally { setCatalogLoading(false); }
  };
  useEffect(() => { void refreshProviderCatalog(); }, []);

  const handleAudition = async (
    id: string,
    text: string,
    prebuiltVoice?: PrebuiltVoiceName,
    stylePrompt?: string,
    ttsProvider?: TtsProviderId
  ) => {
    setErrorMsg(null);
    setAuditioningId(id);
    try {
      await onAuditionVoice({ text, voiceId: id, prebuiltVoice, stylePrompt, ttsProvider });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to synthesize voice preview.');
    } finally {
      setAuditioningId(null);
    }
  };

  return (
    <div className="w-full min-w-0 space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b ui-border">
        <div>
          <h1 className="text-2xl font-semibold ui-text-primary">Voice Persona Studio</h1>
          <p className="text-sm ui-text-muted mt-1">
            Select a preset character voice or craft a custom accent and cadence for spoken responses.
          </p>
        </div>
        {errorMsg && (
          <div className="text-xs text-red-400 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">
            {errorMsg}
          </div>
        )}
      </div>

      <section className="p-6 rounded-xl border ui-surface space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="text-base font-semibold ui-text-primary">Text-to-Speech Provider Router</h2><p className="text-xs ui-text-muted mt-1">Configure speech providers independently from AI Agent providers.</p></div>
          <button type="button" onClick={() => void refreshProviderCatalog()} disabled={catalogLoading} className="px-3 py-2 text-xs rounded-lg border ui-control flex items-center gap-2 disabled:opacity-50"><RefreshCw className={'w-3.5 h-3.5 ' + (catalogLoading ? 'animate-spin' : '')} />Refresh providers</button></div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4"><div><label className="block text-xs font-medium ui-text-secondary mb-2">Routing mode</label><select value={ttsSettings.mode} onChange={event => onChangeTtsSettings({ ...ttsSettings, mode: event.target.value as TtsRouterSettings['mode'] })} className="w-full px-3 py-2.5 text-sm rounded-lg border ui-control"><option value="auto">Auto — use priority and fallback</option><option value="elevenlabs">Manual — ElevenLabs only</option><option value="gemini">Manual — Gemini TTS only</option></select></div>
          <div className="text-xs ui-text-muted rounded-lg border ui-border p-3">Auto skips providers without credentials and falls back after synthesis errors. Manual mode uses only its selected provider. Browser speech is the client-side final fallback.</div></div>
        <div className="space-y-2"><h3 className="text-xs font-semibold uppercase tracking-wider ui-text-secondary">Provider priority</h3>{ttsSettings.priority.map((provider, index) => { const label = provider === 'elevenlabs' ? 'ElevenLabs' : 'Gemini TTS'; const info = providerCatalog?.providers.find(item => item.id === provider); const move = (direction: -1 | 1) => { const next = [...ttsSettings.priority]; const target = index + direction; if (target < 0 || target >= next.length) return; [next[index], next[target]] = [next[target], next[index]]; onChangeTtsSettings({ ...ttsSettings, priority: next }); };
          return <div key={provider} className="flex items-center gap-3 rounded-lg border ui-border px-3 py-2.5"><span className="w-5 text-xs font-mono ui-text-muted">{index + 1}.</span><span className="flex-1 text-sm ui-text-primary">{label}</span><span className={info?.state === 'error' ? 'text-[10px] ui-status-warn' : info?.configured ? 'text-[10px] ui-status-ok' : 'text-[10px] ui-text-muted'}>{info?.state === 'error' ? 'Connection error' : info?.configured ? 'Configured' : 'Not configured'}</span><button type="button" aria-label={'Move ' + label + ' up'} disabled={index === 0} onClick={() => move(-1)} className="p-1 ui-control rounded disabled:opacity-30"><ArrowUp className="w-3.5 h-3.5" /></button><button type="button" aria-label={'Move ' + label + ' down'} disabled={index === ttsSettings.priority.length - 1} onClick={() => move(1)} className="p-1 ui-control rounded disabled:opacity-30"><ArrowDown className="w-3.5 h-3.5" /></button></div>;
        })}</div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4"><div className="rounded-lg border ui-border p-4 space-y-3"><div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold ui-text-primary">ElevenLabs</h3><span className={providerCatalog?.providers.find(item => item.id === 'elevenlabs')?.state === 'error' ? 'text-[10px] ui-status-warn' : providerCatalog?.providers.find(item => item.id === 'elevenlabs')?.configured ? 'text-[10px] ui-status-ok' : 'text-[10px] ui-text-muted'}>{providerCatalog?.providers.find(item => item.id === 'elevenlabs')?.state === 'error' ? 'Connection error' : providerCatalog?.providers.find(item => item.id === 'elevenlabs')?.configured ? 'Configured' : 'Not configured'}</span></div>
            <div><label className="block text-[11px] ui-text-secondary mb-1.5">Voice</label>{providerCatalog?.elevenLabsVoices.length ? <select value={ttsSettings.elevenLabsVoiceId || providerCatalog.elevenLabsDefaultVoiceId} onChange={event => onChangeTtsSettings({ ...ttsSettings, elevenLabsVoiceId: event.target.value })} className="w-full px-3 py-2 text-xs rounded-lg border ui-control"><option value="">Choose an ElevenLabs voice</option>{providerCatalog.elevenLabsVoices.map(voice => <option key={voice.voiceId} value={voice.voiceId}>{voice.name}{voice.category ? ' — ' + voice.category : ''}</option>)}</select> : <input value={ttsSettings.elevenLabsVoiceId} onChange={event => onChangeTtsSettings({ ...ttsSettings, elevenLabsVoiceId: event.target.value })} placeholder="Enter ElevenLabs voice ID" className="w-full px-3 py-2 text-xs rounded-lg border ui-control" />}</div>
            <p className="text-[10px] ui-text-muted">Model: {providerCatalog?.elevenLabsModelId || 'eleven_multilingual_v2'} · Key stays on server as ELEVENLABS_API_KEY.</p><button type="button" disabled={auditioningId === 'provider-elevenlabs' || !providerCatalog?.providers.some(item => item.id === 'elevenlabs' && item.configured)} onClick={() => void handleAudition('provider-elevenlabs', draftSample, draftPrebuilt, draftStyle, 'elevenlabs')} className="px-3 py-2 text-xs rounded-lg border ui-control disabled:opacity-40">{auditioningId === 'provider-elevenlabs' ? 'Testing…' : 'Test ElevenLabs'}</button></div>
          <div className="rounded-lg border ui-border p-4 space-y-3"><div className="flex items-center justify-between gap-2"><h3 className="text-sm font-semibold ui-text-primary">Gemini TTS</h3><span className={providerCatalog?.providers.find(item => item.id === 'gemini')?.configured ? 'text-[10px] ui-status-ok' : 'text-[10px] ui-text-muted'}>{providerCatalog?.providers.find(item => item.id === 'gemini')?.configured ? 'Configured' : 'Not configured'}</span></div><p className="text-xs ui-text-muted">Uses GEMINI_TTS_API_KEY independently from GEMINI_API_KEY. Existing Gemini persona and style controls apply.</p><p className="text-[10px] ui-text-muted">Gemini voice selection is in persona cards and Custom Voice Designer below.</p><button type="button" disabled={auditioningId === 'provider-gemini' || !providerCatalog?.providers.some(item => item.id === 'gemini' && item.configured)} onClick={() => void handleAudition('provider-gemini', draftSample, draftPrebuilt, draftStyle, 'gemini')} className="px-3 py-2 text-xs rounded-lg border ui-control disabled:opacity-40">{auditioningId === 'provider-gemini' ? 'Testing…' : 'Test Gemini TTS'}</button></div></div>
        {catalogError && <p className="text-xs ui-status-warn">{catalogError}</p>}<p className="text-[11px] ui-text-muted">Provider preferences are saved in this browser; credentials and API requests stay server-side. Additional providers can be registered through the TTS adapter contract.</p>
      </section>

      <section className="p-6 rounded-xl border ui-surface space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold ui-text-primary">Voice Activation & Wake Phrase</h2>
            <p className="text-xs ui-text-muted mt-1">
              Choose the name users say before the assistant processes a new voice conversation.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-medium ui-text-secondary">
            <input
              type="checkbox"
              checked={wakePhraseSettings.enabled}
              onChange={(event) => onChangeWakePhraseSettings({
                ...wakePhraseSettings,
                enabled: event.target.checked,
              })}
              className="accent-current"
            />
            Require wake phrase
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label htmlFor="assistant-wake-name" className="block text-xs font-medium ui-text-secondary mb-2">
              Assistant name
            </label>
            <input
              id="assistant-wake-name"
              type="text"
              value={wakePhraseSettings.assistantName}
              maxLength={40}
              onChange={(event) => onChangeWakePhraseSettings({
                ...wakePhraseSettings,
                assistantName: event.target.value,
              })}
              placeholder="e.g. Jarvis, Bob, Computer, Optimus"
              className="w-full px-3 py-2.5 text-sm rounded-lg border ui-control"
            />
          </div>
          <div>
            <label htmlFor="assistant-wake-aliases" className="block text-xs font-medium ui-text-secondary mb-2">
              Additional accepted names (optional)
            </label>
            <input
              id="assistant-wake-aliases"
              type="text"
              value={wakePhraseSettings.aliases.join(', ')}
              maxLength={220}
              onChange={(event) => onChangeWakePhraseSettings({
                ...wakePhraseSettings,
                aliases: event.target.value.split(',').map((name) => name.trim()).filter(Boolean).slice(0, 5),
              })}
              placeholder="e.g. Friday, Alfred"
              className="w-full px-3 py-2.5 text-sm rounded-lg border ui-control"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-x-6 gap-y-3">
          <label className="inline-flex items-center gap-2 text-xs ui-text-secondary">
            <input
              type="checkbox"
              checked={wakePhraseSettings.allowHeyPrefix}
              onChange={(event) => onChangeWakePhraseSettings({
                ...wakePhraseSettings,
                allowHeyPrefix: event.target.checked,
              })}
              className="accent-current"
            />
            Accept “Hey {wakePhraseSettings.assistantName}”
          </label>
          <label className="inline-flex items-center gap-2 text-xs ui-text-secondary">
            <input
              type="checkbox"
              checked={wakePhraseSettings.allowOkayPrefix}
              onChange={(event) => onChangeWakePhraseSettings({
                ...wakePhraseSettings,
                allowOkayPrefix: event.target.checked,
              })}
              className="accent-current"
            />
            Accept “Okay {wakePhraseSettings.assistantName}”
          </label>
        </div>

        <p className="text-[11px] ui-text-muted leading-relaxed">
          Open Convo uses local sherpa-onnx wake-word detection for the first utterance, so background speech is not sent for
          transcription. The initial browser download is approximately 25 MB (WASM runtime and wake-word model) and is cached by
          the browser. The first local model currently supports “Jarvis”, “Hey Jarvis”, and “Okay Jarvis”; custom names and aliases
          remain supported by Push-to-Talk but are not yet available for local Open Convo detection. After activation, follow-up
          turns can omit the wake phrase for 8 seconds after each response. If no follow-up starts in that window, Jarvis returns to local wake-word standby. Microphone processing only runs while Open Convo is enabled.
        </p>
      </section>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {VOICE_PERSONAS.map((persona: VoicePersona) => {
          const isActive = !useCustomVoice && selectedVoiceId === persona.id;
          const isAuditioning = auditioningId === persona.id;
          return (
            <div
              key={persona.id}
              className={`p-5 rounded-xl border transition-colors flex flex-col justify-between gap-4 ${
                isActive ? 'ui-accent-soft' : 'ui-surface hover:ui-accent-border'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-base font-semibold ui-text-primary">{persona.name}</h2>
                  {isActive && (
                    <span className="text-xs font-medium ui-accent-text flex items-center gap-1 shrink-0">
                      <Check className="w-3.5 h-3.5" />
                      Active
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 text-xs ui-text-muted mt-1">
                  <span>{persona.originLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span>{persona.accentRegion}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{persona.prebuiltVoice}</span>
                </div>

                <p className="text-xs ui-text-secondary mt-3 leading-relaxed">
                  {persona.description}
                </p>

                <p className="text-xs ui-text-muted italic mt-3 pt-3 border-t ui-border">
                  “{persona.samplePhrase}”
                </p>
              </div>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => onSelectPreset(persona.id)}
                  className={`flex-1 px-4 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                    isActive ? 'ui-accent-btn' : 'ui-control border'
                  }`}
                >
                  {isActive ? 'Selected' : 'Select Voice'}
                </button>
                <button
                  type="button"
                  disabled={isAuditioning}
                  onClick={() => handleAudition(persona.id, persona.samplePhrase)}
                  className="px-4 py-2 text-xs font-medium rounded-lg border ui-control disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {isAuditioning ? (
                    <Volume2 className="w-3.5 h-3.5 ui-accent-text" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  <span>{isAuditioning ? 'Playing' : 'Preview'}</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      <div className="p-6 rounded-xl border ui-surface">
        <div className="flex items-center justify-between gap-4 pb-4 border-b ui-border">
          <div className="flex items-center gap-2.5">
            <Sliders className="w-4 h-4 ui-accent-text" />
            <h2 className="text-base font-semibold ui-text-primary">Custom Voice Designer</h2>
          </div>
          {useCustomVoice && (
            <span className="text-xs font-medium ui-accent-text flex items-center gap-1">
              <Check className="w-3.5 h-3.5" />
              Custom Persona Active
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5 mt-5">
          <div>
            <label className="block text-xs font-medium ui-text-secondary mb-2">
              Base Acoustic Timbre
            </label>
            <select
              value={draftPrebuilt}
              onChange={(e) => setDraftPrebuilt(e.target.value as PrebuiltVoiceName)}
              className="w-full px-3 py-2.5 text-sm rounded-lg border ui-control focus:outline-none"
            >
              {PREBUILT_VOICES.map((v) => (
                <option key={v.name} value={v.name}>
                  {v.name} — {v.timbre}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-medium ui-text-secondary mb-2">
              Accent, Character & Delivery Style Prompt
            </label>
            <input
              type="text"
              value={draftStyle}
              onChange={(e) => setDraftStyle(e.target.value)}
              placeholder="e.g. Warm South African Johannesburg accent, calm engineering precision"
              className="w-full px-3 py-2.5 text-sm rounded-lg border ui-control focus:outline-none"
            />
          </div>
        </div>

        <div className="mt-4">
          <label className="block text-xs font-medium ui-text-secondary mb-2">
            Audition Phrase
          </label>
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={draftSample}
              onChange={(e) => setDraftSample(e.target.value)}
              className="flex-1 px-3 py-2.5 text-sm rounded-lg border ui-control focus:outline-none"
            />
            <button
              type="button"
              disabled={auditioningId === 'custom-draft'}
              onClick={() =>
                handleAudition('custom-draft', draftSample, draftPrebuilt, draftStyle, 'gemini')
              }
              className="px-4 py-2.5 text-xs font-medium rounded-lg border ui-control disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {auditioningId === 'custom-draft' ? 'Synthesizing...' : 'Test Custom Voice'}
            </button>
            <span className="self-center text-[10px] ui-text-muted">
              Gemini TTS only · avoids ElevenLabs credit usage
            </span>
            <button
              type="button"
              onClick={() => onApplyCustomVoice(draftPrebuilt, draftStyle)}
              className="px-4 py-2.5 text-xs font-medium rounded-lg ui-accent-btn transition-colors whitespace-nowrap shrink-0"
            >
              Activate Custom Voice
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
