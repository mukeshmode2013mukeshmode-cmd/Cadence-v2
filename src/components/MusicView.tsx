import { useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Copy,
  Download,
  Loader2,
  Mic,
  Music,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Trash2,
} from 'lucide-react';
import type {
  MusicAmbience,
  MusicLeadInstrument,
  MusicTrackRecord,
  VoiceId,
} from '../types';
import { VOICE_CATALOG } from '../data/presets';
import { formatTimecode } from '../utils/audioAnalysis';
import { WaveformCanvas } from './WaveformCanvas';

interface MusicViewProps {
  tracks: MusicTrackRecord[];
  activeTrackId: string | null;
  isPlaying: boolean;
  currentTime: number;
  loopEnabled: boolean;
  isGenerating: boolean;
  errorMessage: string | null;
  onDismissError: () => void;
  onGenerateMusic: (params: {
    prompt: string;
    moods: string[];
    genre: string;
    leadInstrument: MusicLeadInstrument | 'auto';
    ambience: MusicAmbience | 'auto';
    durationSec: 15 | 30 | 60;
    energy: number;
    bpmOverride: number | null;
    includeVocals: boolean;
    singerVoice: VoiceId;
    customLyrics: string;
  }) => void;
  onSelectTrack: (track: MusicTrackRecord) => void;
  onTogglePlay: (track: MusicTrackRecord) => void;
  onSeek: (sec: number) => void;
  onToggleLoop: () => void;
  onDownloadTrack: (track: MusicTrackRecord) => void;
  onDeleteTrack: (trackId: string) => void;
  onReRenderTrackBpm: (track: MusicTrackRecord, newBpm: number) => void;
}

const MOOD_OPTIONS = [
  'Uplifting',
  'Melancholic',
  'Suspenseful',
  'Calm',
  'Cinematic',
  'Energetic',
  'Nostalgic',
  'Dark',
  'Hopeful',
  'Mysterious',
];

const GENRE_OPTIONS = [
  'Auto',
  'Cinematic',
  'Ambient',
  'Lo-Fi',
  'Documentary',
  'Minimal Piano',
  'Electronic',
  'Acoustic',
  'Synthwave',
];

const STARTER_PROMPTS: Array<{ label: string; prompt: string; moods: string[]; genre: string; duration: 15 | 30 | 60 }> = [
  {
    label: 'Rainy lo-fi reflection',
    prompt: 'Soft late-night piano chords over gentle rain texture, reflective and warm for a quiet documentary intro.',
    moods: ['Calm', 'Nostalgic'],
    genre: 'Lo-Fi',
    duration: 30,
  },
  {
    label: 'Suspenseful build-up',
    prompt: 'Ticking clockwork pulse with dark low bass swells and glassy tension strings building toward a reveal.',
    moods: ['Suspenseful', 'Mysterious'],
    genre: 'Cinematic',
    duration: 30,
  },
  {
    label: 'Hopeful explainer bed',
    prompt: 'Bright plucked arpeggios and steady warm pulse that feels curious, optimistic, and effortless under narration.',
    moods: ['Hopeful', 'Uplifting'],
    genre: 'Documentary',
    duration: 30,
  },
  {
    label: 'Deep emotional piano',
    prompt: 'Sparse, intimate minor piano melody with lush reverb and distant warm strings conveying quiet longing.',
    moods: ['Melancholic', 'Cinematic'],
    genre: 'Minimal Piano',
    duration: 30,
  },
];

export function MusicView({
  tracks,
  activeTrackId,
  isPlaying,
  currentTime,
  loopEnabled,
  isGenerating,
  errorMessage,
  onDismissError,
  onGenerateMusic,
  onSelectTrack,
  onTogglePlay,
  onSeek,
  onToggleLoop,
  onDownloadTrack,
  onDeleteTrack,
  onReRenderTrackBpm,
}: MusicViewProps) {
  const [prompt, setPrompt] = useState(
    'Soft late-night piano chords over gentle rain texture, warm and reflective for a quiet storytelling intro.'
  );
  const [selectedMoods, setSelectedMoods] = useState<string[]>(['Calm', 'Nostalgic']);
  const [genre, setGenre] = useState('Cinematic');
  const [leadInstrument, setLeadInstrument] = useState<MusicLeadInstrument | 'auto'>('auto');
  const [ambience, setAmbience] = useState<MusicAmbience | 'auto'>('auto');
  const [durationSec, setDurationSec] = useState<15 | 30 | 60>(30);
  const [energy, setEnergy] = useState(46);
  const [autoBpm, setAutoBpm] = useState(true);
  const [bpmOverride, setBpmOverride] = useState(88);
  const [includeVocals, setIncludeVocals] = useState(true);
  const [singerVoice, setSingerVoice] = useState<VoiceId>('Kore');
  const [showCustomLyrics, setShowCustomLyrics] = useState(false);
  const [customLyrics, setCustomLyrics] = useState('');
  const [copiedLyrics, setCopiedLyrics] = useState(false);

  const activeTrack = tracks.find((t) => t.id === activeTrackId) ?? tracks[0] ?? null;

  const toggleMood = (mood: string) => {
    setSelectedMoods((prev) => {
      if (prev.includes(mood)) return prev.filter((m) => m !== mood);
      if (prev.length >= 3) return [...prev.slice(1), mood];
      return [...prev, mood];
    });
  };

  const handleSubmit = () => {
    onGenerateMusic({
      prompt: prompt.trim(),
      moods: selectedMoods,
      genre,
      leadInstrument,
      ambience,
      durationSec,
      energy,
      bpmOverride: autoBpm ? null : bpmOverride,
      includeVocals,
      singerVoice,
      customLyrics: showCustomLyrics ? customLyrics.trim() : '',
    });
  };

  const handleCopyLyrics = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedLyrics(true);
      window.setTimeout(() => setCopiedLyrics(false), 1800);
    } catch {
      setCopiedLyrics(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1240px] lg:h-full grid grid-cols-1 lg:grid-cols-[1fr_320px] min-h-0">
      {/* Main Composer & Track Workspace */}
      <div className="flex flex-col min-w-0 px-4 sm:px-8 py-6 gap-6 lg:overflow-y-auto">
        <div className="border-b border-[#E4E4E7] pb-5">
          <h1 className="text-2xl font-semibold tracking-tight text-[#0A0A0A]">
            Generate Music
          </h1>
          <p className="mt-1 text-sm text-[#52525B]">
            Describe the mood, emotion, instruments, or scene. Cadence composes a multi-section score and renders downloadable stereo WAV audio locally.
          </p>
        </div>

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
              className="text-xs font-medium text-[#991B1B] hover:underline shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Composer Card */}
        <section className="rounded-xl border border-[#E4E4E7] bg-white overflow-hidden">
          <textarea
            id="music-prompt-input"
            aria-label="Describe the music you want to generate"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={4}
            maxLength={1500}
            placeholder="Describe what the song is about, the mood, emotion, instruments, and story..."
            className="w-full resize-none bg-transparent p-5 text-[15px] leading-[1.65] text-[#0A0A0A] placeholder:text-[#A1A1AA] focus:outline-none"
          />

          {includeVocals && (
            <div className="border-t border-[#F4F4F5] px-5 py-2.5 bg-white">
              <button
                type="button"
                onClick={() => setShowCustomLyrics((v) => !v)}
                className="text-xs font-medium text-[#52525B] hover:text-[#0A0A0A] cursor-pointer"
              >
                {showCustomLyrics ? '− Hide custom lyrics' : '+ Write your own lyrics (optional)'}
              </button>
              {showCustomLyrics && (
                <textarea
                  aria-label="Custom lyrics to sing"
                  value={customLyrics}
                  onChange={(e) => setCustomLyrics(e.target.value)}
                  rows={3}
                  maxLength={1200}
                  placeholder="Leave blank to automatically write singing lyrics about your description..."
                  className="mt-2 w-full resize-none rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-3 text-sm leading-relaxed text-[#0A0A0A] placeholder:text-[#A1A1AA] focus:border-[#0A0A0A] focus:bg-white focus:outline-none"
                />
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E4E4E7] bg-[#FAFAFA] px-4 py-3">
            <div className="flex flex-wrap items-center gap-1.5 min-w-0">
              {STARTER_PROMPTS.map((starter) => (
                <button
                  key={starter.label}
                  type="button"
                  onClick={() => {
                    setPrompt(starter.prompt);
                    setSelectedMoods(starter.moods);
                    setGenre(starter.genre);
                    setDurationSec(starter.duration);
                  }}
                  className="rounded-md border border-[#E4E4E7] bg-white px-2.5 py-1 text-xs font-medium text-[#52525B] hover:border-[#0A0A0A]/40 hover:text-[#0A0A0A] transition-colors cursor-pointer"
                >
                  {starter.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              disabled={isGenerating || !prompt.trim()}
              onClick={handleSubmit}
              className="inline-flex h-9 w-full sm:w-auto shrink-0 items-center justify-center gap-2 rounded-lg bg-[#0A0A0A] px-4 text-sm font-medium text-white hover:bg-[#27272A] disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Composing...
                </>
              ) : (
                <>
                  <Music className="h-4 w-4" aria-hidden="true" />
                  Generate music
                </>
              )}
            </button>
          </div>
        </section>

        {/* Empty State Guide */}
        {!activeTrack && !isGenerating && (
          <section className="grid grid-cols-1 sm:grid-cols-3 gap-4 border-t border-[#F4F4F5] pt-6">
            <div>
              <div className="text-xs font-mono text-[#71717A] mb-1">01</div>
              <h2 className="text-sm font-medium text-[#0A0A0A]">Describe the feeling</h2>
              <p className="mt-1 text-xs leading-relaxed text-[#71717A]">
                Write the scene, emotion, story arc, or instrument texture you hear in your head.
              </p>
            </div>
            <div>
              <div className="text-xs font-mono text-[#71717A] mb-1">02</div>
              <h2 className="text-sm font-medium text-[#0A0A0A]">Shape mood &amp; tempo</h2>
              <p className="mt-1 text-xs leading-relaxed text-[#71717A]">
                Combine up to 3 emotions, pick a genre or lead voice, and choose 15s, 30s, or 60s length.
              </p>
            </div>
            <div>
              <div className="text-xs font-mono text-[#71717A] mb-1">03</div>
              <h2 className="text-sm font-medium text-[#0A0A0A]">Export stereo WAV</h2>
              <p className="mt-1 text-xs leading-relaxed text-[#71717A]">
                Every track renders in 44.1 kHz stereo with reverb, dynamics, and instant BPM re-rendering.
              </p>
            </div>
          </section>
        )}

        {/* Active Track Preview */}
        {activeTrack && (
          <section className="rounded-xl border border-[#E4E4E7] bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-semibold text-[#0A0A0A] truncate">
                    {activeTrack.title}
                  </h2>
                </div>
                <p className="mt-0.5 text-xs font-mono tabular-nums text-[#71717A]">
                  {activeTrack.keySignature} · {activeTrack.bpm} BPM · {activeTrack.genre} ·{' '}
                  {activeTrack.leadInstrument} · {formatTimecode(activeTrack.durationSec)}
                </p>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => onReRenderTrackBpm(activeTrack, Math.max(60, activeTrack.bpm - 10))}
                  title="Re-render slower (-10 BPM)"
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E4E4E7] bg-white px-2.5 text-xs font-medium text-[#52525B] hover:text-[#0A0A0A] hover:bg-[#F4F4F5] transition-colors cursor-pointer"
                >
                  −10 BPM
                </button>
                <button
                  type="button"
                  onClick={() => onReRenderTrackBpm(activeTrack, Math.min(160, activeTrack.bpm + 10))}
                  title="Re-render faster (+10 BPM)"
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E4E4E7] bg-white px-2.5 text-xs font-medium text-[#52525B] hover:text-[#0A0A0A] hover:bg-[#F4F4F5] transition-colors cursor-pointer"
                >
                  +10 BPM
                </button>
                <button
                  type="button"
                  onClick={handleSubmit}
                  disabled={isGenerating}
                  title="Compose a fresh variation"
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-[#E4E4E7] bg-white px-2.5 text-xs font-medium text-[#52525B] hover:text-[#0A0A0A] hover:bg-[#F4F4F5] disabled:opacity-45 transition-colors cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Variation
                </button>
                <button
                  type="button"
                  onClick={() => onDownloadTrack(activeTrack)}
                  disabled={!activeTrack.audioUrl}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0A0A0A] px-3 text-xs font-medium text-white hover:bg-[#27272A] disabled:opacity-40 transition-colors cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  WAV
                </button>
              </div>
            </div>

            <div className="flex items-center gap-3.5">
              <button
                type="button"
                disabled={!activeTrack.audioUrl}
                onClick={() => onTogglePlay(activeTrack)}
                aria-label={isPlaying ? `Pause ${activeTrack.title}` : `Play ${activeTrack.title}`}
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#0A0A0A] text-white hover:bg-[#27272A] disabled:opacity-40 transition-colors cursor-pointer"
              >
                {isPlaying ? (
                  <Pause className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Play className="h-4 w-4 ml-0.5" aria-hidden="true" />
                )}
              </button>

              <div className="flex-1 min-w-0">
                <WaveformCanvas
                  peaks={activeTrack.waveformPeaks}
                  durationSec={activeTrack.durationSec}
                  currentTime={activeTrackId === activeTrack.id ? currentTime : 0}
                  onSeek={(sec) => {
                    onSelectTrack(activeTrack);
                    onSeek(sec);
                  }}
                  height={56}
                  ariaLabel={`Waveform for ${activeTrack.title}`}
                />
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span className="font-mono text-xs tabular-nums text-[#52525B] w-20 text-right">
                  {formatTimecode(activeTrackId === activeTrack.id ? currentTime : 0)} /{' '}
                  {formatTimecode(activeTrack.durationSec)}
                </span>
                <button
                  type="button"
                  onClick={onToggleLoop}
                  aria-pressed={loopEnabled}
                  title={loopEnabled ? 'Loop enabled' : 'Enable loop'}
                  className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors cursor-pointer ${
                    loopEnabled
                      ? 'border-[#0A0A0A] bg-[#0A0A0A] text-white'
                      : 'border-[#E4E4E7] bg-white text-[#71717A] hover:text-[#0A0A0A]'
                  }`}
                >
                  <Repeat className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            {(activeTrack.lyrics || activeTrack.summary) && (
              <div className="border-t border-[#F4F4F5] pt-3 space-y-2.5">
                {activeTrack.lyrics && (
                  <div className="rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] p-3.5">
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#52525B]">
                        <Mic className="h-3 w-3" aria-hidden="true" />
                        Lyrics {activeTrack.singerVoice ? `· Sung by ${activeTrack.singerVoice}` : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCopyLyrics(activeTrack.lyrics || '')}
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-[#52525B] hover:text-[#0A0A0A] cursor-pointer"
                      >
                        {copiedLyrics ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        {copiedLyrics ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <p className="text-xs leading-relaxed text-[#0A0A0A] whitespace-pre-line">
                      {activeTrack.lyrics}
                    </p>
                  </div>
                )}
                {activeTrack.summary && (
                  <p className="text-xs leading-relaxed text-[#52525B]">
                    {activeTrack.summary}
                  </p>
                )}
              </div>
            )}
          </section>
        )}

        {/* Saved Tracks List */}
        {tracks.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-xs font-medium text-[#71717A]">
              Generated tracks ({tracks.length})
            </h2>
            <div className="divide-y divide-[#F4F4F5] rounded-xl border border-[#E4E4E7] bg-white overflow-hidden">
              {tracks.map((track) => {
                const selected = activeTrack?.id === track.id;
                const trackPlaying = selected && isPlaying;
                return (
                  <div
                    key={track.id}
                    className={`flex items-center gap-3 px-4 py-3 transition-colors ${
                      selected ? 'bg-[#FAFAFA]' : 'hover:bg-[#FAFAFA]'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={!track.audioUrl}
                      onClick={() => onTogglePlay(track)}
                      aria-label={trackPlaying ? `Pause ${track.title}` : `Play ${track.title}`}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#0A0A0A] text-white hover:bg-[#27272A] disabled:opacity-35 cursor-pointer"
                    >
                      {trackPlaying ? (
                        <Pause className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Play className="h-3.5 w-3.5 ml-0.5" aria-hidden="true" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onSelectTrack(track)}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <div className="text-sm font-medium text-[#0A0A0A] truncate">
                        {track.title}
                      </div>
                      <div className="text-xs text-[#71717A] truncate">
                        {track.moods.join(', ') || track.score.mood} · {track.keySignature} ·{' '}
                        {track.bpm} BPM · {formatTimecode(track.durationSec)}
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={!track.audioUrl}
                        onClick={() => onDownloadTrack(track)}
                        aria-label={`Download ${track.title}`}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-[#52525B] hover:text-[#0A0A0A] hover:bg-[#ECECED] disabled:opacity-35 cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteTrack(track.id)}
                        aria-label={`Delete ${track.title}`}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-[#52525B] hover:text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>

      {/* Right Settings Sidebar */}
      <aside className="border-t lg:border-t-0 lg:border-l border-[#E4E4E7] bg-[#FAFAFA]/60 px-5 py-6 space-y-5 lg:overflow-y-auto">
        <div className="space-y-2">
          <span className="text-xs font-medium text-[#0A0A0A]">Vocals</span>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              aria-pressed={includeVocals}
              onClick={() => setIncludeVocals(true)}
              className={`h-8 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                includeVocals
                  ? 'border-[#0A0A0A] bg-[#0A0A0A] text-white'
                  : 'border-[#E4E4E7] bg-white text-[#52525B] hover:text-[#0A0A0A]'
              }`}
            >
              Singing Vocals
            </button>
            <button
              type="button"
              aria-pressed={!includeVocals}
              onClick={() => setIncludeVocals(false)}
              className={`h-8 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                !includeVocals
                  ? 'border-[#0A0A0A] bg-[#0A0A0A] text-white'
                  : 'border-[#E4E4E7] bg-white text-[#52525B] hover:text-[#0A0A0A]'
              }`}
            >
              Instrumental
            </button>
          </div>
          {includeVocals && (
            <div className="relative pt-1">
              <select
                aria-label="Singer voice"
                value={singerVoice}
                onChange={(e) => setSingerVoice(e.target.value as VoiceId)}
                className="h-9 w-full appearance-none rounded-lg border border-[#E4E4E7] bg-white pl-3 pr-8 text-sm text-[#0A0A0A] focus:border-[#0A0A0A] focus:outline-none cursor-pointer"
              >
                {VOICE_CATALOG.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} — {v.register}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-2.5 top-[calc(50%+2px)] -translate-y-1/2 h-3.5 w-3.5 text-[#71717A]"
                aria-hidden="true"
              />
            </div>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between mb-2.5">
            <label className="text-xs font-medium text-[#0A0A0A]">Mood &amp; Emotion</label>
            <span className="text-[11px] font-mono tabular-nums text-[#71717A]">
              {selectedMoods.length}/3
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {MOOD_OPTIONS.map((mood) => {
              const active = selectedMoods.includes(mood);
              return (
                <button
                  key={mood}
                  type="button"
                  aria-pressed={active}
                  onClick={() => toggleMood(mood)}
                  className={`rounded-lg border px-2.5 py-1.5 text-left text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? 'border-[#0A0A0A] bg-[#0A0A0A] text-white'
                      : 'border-[#E4E4E7] bg-white text-[#52525B] hover:border-[#D4D4D8] hover:text-[#0A0A0A]'
                  }`}
                >
                  {mood}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="music-genre-select" className="text-xs font-medium text-[#0A0A0A]">
            Genre / Style
          </label>
          <div className="relative">
            <select
              id="music-genre-select"
              value={genre}
              onChange={(e) => setGenre(e.target.value)}
              className="h-9 w-full appearance-none rounded-lg border border-[#E4E4E7] bg-white pl-3 pr-8 text-sm text-[#0A0A0A] focus:border-[#0A0A0A] focus:outline-none cursor-pointer"
            >
              {GENRE_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
            <ChevronDown
              className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#71717A]"
              aria-hidden="true"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="music-lead-select" className="text-xs font-medium text-[#0A0A0A]">
            Lead Instrument
          </label>
          <div className="relative">
            <select
              id="music-lead-select"
              value={leadInstrument}
              onChange={(e) => setLeadInstrument(e.target.value as MusicLeadInstrument | 'auto')}
              className="h-9 w-full appearance-none rounded-lg border border-[#E4E4E7] bg-white pl-3 pr-8 text-sm text-[#0A0A0A] focus:border-[#0A0A0A] focus:outline-none cursor-pointer"
            >
              <option value="auto">Auto (match mood)</option>
              <option value="piano">Soft Piano</option>
              <option value="pluck">Plucked Keys / Harp</option>
              <option value="strings">Bowed Strings</option>
              <option value="bell">Crystal Bells</option>
              <option value="synth">Warm Analog Synth</option>
            </select>
            <ChevronDown
              className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#71717A]"
              aria-hidden="true"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <span className="text-xs font-medium text-[#0A0A0A]">Track Length</span>
          <div className="grid grid-cols-3 gap-1.5">
            {([15, 30, 60] as const).map((sec) => (
              <button
                key={sec}
                type="button"
                aria-pressed={durationSec === sec}
                onClick={() => setDurationSec(sec)}
                className={`h-8 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                  durationSec === sec
                    ? 'border-[#0A0A0A] bg-[#0A0A0A] text-white'
                    : 'border-[#E4E4E7] bg-white text-[#52525B] hover:text-[#0A0A0A]'
                }`}
              >
                {sec}s
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="music-energy-slider" className="text-xs font-medium text-[#0A0A0A]">
              Energy
            </label>
            <span className="font-mono text-xs tabular-nums text-[#71717A]">{energy}%</span>
          </div>
          <input
            id="music-energy-slider"
            type="range"
            min={10}
            max={100}
            value={energy}
            onChange={(e) => setEnergy(Number(e.target.value))}
            className="w-full accent-[#0A0A0A] cursor-pointer"
          />
          <div className="flex justify-between text-[11px] text-[#71717A]">
            <span>Gentle</span>
            <span>Driving</span>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label htmlFor="music-bpm-toggle" className="text-xs font-medium text-[#0A0A0A]">
              Tempo (BPM)
            </label>
            <button
              id="music-bpm-toggle"
              type="button"
              onClick={() => setAutoBpm((v) => !v)}
              className="text-[11px] font-medium text-[#52525B] hover:text-[#0A0A0A] underline-offset-2 hover:underline cursor-pointer"
            >
              {autoBpm ? 'Auto (set custom)' : `${bpmOverride} BPM (use Auto)`}
            </button>
          </div>
          {!autoBpm && (
            <input
              aria-label="Custom tempo BPM"
              type="range"
              min={60}
              max={150}
              value={bpmOverride}
              onChange={(e) => setBpmOverride(Number(e.target.value))}
              className="w-full accent-[#0A0A0A] cursor-pointer"
            />
          )}
        </div>

        <div className="space-y-1.5">
          <label htmlFor="music-ambience-select" className="text-xs font-medium text-[#0A0A0A]">
            Ambient Texture
          </label>
          <div className="relative">
            <select
              id="music-ambience-select"
              value={ambience}
              onChange={(e) => setAmbience(e.target.value as MusicAmbience | 'auto')}
              className="h-9 w-full appearance-none rounded-lg border border-[#E4E4E7] bg-white pl-3 pr-8 text-sm text-[#0A0A0A] focus:border-[#0A0A0A] focus:outline-none cursor-pointer"
            >
              <option value="auto">Auto (match scene)</option>
              <option value="none">Clean Studio (none)</option>
              <option value="rain">Soft Rain</option>
              <option value="vinyl">Warm Vinyl</option>
              <option value="wind">Airy Wind</option>
            </select>
            <ChevronDown
              className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#71717A]"
              aria-hidden="true"
            />
          </div>
        </div>

        <p className="text-[11px] leading-relaxed text-[#71717A] border-t border-[#E4E4E7] pt-4">
          Scores are composed from your description and rendered locally into 44.1 kHz stereo WAV files — ready to download or layer under narration.
        </p>
      </aside>
    </div>
  );
}
