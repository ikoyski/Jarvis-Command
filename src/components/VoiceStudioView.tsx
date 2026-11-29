import { Check, Play, Sliders, Volume2 } from 'lucide-react';
import { useState } from 'react';
import { VOICE_PERSONAS } from '../config/voices.ts';
import type { PrebuiltVoiceName, VoicePersona } from '../types/assistant.ts';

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
  }) => Promise<void>;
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

  const handleAudition = async (
    id: string,
    text: string,
    prebuiltVoice?: PrebuiltVoiceName,
    stylePrompt?: string
  ) => {
    setErrorMsg(null);
    setAuditioningId(id);
    try {
      await onAuditionVoice({ text, voiceId: id, prebuiltVoice, stylePrompt });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to synthesize voice preview.');
    } finally {
      setAuditioningId(null);
    }
  };

  return (
    <div className="max-w-[1200px] mx-auto space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h1 className="text-2xl font-semibold text-slate-100">Voice Persona Studio</h1>
          <p className="text-sm text-slate-400 mt-1">
            Select a preset character voice or craft a custom accent and cadence for spoken responses.
          </p>
        </div>
        {errorMsg && (
          <div className="text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">
            {errorMsg}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {VOICE_PERSONAS.map((persona: VoicePersona) => {
          const isActive = !useCustomVoice && selectedVoiceId === persona.id;
          const isAuditioning = auditioningId === persona.id;
          return (
            <div
              key={persona.id}
              className={`p-5 rounded-xl border transition-colors flex flex-col justify-between gap-4 ${
                isActive
                  ? 'bg-sky-500/[0.07] border-sky-500/60'
                  : 'bg-[#0F1521] border-slate-800/80 hover:border-slate-700'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h2 className="text-base font-semibold text-slate-100">{persona.name}</h2>
                  {isActive && (
                    <span className="text-xs font-medium text-sky-300 flex items-center gap-1 shrink-0">
                      <Check className="w-3.5 h-3.5" />
                      Active
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 text-xs text-slate-400 mt-1">
                  <span>{persona.originLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span>{persona.accentRegion}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono">{persona.prebuiltVoice}</span>
                </div>

                <p className="text-xs text-slate-300 mt-3 leading-relaxed">
                  {persona.description}
                </p>

                <p className="text-xs text-slate-400 italic mt-3 pt-3 border-t border-slate-800/80">
                  “{persona.samplePhrase}”
                </p>
              </div>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => onSelectPreset(persona.id)}
                  className={`flex-1 px-4 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-sky-500 text-slate-950'
                      : 'bg-slate-800 text-slate-100 hover:bg-slate-700'
                  }`}
                >
                  {isActive ? 'Selected' : 'Select Voice'}
                </button>
                <button
                  type="button"
                  disabled={isAuditioning}
                  onClick={() => handleAudition(persona.id, persona.samplePhrase)}
                  className="px-4 py-2 text-xs font-medium rounded-lg border border-slate-700 bg-slate-900 text-slate-200 hover:border-sky-500/60 disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  {isAuditioning ? (
                    <Volume2 className="w-3.5 h-3.5 text-sky-400" />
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

      <div className="p-6 rounded-xl border border-slate-800/80 bg-[#0F1521]">
        <div className="flex items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
          <div className="flex items-center gap-2.5">
            <Sliders className="w-4 h-4 text-sky-400" />
            <h2 className="text-base font-semibold text-slate-100">Custom Voice Designer</h2>
          </div>
          {useCustomVoice && (
            <span className="text-xs font-medium text-sky-300 flex items-center gap-1">
              <Check className="w-3.5 h-3.5" />
              Custom Persona Active
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5 mt-5">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-2">
              Base Acoustic Timbre
            </label>
            <select
              value={draftPrebuilt}
              onChange={(e) => setDraftPrebuilt(e.target.value as PrebuiltVoiceName)}
              className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-700 bg-slate-900 text-slate-100 focus:outline-none focus:border-sky-500"
            >
              {PREBUILT_VOICES.map((v) => (
                <option key={v.name} value={v.name}>
                  {v.name} — {v.timbre}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2">
            <label className="block text-xs font-medium text-slate-300 mb-2">
              Accent, Character & Delivery Style Prompt
            </label>
            <input
              type="text"
              value={draftStyle}
              onChange={(e) => setDraftStyle(e.target.value)}
              placeholder="e.g. Warm South African Johannesburg accent, calm engineering precision"
              className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-700 bg-slate-900 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-500"
            />
          </div>
        </div>

        <div className="mt-4">
          <label className="block text-xs font-medium text-slate-300 mb-2">
            Audition Phrase
          </label>
          <div className="flex flex-col sm:flex-row gap-3">
            <input
              type="text"
              value={draftSample}
              onChange={(e) => setDraftSample(e.target.value)}
              className="flex-1 px-3 py-2.5 text-sm rounded-lg border border-slate-700 bg-slate-900 text-slate-100 focus:outline-none focus:border-sky-500"
            />
            <button
              type="button"
              disabled={auditioningId === 'custom-draft'}
              onClick={() =>
                handleAudition('custom-draft', draftSample, draftPrebuilt, draftStyle)
              }
              className="px-4 py-2.5 text-xs font-medium rounded-lg border border-slate-700 bg-slate-900 text-slate-200 hover:border-sky-500/60 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {auditioningId === 'custom-draft' ? 'Synthesizing...' : 'Test Custom Voice'}
            </button>
            <button
              type="button"
              onClick={() => onApplyCustomVoice(draftPrebuilt, draftStyle)}
              className="px-4 py-2.5 text-xs font-medium rounded-lg bg-sky-500 text-slate-950 hover:bg-sky-400 transition-colors whitespace-nowrap shrink-0"
            >
              Activate Custom Voice
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
