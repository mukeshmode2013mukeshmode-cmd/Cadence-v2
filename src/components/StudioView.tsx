import { useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Volume2,
  AlertCircle,
  Loader2,
  ChevronDown,
  Download,
  Plus,
  Trash2,
  Users,
  Sparkles,
  Search,
} from 'lucide-react';
import type {
  DeliverySettings,
  DialogueLine,
  DialogueSpeaker,
  ScriptPreset,
  StudioMode,
  TakeRecord,
  VoiceId,
  VoiceProfile,
} from '../types';
import { SCRIPT_PRESETS } from '../data/presets';
import {
  VOICE_CATALOG,
  VOICE_CATEGORIES,
  VOICE_ORB_GRADIENTS,
  type VoiceCategory,
} from '../data/voices';
import { countWords, formatTimecode } from '../utils/audioAnalysis';
import {
  buildSentenceDeliveryPlans,
  getEmotionLabel,
  parseDialogueScript,
} from '../utils/autoAdapt';
import { analyzeScriptCadence } from '../utils/scriptCadence';
import { WaveformCanvas } from './WaveformCanvas';

interface StudioViewProps {
  profile: VoiceProfile;
  studioMode: StudioMode;
  script: string;
  takeTitle: string;
  settings: DeliverySettings;
  dialogueSpeakers: DialogueSpeaker[];
  dialogueLines: DialogueLine[];
  allTakes: TakeRecord[];
  activePlayingId: string | null;
  referencePlaying: boolean;
  referenceTime: number;
  isGenerating: boolean;
  auditioningVoice: VoiceId | null;
  errorMessage: string | null;
  onDismissError: () => void;
  onChangeStudioMode: (mode: StudioMode) => void;
  onChangeScript: (val: string) => void;
  onChangeTitle: (val: string) => void;
  onChangeDialogueSpeakers: (speakers: DialogueSpeaker[]) => void;
  onChangeDialogueLines: (lines: DialogueLine[]) => void;
  onSelectPreset: (preset: ScriptPreset) => void;
  onUpdateSettings: (patch: Partial<DeliverySettings>, syncDirective?: boolean) => void;
  onResetToReference: () => void;
  onGenerate: () => void;
  onGenerateDialogue: () => void;
  onAuditionVoice: (voice: VoiceId) => void;
  onToggleReferencePlay: () => void;
  onSeekReference: (sec: number) => void;
  onPlayLibraryTake: (take: TakeRecord) => void;
  onLoadTake: (take: TakeRecord) => void;
  onDownloadTake: (take: TakeRecord, format?: 'wav' | 'mp3') => void;
  onOpenVoiceMatch: () => void;
  onOpenScriptCoach: () => void;
}

const CORE_VOICES = VOICE_CATALOG.filter((v) => v.tier === 'core');
const GEMINI_EXTRA_VOICES = VOICE_CATALOG.filter((v) => v.tier === 'gemini');
const PERSONA_VOICES = VOICE_CATALOG.filter((v) => v.tier === 'persona');

const PODCAST_SAMPLE = `Host: Welcome back to the show! Have you ever wondered why suspension bridges sway in heavy wind?
Guest: Honestly, it sounds terrifying at first, right? But that movement is actually what keeps them standing!
Host: So instead of fighting the wind rigidly, the bridge bends and sheds energy safely?
Guest: Exactly. Imagine trying to hold a giant sail completely still — it would snap. Finally, engineers add a truss underneath to keep the roadway calm.`;

const DEFAULT_EXTRA_VOICES: VoiceId[] = ['Charon', 'Kore', 'Fenrir', 'Zephyr', 'Atlas', 'Nova'];

function sliderTrackStyle(value: number, min: number, max: number) {
  const pct = ((value - min) / (max - min)) * 100;
  return {
    background: `linear-gradient(to right, #0A0A0A 0%, #0A0A0A ${pct}%, #E4E4E7 ${pct}%, #E4E4E7 100%)`,
  };
}

export function StudioView({
  profile,
  studioMode,
  script,
  takeTitle,
  settings,
  dialogueSpeakers,
  dialogueLines,
  allTakes,
  activePlayingId,
  referencePlaying,
  referenceTime,
  isGenerating,
  auditioningVoice,
  errorMessage,
  onDismissError,
  onChangeStudioMode,
  onChangeScript,
  onChangeTitle,
  onChangeDialogueSpeakers,
  onChangeDialogueLines,
  onSelectPreset,
  onUpdateSettings,
  onResetToReference,
  onGenerate,
  onGenerateDialogue,
  onAuditionVoice,
  onToggleReferencePlay,
  onSeekReference,
  onPlayLibraryTake,
  onLoadTake,
  onDownloadTake,
  onOpenVoiceMatch,
  onOpenScriptCoach,
}: StudioViewProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const [rightTab, setRightTab] = useState<'settings' | 'history'>('settings');
  const [voiceMenuOpen, setVoiceMenuOpen] = useState(false);
  const [voiceSearch, setVoiceSearch] = useState('');
  const [voiceCategory, setVoiceCategory] = useState<'All' | VoiceCategory>('All');
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteDraft, setPasteDraft] = useState('');

  const filteredVoices = useMemo(() => {
    const q = voiceSearch.trim().toLowerCase();
    return VOICE_CATALOG.filter((v) => {
      if (voiceCategory !== 'All' && v.category !== voiceCategory) return false;
      if (!q) return true;
      return (
        v.name.toLowerCase().includes(q) ||
        v.register.toLowerCase().includes(q) ||
        v.character.toLowerCase().includes(q) ||
        v.category.toLowerCase().includes(q)
      );
    });
  }, [voiceSearch, voiceCategory]);

  const cadence = analyzeScriptCadence(script, settings.targetWpm);
  const words = countWords(script);
  const sentencePlans = useMemo(
    () =>
      buildSentenceDeliveryPlans(script, {
        basePauseSec: settings.pauseScale,
        energy: settings.energy,
        pitchExpressiveness: settings.pitchExpressiveness,
      }),
    [script, settings.pauseScale, settings.energy, settings.pitchExpressiveness]
  );

  const dialogueWordCount = useMemo(
    () => dialogueLines.reduce((sum, line) => sum + countWords(line.text), 0),
    [dialogueLines]
  );
  const dialogueEstSec = useMemo(() => {
    const speakSec = (dialogueWordCount / Math.max(100, settings.targetWpm)) * 60;
    const gapSec = Math.max(0, dialogueLines.length - 1) * Math.max(0.28, settings.pauseScale + 0.08);
    return speakSec + gapSec;
  }, [dialogueWordCount, dialogueLines.length, settings.targetWpm, settings.pauseScale]);

  const selectedVoiceMeta =
    VOICE_CATALOG.find((v) => v.id === settings.voice) ?? VOICE_CATALOG[0];

  const insertCue = (cue: string) => {
    const el = textareaRef.current;
    if (!el) {
      onChangeScript(`${script.trimEnd()} ${cue} `);
      return;
    }
    const start = el.selectionStart ?? script.length;
    const end = el.selectionEnd ?? script.length;
    const before = script.slice(0, start);
    const after = script.slice(end);
    const needsLeadingSpace = before.length > 0 && !/\s$/.test(before);
    const needsTrailingSpace = after.length > 0 && !/^\s/.test(after);
    const inserted = `${needsLeadingSpace ? ' ' : ''}${cue}${needsTrailingSpace ? ' ' : ''}`;
    const next = `${before}${inserted}${after}`;
    onChangeScript(next);
    requestAnimationFrame(() => {
      el.focus();
      const cursor = before.length + inserted.length;
      el.setSelectionRange(cursor, cursor);
    });
  };

  const handleAddSpeaker = () => {
    if (dialogueSpeakers.length >= 4) return;
    const idx = dialogueSpeakers.length;
    const used = new Set(dialogueSpeakers.map((s) => s.voice));
    const nextVoice =
      DEFAULT_EXTRA_VOICES.find((v) => !used.has(v)) ??
      VOICE_CATALOG[idx % VOICE_CATALOG.length].id;
    onChangeDialogueSpeakers([
      ...dialogueSpeakers,
      {
        id: `spk-${Date.now()}`,
        name: `Speaker ${idx + 1}`,
        voice: nextVoice,
      },
    ]);
  };

  const handleUpdateSpeaker = (id: string, patch: Partial<DialogueSpeaker>) => {
    onChangeDialogueSpeakers(
      dialogueSpeakers.map((s) => (s.id === id ? { ...s, ...patch } : s))
    );
  };

  const handleRemoveSpeaker = (id: string) => {
    if (dialogueSpeakers.length <= 2) return;
    const remaining = dialogueSpeakers.filter((s) => s.id !== id);
    const fallbackId = remaining[0].id;
    onChangeDialogueSpeakers(remaining);
    onChangeDialogueLines(
      dialogueLines.map((l) => (l.speakerId === id ? { ...l, speakerId: fallbackId } : l))
    );
  };

  const handleAddDialogueLine = () => {
    const lastLine = dialogueLines[dialogueLines.length - 1];
    const lastIdx = dialogueSpeakers.findIndex((s) => s.id === lastLine?.speakerId);
    const nextSpeaker = dialogueSpeakers[(lastIdx + 1) % dialogueSpeakers.length] ?? dialogueSpeakers[0];
    onChangeDialogueLines([
      ...dialogueLines,
      {
        id: `line-${Date.now()}`,
        speakerId: nextSpeaker.id,
        text: '',
      },
    ]);
  };

  const handleUpdateLine = (id: string, patch: Partial<DialogueLine>) => {
    onChangeDialogueLines(dialogueLines.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  };

  const handleDeleteLine = (id: string) => {
    if (dialogueLines.length <= 1) {
      onChangeDialogueLines([{ ...dialogueLines[0], text: '' }]);
      return;
    }
    onChangeDialogueLines(dialogueLines.filter((l) => l.id !== id));
  };

  const handleLoadPodcastSample = () => {
    const parsed = parseDialogueScript(PODCAST_SAMPLE);
    onChangeDialogueSpeakers(parsed.speakers);
    onChangeDialogueLines(parsed.lines);
    onChangeTitle('Suspension Bridges — Podcast Clip');
    setShowPasteBox(false);
  };

  const handleParsePastedScript = () => {
    if (!pasteDraft.trim()) return;
    const parsed = parseDialogueScript(pasteDraft, []);
    if (parsed.lines.length > 0) {
      onChangeDialogueSpeakers(
        parsed.speakers.length >= 2
          ? parsed.speakers
          : [
              parsed.speakers[0] ?? { id: 'spk-1', name: 'Host', voice: 'Charon' },
              { id: 'spk-2', name: 'Guest', voice: 'Kore' },
            ]
      );
      onChangeDialogueLines(parsed.lines);
    }
    setPasteDraft('');
    setShowPasteBox(false);
  };

  const nonEmptyDialogueLines = dialogueLines.filter((l) => l.text.trim().length > 0).length;

  return (
    <div className="flex flex-1 min-h-0 flex-col xl:flex-row lg:overflow-hidden">
      {/* Main editorial composer stage */}
      <div className="flex flex-1 min-w-0 min-h-0 flex-col bg-white lg:overflow-hidden">
        <div className="flex flex-1 min-h-0 flex-col px-4 sm:px-8 pt-5 pb-4 gap-4 max-w-[920px] w-full mx-auto">
          {/* Compact Reference anchor bar */}
          <div className="shrink-0 rounded-xl border border-[#E4E4E7] bg-[#FAFAFA] px-4 py-2.5">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <div className="flex items-center gap-2.5 min-w-0 text-xs">
                <span className="font-semibold text-[#0A0A0A] truncate">{profile.name}</span>
                <span className="hidden sm:inline font-mono tabular-nums text-[#71717A] shrink-0">
                  {profile.acoustics.wpmTotal} WPM
                </span>
                <span className="hidden sm:inline font-mono tabular-nums text-[#71717A] shrink-0">
                  {profile.acoustics.f0Median} Hz F0
                </span>
                <span className="hidden md:inline font-mono tabular-nums text-[#71717A] shrink-0">
                  {profile.acoustics.avgPauseSec.toFixed(2)}s pause
                </span>
              </div>
              <button
                type="button"
                onClick={onOpenVoiceMatch}
                className="text-xs font-medium text-[#52525B] hover:text-[#0A0A0A] underline-offset-2 hover:underline cursor-pointer whitespace-nowrap shrink-0"
              >
                Swap reference
              </button>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onToggleReferencePlay}
                aria-label={referencePlaying ? 'Pause reference clip' : 'Play reference clip'}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#0A0A0A] text-white hover:bg-[#27272A] transition-colors cursor-pointer"
              >
                {referencePlaying ? (
                  <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Play className="h-3.5 w-3.5 ml-0.5" aria-hidden="true" />
                )}
              </button>
              <div className="flex-1 min-w-0">
                <WaveformCanvas
                  peaks={profile.waveformPeaks}
                  durationSec={profile.acoustics.durationSec}
                  currentTime={referenceTime}
                  onSeek={onSeekReference}
                  height={36}
                  accentColor="#0A0A0A"
                  unplayedColor="#D4D4D8"
                  ariaLabel={`Reference voice waveform for ${profile.name}`}
                  testId="reference-waveform"
                />
              </div>
              <span className="hidden sm:inline font-mono text-[11px] tabular-nums text-[#71717A] shrink-0">
                {formatTimecode(referenceTime)} / {formatTimecode(profile.acoustics.durationSec)}
              </span>
            </div>
          </div>

          {/* Mode toggle + action controls + full-width title */}
          <div className="flex flex-col gap-2 shrink-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                role="tablist"
                aria-label="Studio mode"
                className="inline-flex shrink-0 items-center rounded-lg border border-[#E4E4E7] bg-[#F8F8F9] p-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={studioMode === 'single'}
                  onClick={() => onChangeStudioMode('single')}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                    studioMode === 'single'
                      ? 'bg-white text-[#0A0A0A] shadow-xs'
                      : 'text-[#52525B] hover:text-[#0A0A0A]'
                  }`}
                >
                  Single voice
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={studioMode === 'dialogue'}
                  onClick={() => onChangeStudioMode('dialogue')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                    studioMode === 'dialogue'
                      ? 'bg-white text-[#0A0A0A] shadow-xs'
                      : 'text-[#52525B] hover:text-[#0A0A0A]'
                  }`}
                >
                  <Users className="h-3 w-3" aria-hidden="true" />
                  Dialogue
                </button>
              </div>

              {studioMode === 'single' ? (
                <div className="flex items-center gap-2 shrink-0">
                  <label htmlFor="script-preset-select" className="sr-only">
                    Load sample script
                  </label>
                  <div className="relative">
                    <select
                      id="script-preset-select"
                      defaultValue=""
                      onChange={(e) => {
                        const found = SCRIPT_PRESETS.find((p) => p.id === e.target.value);
                        if (found) onSelectPreset(found);
                        e.target.value = '';
                      }}
                      className="h-9 appearance-none rounded-lg border border-[#E4E4E7] bg-white pl-3 pr-8 text-xs font-medium text-[#0A0A0A] hover:bg-[#FAFAFA] focus:border-[#0A0A0A] focus:outline-none cursor-pointer"
                    >
                      <option value="" disabled>
                        Try an example...
                      </option>
                      {SCRIPT_PRESETS.map((preset) => (
                        <option key={preset.id} value={preset.id}>
                          {preset.title}
                        </option>
                      ))}
                    </select>
                    <ChevronDown
                      className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#71717A]"
                      aria-hidden="true"
                    />
                  </div>

                  <button
                    type="button"
                    onClick={onOpenScriptCoach}
                    className="h-9 rounded-lg border border-[#E4E4E7] bg-white px-3 text-xs font-medium text-[#52525B] hover:text-[#0A0A0A] hover:bg-[#FAFAFA] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Rewrite in Style
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowPasteBox((v) => !v)}
                    className="h-9 rounded-lg border border-[#E4E4E7] bg-white px-3 text-xs font-medium text-[#52525B] hover:text-[#0A0A0A] hover:bg-[#FAFAFA] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {showPasteBox ? 'Close paste' : 'Paste script'}
                  </button>
                  <button
                    type="button"
                    onClick={handleLoadPodcastSample}
                    className="h-9 rounded-lg border border-[#E4E4E7] bg-white px-3 text-xs font-medium text-[#0A0A0A] hover:bg-[#FAFAFA] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Podcast example
                  </button>
                </div>
              )}
            </div>

            <div className="w-full">
              <label htmlFor="take-title-input" className="sr-only">
                Take title
              </label>
              <input
                id="take-title-input"
                type="text"
                value={takeTitle}
                onChange={(e) => onChangeTitle(e.target.value)}
                placeholder={studioMode === 'dialogue' ? 'Untitled podcast dialogue' : 'Untitled narration'}
                className="h-8 w-full rounded-lg border border-transparent px-1.5 text-[15px] font-semibold tracking-[-0.01em] text-[#0A0A0A] placeholder:text-[#A1A1AA] hover:border-[#E4E4E7] focus:border-[#0A0A0A] focus:px-2.5 focus:outline-none transition-colors"
              />
            </div>
          </div>

          {/* Editor surface: Single voice vs Multi-speaker dialogue */}
          {studioMode === 'single' ? (
            <div className="flex flex-1 flex-col min-h-[240px] lg:min-h-0">
              <label htmlFor="narration-script" className="sr-only">
                Narration script
              </label>
              <textarea
                ref={textareaRef}
                id="narration-script"
                value={script}
                onChange={(e) => onChangeScript(e.target.value)}
                placeholder="Start typing here or paste any text — Cadence will automatically adapt emotion, pacing, and pauses for every sentence..."
                className="flex-1 w-full min-h-[220px] lg:min-h-0 resize-none overflow-y-auto rounded-xl border border-[#E4E4E7] bg-white p-5 text-[16.5px] leading-[1.72] text-[#0A0A0A] placeholder:text-[#A1A1AA] focus:border-[#0A0A0A] focus:outline-none transition-colors"
              />
            </div>
          ) : (
            <div className="flex flex-1 min-h-[260px] lg:min-h-0 flex-col gap-3 overflow-y-auto rounded-xl border border-[#E4E4E7] bg-[#FAFAFA] p-4">
              {/* Speakers strip */}
              <div className="flex flex-wrap items-center gap-2 border-b border-[#E4E4E7] pb-3">
                <span className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[#71717A] mr-1">
                  Cast
                </span>
                {dialogueSpeakers.map((spk) => (
                  <div
                    key={spk.id}
                    className="flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-white pl-2 pr-1.5 py-1"
                  >
                    <span
                      aria-hidden="true"
                      className={`h-4 w-4 shrink-0 rounded-full bg-gradient-to-br ${VOICE_ORB_GRADIENTS[spk.voice]}`}
                    />
                    <input
                      type="text"
                      aria-label={`Speaker name for ${spk.name}`}
                      value={spk.name}
                      onChange={(e) => handleUpdateSpeaker(spk.id, { name: e.target.value })}
                      className="w-20 bg-transparent text-xs font-medium text-[#0A0A0A] focus:outline-none"
                    />
                    <select
                      aria-label={`Voice for ${spk.name}`}
                      value={spk.voice}
                      onChange={(e) =>
                        handleUpdateSpeaker(spk.id, { voice: e.target.value as VoiceId })
                      }
                      className="rounded border border-[#E4E4E7] bg-[#FAFAFA] px-1.5 py-0.5 text-[11px] text-[#3F3F46] focus:border-[#0A0A0A] focus:outline-none cursor-pointer"
                    >
                      <optgroup label="Studio Favorites (5)">
                        {CORE_VOICES.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="More Gemini Voices (25)">
                        {GEMINI_EXTRA_VOICES.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="Persona Voices (25)">
                        {PERSONA_VOICES.map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                    {dialogueSpeakers.length > 2 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveSpeaker(spk.id)}
                        aria-label={`Remove ${spk.name}`}
                        className="p-0.5 text-[#71717A] hover:text-[#DC2626] cursor-pointer"
                      >
                        <Trash2 className="h-3 w-3" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                ))}
                {dialogueSpeakers.length < 4 && (
                  <button
                    type="button"
                    onClick={handleAddSpeaker}
                    className="inline-flex h-7 items-center gap-1 rounded-lg border border-dashed border-[#D4D4D8] px-2.5 text-xs font-medium text-[#52525B] hover:border-[#0A0A0A] hover:text-[#0A0A0A] cursor-pointer"
                  >
                    <Plus className="h-3 w-3" aria-hidden="true" />
                    Speaker
                  </button>
                )}
              </div>

              {showPasteBox && (
                <div className="rounded-lg border border-[#E4E4E7] bg-white p-3 space-y-2">
                  <textarea
                    value={pasteDraft}
                    onChange={(e) => setPasteDraft(e.target.value)}
                    rows={4}
                    placeholder={'Paste lines like:\nHost: Welcome back!\nGuest: Glad to be here.'}
                    className="w-full resize-none rounded-md border border-[#E4E4E7] p-2.5 text-xs leading-relaxed text-[#0A0A0A] focus:border-[#0A0A0A] focus:outline-none"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowPasteBox(false)}
                      className="h-7 rounded-md px-2.5 text-xs text-[#52525B] hover:text-[#0A0A0A] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={handleParsePastedScript}
                      className="h-7 rounded-md bg-[#0A0A0A] px-3 text-xs font-medium text-white hover:bg-[#27272A] cursor-pointer"
                    >
                      Import turns
                    </button>
                  </div>
                </div>
              )}

              {/* Turn-by-turn lines */}
              <div className="space-y-2.5">
                {dialogueLines.map((line, idx) => {
                  const spk =
                    dialogueSpeakers.find((s) => s.id === line.speakerId) ?? dialogueSpeakers[0];
                  const lineMood = line.text.trim()
                    ? getEmotionLabel(
                        buildSentenceDeliveryPlans(line.text, {
                          basePauseSec: settings.pauseScale,
                          energy: settings.energy,
                          pitchExpressiveness: settings.pitchExpressiveness,
                        })[0]?.emotion ?? 'neutral'
                      )
                    : null;

                  return (
                    <div
                      key={line.id}
                      className="flex flex-col sm:flex-row gap-2.5 rounded-xl border border-[#E4E4E7] bg-white p-3"
                    >
                      <div className="flex items-center justify-between sm:w-36 sm:flex-col sm:items-start sm:justify-start gap-1.5 shrink-0">
                        <div className="flex items-center gap-1.5">
                          <span
                            aria-hidden="true"
                            className={`h-5 w-5 shrink-0 rounded-full bg-gradient-to-br ${VOICE_ORB_GRADIENTS[spk.voice]}`}
                          />
                          <select
                            aria-label={`Speaker for line ${idx + 1}`}
                            value={spk.id}
                            onChange={(e) =>
                              handleUpdateLine(line.id, { speakerId: e.target.value })
                            }
                            className="bg-transparent text-xs font-semibold text-[#0A0A0A] focus:outline-none cursor-pointer"
                          >
                            {dialogueSpeakers.map((opt) => (
                              <option key={opt.id} value={opt.id}>
                                {opt.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="flex items-center gap-2 text-[10.5px] text-[#71717A] font-mono">
                          <span>{spk.voice}</span>
                          {lineMood && <span>· {lineMood}</span>}
                          <button
                            type="button"
                            onClick={() => handleDeleteLine(line.id)}
                            aria-label={`Delete line ${idx + 1}`}
                            className="sm:hidden p-1 text-[#A1A1AA] hover:text-[#DC2626] cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      <textarea
                        value={line.text}
                        onChange={(e) => handleUpdateLine(line.id, { text: e.target.value })}
                        rows={3}
                        aria-label={`Dialogue line ${idx + 1}`}
                        placeholder={`What does ${spk.name} say?`}
                        className="flex-1 min-w-0 min-h-[84px] sm:min-h-[68px] resize-y rounded-lg border border-transparent bg-[#FAFAFA] px-3 py-2 text-[14px] leading-relaxed text-[#0A0A0A] placeholder:text-[#A1A1AA] focus:border-[#0A0A0A] focus:bg-white focus:outline-none transition-colors"
                      />

                      <button
                        type="button"
                        onClick={() => handleDeleteLine(line.id)}
                        aria-label={`Delete line ${idx + 1}`}
                        className="hidden sm:inline-flex self-start p-1.5 text-[#A1A1AA] hover:text-[#DC2626] cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={handleAddDialogueLine}
                className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-[#D4D4D8] bg-white text-xs font-medium text-[#52525B] hover:border-[#0A0A0A] hover:text-[#0A0A0A] transition-colors cursor-pointer shrink-0"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add line
              </button>
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start justify-between gap-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-sm text-[#991B1B]"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-[#DC2626]" aria-hidden="true" />
                <span>{errorMessage}</span>
              </div>
              <button
                type="button"
                onClick={onDismissError}
                className="text-xs font-medium text-[#991B1B] hover:text-[#7F1D1D] shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Composer Action Bar */}
          <div className="shrink-0 space-y-2 border-t border-[#E4E4E7] pt-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              {studioMode === 'single' ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => insertCue('[pause 0.3s]')}
                    className="rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1.5 text-xs font-medium text-[#52525B] hover:text-[#0A0A0A] hover:border-[#D4D4D8] transition-colors cursor-pointer"
                  >
                    + 0.3s pause
                  </button>
                  <button
                    type="button"
                    onClick={() => insertCue('[pause 0.5s]')}
                    className="rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1.5 text-xs font-medium text-[#52525B] hover:text-[#0A0A0A] hover:border-[#D4D4D8] transition-colors cursor-pointer"
                  >
                    + 0.5s pause
                  </button>
                  <button
                    type="button"
                    onClick={() => insertCue('<breath>')}
                    className="rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-2.5 py-1.5 text-xs font-medium text-[#52525B] hover:text-[#0A0A0A] hover:border-[#D4D4D8] transition-colors cursor-pointer"
                  >
                    + breath
                  </button>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 text-xs text-[#52525B]">
                  <Sparkles className="h-3.5 w-3.5 text-[#52525B]" aria-hidden="true" />
                  <span>Auto-adapts tone and turn pauses across {dialogueSpeakers.length} speakers</span>
                </div>
              )}

              <div className="flex items-center justify-between sm:justify-end gap-4">
                <div className="flex items-center gap-2 font-mono text-xs tabular-nums text-[#71717A]">
                  <span>{studioMode === 'single' ? words : dialogueWordCount} words</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    est.{' '}
                    {(studioMode === 'single' ? cadence.estimatedDurationSec : dialogueEstSec).toFixed(1)}
                    s
                  </span>
                </div>

                {studioMode === 'single' ? (
                  <button
                    type="button"
                    onClick={onGenerate}
                    disabled={isGenerating || words === 0}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#0A0A0A] px-5 text-sm font-medium text-white hover:bg-[#27272A] disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {isGenerating && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                    {isGenerating ? 'Generating...' : 'Generate speech'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onGenerateDialogue}
                    disabled={isGenerating || nonEmptyDialogueLines === 0}
                    className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-[#0A0A0A] px-5 text-sm font-medium text-white hover:bg-[#27272A] disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {isGenerating && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                    {isGenerating ? 'Generating...' : 'Generate dialogue'}
                  </button>
                )}
              </div>
            </div>

            {studioMode === 'single' && sentencePlans.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-[#71717A]">
                <span className="inline-flex items-center gap-1 font-medium text-[#52525B]">
                  <Sparkles className="h-3 w-3" aria-hidden="true" />
                  Auto-adapt:
                </span>
                {sentencePlans.slice(0, 5).map((p) => (
                  <span key={p.index} className="font-mono tabular-nums">
                    {p.index + 1} {getEmotionLabel(p.emotion)}
                    {p.index < Math.min(4, sentencePlans.length - 1) ? ' ·' : ''}
                  </span>
                ))}
                {sentencePlans.length > 5 && (
                  <span className="text-[#A1A1AA]">+{sentencePlans.length - 5} more</span>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Right Settings / History Drawer (kept minimal to user's exact picks) */}
      <aside
        aria-label="Voice settings and history"
        className="w-full xl:w-[340px] shrink-0 border-t xl:border-t-0 xl:border-l border-[#E4E4E7] bg-white flex flex-col lg:min-h-0 lg:overflow-hidden"
      >
        <div
          role="tablist"
          aria-label="Inspector tabs"
          className="flex items-center border-b border-[#E4E4E7] px-5 gap-6 shrink-0"
        >
          <button
            type="button"
            role="tab"
            aria-selected={rightTab === 'settings'}
            onClick={() => setRightTab('settings')}
            className={`relative py-3.5 text-[13.5px] font-medium transition-colors cursor-pointer ${
              rightTab === 'settings' ? 'text-[#0A0A0A]' : 'text-[#71717A] hover:text-[#0A0A0A]'
            }`}
          >
            Settings
            {rightTab === 'settings' && (
              <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#0A0A0A]" />
            )}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={rightTab === 'history'}
            onClick={() => setRightTab('history')}
            className={`relative py-3.5 text-[13.5px] font-medium transition-colors cursor-pointer ${
              rightTab === 'history' ? 'text-[#0A0A0A]' : 'text-[#71717A] hover:text-[#0A0A0A]'
            }`}
          >
            History
            {rightTab === 'history' && (
              <span className="absolute inset-x-0 bottom-0 h-[2px] bg-[#0A0A0A]" />
            )}
          </button>
        </div>

        {rightTab === 'settings' ? (
          <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6">
            {/* Voice Selector Card + Preview */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[12.5px] font-medium text-[#0A0A0A]">
                  Voice{' '}
                  <span className="font-mono text-[11px] font-normal text-[#71717A]">
                    ({VOICE_CATALOG.length})
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => onAuditionVoice(settings.voice)}
                  disabled={auditioningVoice !== null}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[#52525B] hover:text-[#0A0A0A] disabled:opacity-45 cursor-pointer"
                >
                  {auditioningVoice === settings.voice ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  Preview
                </button>
              </div>

              <button
                type="button"
                aria-expanded={voiceMenuOpen}
                onClick={() => setVoiceMenuOpen((v) => !v)}
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-[#E4E4E7] bg-white px-3 py-2.5 hover:border-[#D4D4D8] transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    aria-hidden="true"
                    className={`h-8 w-8 shrink-0 rounded-full bg-gradient-to-br ${VOICE_ORB_GRADIENTS[selectedVoiceMeta.id]}`}
                  />
                  <div className="text-left min-w-0">
                    <div className="text-[13.5px] font-medium text-[#0A0A0A] truncate">
                      {selectedVoiceMeta.name}
                    </div>
                    <div className="text-[11.5px] text-[#71717A] truncate">
                      {selectedVoiceMeta.register}
                    </div>
                  </div>
                </div>
                <ChevronDown
                  className={`h-4 w-4 shrink-0 text-[#71717A] transition-transform ${
                    voiceMenuOpen ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>

              {voiceMenuOpen && (
                <div className="rounded-xl border border-[#E4E4E7] bg-white overflow-hidden shadow-sm">
                  <div className="p-2.5 border-b border-[#F4F4F5] space-y-2 bg-[#FAFAFA]">
                    <div className="relative">
                      <Search
                        className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#71717A]"
                        aria-hidden="true"
                      />
                      <input
                        type="search"
                        value={voiceSearch}
                        onChange={(e) => setVoiceSearch(e.target.value)}
                        placeholder={`Search ${VOICE_CATALOG.length} voices...`}
                        aria-label="Search voices"
                        className="h-8 w-full rounded-lg border border-[#E4E4E7] bg-white pl-8 pr-2.5 text-xs text-[#0A0A0A] placeholder:text-[#A1A1AA] focus:border-[#0A0A0A] focus:outline-none"
                      />
                    </div>
                    <div
                      role="tablist"
                      aria-label="Filter voices by style"
                      className="flex flex-wrap items-center gap-1"
                    >
                      {VOICE_CATEGORIES.map((cat) => {
                        const active = voiceCategory === cat;
                        return (
                          <button
                            key={cat}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            onClick={() => setVoiceCategory(cat)}
                            className={`shrink-0 rounded-md px-2 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                              active
                                ? 'bg-[#0A0A0A] text-white'
                                : 'bg-white border border-[#E4E4E7] text-[#52525B] hover:text-[#0A0A0A]'
                            }`}
                          >
                            {cat}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="max-h-[280px] overflow-y-auto divide-y divide-[#F4F4F5]">
                    {filteredVoices.length === 0 ? (
                      <div className="px-3 py-6 text-center text-xs text-[#71717A]">
                        No voices match &ldquo;{voiceSearch}&rdquo;.
                      </div>
                    ) : (
                      filteredVoices.map((voice) => {
                        const selected = settings.voice === voice.id;
                        return (
                          <div
                            key={voice.id}
                            className={`flex items-center justify-between gap-2 px-3 py-2 transition-colors ${
                              selected ? 'bg-[#F4F4F5]' : 'hover:bg-[#FAFAFA]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                onUpdateSettings({ voice: voice.id }, false);
                                setVoiceMenuOpen(false);
                              }}
                              className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                            >
                              <span
                                aria-hidden="true"
                                className={`h-6 w-6 shrink-0 rounded-full bg-gradient-to-br ${VOICE_ORB_GRADIENTS[voice.id]}`}
                              />
                              <div className="min-w-0">
                                <div className="flex items-baseline gap-1.5">
                                  <span className="text-[13px] font-medium text-[#0A0A0A]">
                                    {voice.name}
                                  </span>
                                  {profile.recommendedVoice === voice.id ? (
                                    <span className="text-[10.5px] text-[#52525B]">Best match</span>
                                  ) : (
                                    <span className="text-[10px] text-[#A1A1AA]">{voice.category}</span>
                                  )}
                                </div>
                                <div className="text-[11px] text-[#71717A] truncate">
                                  {voice.register}
                                </div>
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => onAuditionVoice(voice.id)}
                              disabled={auditioningVoice !== null}
                              aria-label={`Audition ${voice.name} voice`}
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[#71717A] hover:text-[#0A0A0A] hover:bg-[#E4E4E7]/60 cursor-pointer"
                            >
                              {auditioningVoice === voice.id ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              ) : (
                                <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Quality Mode */}
            <div className="space-y-2">
              <span className="block text-[12.5px] font-medium text-[#0A0A0A]">Model quality</span>
              <div className="grid grid-cols-2 gap-1 rounded-xl border border-[#E4E4E7] bg-[#F8F8F9] p-1">
                <button
                  type="button"
                  aria-pressed={settings.engine === 'expressive'}
                  onClick={() => onUpdateSettings({ engine: 'expressive' }, false)}
                  className={`rounded-lg py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    settings.engine === 'expressive'
                      ? 'bg-white text-[#0A0A0A] shadow-xs'
                      : 'text-[#52525B] hover:text-[#0A0A0A]'
                  }`}
                >
                  Expressive
                </button>
                <button
                  type="button"
                  aria-pressed={settings.engine === 'fast'}
                  onClick={() => onUpdateSettings({ engine: 'fast' }, false)}
                  className={`rounded-lg py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    settings.engine === 'fast'
                      ? 'bg-white text-[#0A0A0A] shadow-xs'
                      : 'text-[#52525B] hover:text-[#0A0A0A]'
                  }`}
                >
                  Fast draft
                </button>
              </div>
            </div>

            {/* Exact requested sliders */}
            <div className="space-y-5 pt-1">
              <div>
                <div className="flex justify-between text-[12.5px] mb-1.5">
                  <label htmlFor="pace-slider" className="font-medium text-[#0A0A0A]">
                    Speed
                  </label>
                  <span className="font-mono text-xs tabular-nums text-[#52525B]">
                    {Math.round(settings.targetWpm)} WPM
                  </span>
                </div>
                <input
                  id="pace-slider"
                  type="range"
                  min={140}
                  max={240}
                  step={2}
                  value={settings.targetWpm}
                  onChange={(e) => onUpdateSettings({ targetWpm: Number(e.target.value) }, false)}
                  style={sliderTrackStyle(settings.targetWpm, 140, 240)}
                  className="studio-range"
                />
                <div className="mt-1 flex justify-between text-[10.5px] text-[#71717A]">
                  <span>Slower</span>
                  <span>Faster</span>
                </div>
              </div>

              <div>
                <div className="flex justify-between text-[12.5px] mb-1.5">
                  <label htmlFor="pause-slider" className="font-medium text-[#0A0A0A]">
                    Pause Rhythm
                  </label>
                  <span className="font-mono text-xs tabular-nums text-[#52525B]">
                    {settings.pauseScale.toFixed(2)}s
                  </span>
                </div>
                <input
                  id="pause-slider"
                  type="range"
                  min={0.2}
                  max={0.75}
                  step={0.01}
                  value={settings.pauseScale}
                  onChange={(e) => onUpdateSettings({ pauseScale: Number(e.target.value) }, false)}
                  style={sliderTrackStyle(settings.pauseScale, 0.2, 0.75)}
                  className="studio-range"
                />
                <div className="mt-1 flex justify-between text-[10.5px] text-[#71717A]">
                  <span>Tight</span>
                  <span>Deliberate</span>
                </div>
              </div>

              <div>
                <div className="flex justify-between text-[12.5px] mb-1.5">
                  <label htmlFor="energy-slider" className="font-medium text-[#0A0A0A]">
                    Style Exaggeration
                  </label>
                  <span className="font-mono text-xs tabular-nums text-[#52525B]">
                    {settings.energy}%
                  </span>
                </div>
                <input
                  id="energy-slider"
                  type="range"
                  min={0}
                  max={100}
                  value={settings.energy}
                  onChange={(e) => onUpdateSettings({ energy: Number(e.target.value) }, false)}
                  style={sliderTrackStyle(settings.energy, 0, 100)}
                  className="studio-range"
                />
                <div className="mt-1 flex justify-between text-[10.5px] text-[#71717A]">
                  <span>Calm</span>
                  <span>Upbeat</span>
                </div>
              </div>

              <div>
                <div className="flex justify-between text-[12.5px] mb-1.5">
                  <label htmlFor="pitch-slider" className="font-medium text-[#0A0A0A]">
                    Pitch Expressiveness
                  </label>
                  <span className="font-mono text-xs tabular-nums text-[#52525B]">
                    {settings.pitchExpressiveness}%
                  </span>
                </div>
                <input
                  id="pitch-slider"
                  type="range"
                  min={0}
                  max={100}
                  value={settings.pitchExpressiveness}
                  onChange={(e) =>
                    onUpdateSettings({ pitchExpressiveness: Number(e.target.value) }, false)
                  }
                  style={sliderTrackStyle(settings.pitchExpressiveness, 0, 100)}
                  className="studio-range"
                />
                <div className="mt-1 flex justify-between text-[10.5px] text-[#71717A]">
                  <span>Level</span>
                  <span>Animated</span>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-[#E4E4E7] bg-[#FAFAFA] p-3 text-xs leading-relaxed text-[#52525B]">
              <div className="flex items-center gap-1.5 font-medium text-[#0A0A0A] mb-0.5">
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Automatic AI delivery
              </div>
              Emotion, pacing, and pauses adapt per sentence with Fish Audio first and automatic
              Gemini backup.
            </div>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={onResetToReference}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-[#52525B] hover:text-[#0A0A0A] cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Reset values
              </button>
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto divide-y divide-[#F4F4F5]">
            {allTakes.map((take) => {
              const isPlaying = activePlayingId === take.id;
              return (
                <div
                  key={take.id}
                  className="px-5 py-3.5 hover:bg-[#FAFAFA] transition-colors space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onLoadTake(take)}
                      className="min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <div className="flex items-baseline gap-1.5">
                        <span className="text-[13px] font-medium text-[#0A0A0A] truncate">
                          {take.title}
                        </span>
                        {take.isReference && (
                          <span className="text-[10.5px] font-medium text-[#71717A] shrink-0">
                            Ref
                          </span>
                        )}
                        {take.isDialogue && (
                          <span className="text-[10.5px] font-medium text-[#52525B] shrink-0">
                            Dialogue
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-xs text-[#71717A] line-clamp-2">{take.script}</p>
                    </button>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[11px] tabular-nums text-[#71717A]">
                      {take.isReference
                        ? 'Uploaded'
                        : take.isDialogue
                          ? take.speakerSummary || 'Multi-speaker'
                          : take.voice}{' '}
                      · {formatTimecode(take.acoustics.durationSec || take.durationSec)}
                    </span>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={!take.audioUrl}
                        onClick={() => onPlayLibraryTake(take)}
                        aria-label={isPlaying ? `Pause ${take.title}` : `Play ${take.title}`}
                        className="flex h-7 w-7 items-center justify-center rounded-full border border-[#E4E4E7] bg-white text-[#0A0A0A] hover:bg-[#F4F4F5] disabled:opacity-35 cursor-pointer"
                      >
                        {isPlaying ? (
                          <Pause className="h-3 w-3" aria-hidden="true" />
                        ) : (
                          <Play className="h-3 w-3 ml-0.5" aria-hidden="true" />
                        )}
                      </button>
                      <div className="flex items-center rounded-md border border-[#E4E4E7] bg-white overflow-hidden divide-x divide-[#E4E4E7]">
                        <button
                          type="button"
                          disabled={!take.audioUrl}
                          onClick={() => onDownloadTake(take, 'wav')}
                          aria-label={`Download ${take.title} as WAV`}
                          className="inline-flex h-7 items-center px-1.5 text-[10.5px] font-medium text-[#0A0A0A] hover:bg-[#F4F4F5] disabled:opacity-35 cursor-pointer"
                        >
                          <Download className="h-3 w-3" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          disabled={!take.audioUrl}
                          onClick={() => onDownloadTake(take, 'mp3')}
                          aria-label={`Download ${take.title} as MP3`}
                          className="inline-flex h-7 items-center px-1.5 text-[10.5px] font-medium text-[#0A0A0A] hover:bg-[#F4F4F5] disabled:opacity-35 cursor-pointer"
                        >
                          MP3
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </aside>
    </div>
  );
}
