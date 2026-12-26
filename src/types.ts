export type VoiceId =
  | 'Charon'
  | 'Fenrir'
  | 'Puck'
  | 'Kore'
  | 'Zephyr'
  | 'Aoede'
  | 'Leda'
  | 'Orus'
  | 'Callirrhoe'
  | 'Autonoe'
  | 'Enceladus'
  | 'Iapetus'
  | 'Umbriel'
  | 'Algieba'
  | 'Despina'
  | 'Erinome'
  | 'Algenib'
  | 'Rasalgethi'
  | 'Laomedeia'
  | 'Achernar'
  | 'Alnilam'
  | 'Schedar'
  | 'Gacrux'
  | 'Pulcherrima'
  | 'Achird'
  | 'Zubenelgenubi'
  | 'Vindemiatrix'
  | 'Sadachbia'
  | 'Sadaltager'
  | 'Sulafat'
  | 'Atlas'
  | 'Nova'
  | 'Orion'
  | 'Lyra'
  | 'Cyrus'
  | 'Sienna'
  | 'Mercer'
  | 'Clara'
  | 'Dorian'
  | 'Vesper'
  | 'Ronan'
  | 'Tessa'
  | 'Sterling'
  | 'Mila'
  | 'Bram'
  | 'Iris'
  | 'Jax'
  | 'Nadia'
  | 'Gideon'
  | 'Hazel'
  | 'Callum'
  | 'Freya'
  | 'Vance'
  | 'Zora'
  | 'Devon';

export type TtsEngine = 'expressive' | 'fast';

export interface SpeechSegment {
  startSec: number;
  endSec: number;
}

export interface AcousticProfile {
  durationSec: number;
  sampleRate: number;
  channels: number;
  peakDbfs: number;
  avgRmsDbfs: number;
  activeRmsDbfs: number;
  segmentCount: number;
  segments: SpeechSegment[];
  pausesSec: number[];
  avgPauseSec: number;
  activeSpeechRatio: number;
  f0MinP10: number;
  f0Median: number;
  f0MaxP90: number;
  rangeSemitones: number;
  wordCount: number;
  wpmTotal: number;
  wpmActive: number;
}

export interface DeliverySettings {
  voice: VoiceId;
  engine: TtsEngine;
  targetWpm: number;
  energy: number; // 0 = calm documentary, 50 = crisp explainer (matched), 100 = high-energy host
  pauseScale: number; // 0.20s to 0.75s avg clause pause
  pitchExpressiveness: number; // 0 = level, 50 = matched (14.7 st), 100 = animated
  warmth: number; // 0 = neutral, 50 = warm broadcast, 100 = rich close-mic
  masteringEnabled: boolean;
  playbackRate: number; // 0.80 to 1.30
  styleDirective: string;
}

export interface VoiceProfile {
  id: string;
  name: string;
  audioUrl: string;
  sourceLabel: string;
  isDefault: boolean;
  transcript: string;
  personaSummary: string;
  toneTags: string[];
  pacingNote: string;
  recommendedVoice: VoiceId;
  defaultStyleDirective: string;
  acoustics: AcousticProfile;
  waveformPeaks: number[];
}

export interface TakeRecord {
  id: string;
  title: string;
  script: string;
  voice: VoiceId;
  engine: TtsEngine;
  targetWpm: number;
  styleDirective: string;
  masteringEnabled: boolean;
  createdAt: string;
  durationSec: number;
  wordCount: number;
  isReference?: boolean;
  audioUrl?: string; // populated for reference or runtime object URL
  acoustics: AcousticProfile;
  waveformPeaks: number[];
  referenceProfileId: string;
  isDialogue?: boolean;
  speakerSummary?: string;
}

export type StudioMode = 'single' | 'dialogue';

export interface SentenceDeliveryPlan {
  index: number;
  text: string;
  emotion: 'neutral' | 'curious' | 'emphatic' | 'warm' | 'reflective' | 'excited' | 'calm' | 'urgent';
  speedMultiplier: number;
  pauseAfterSec: number;
  styleHint: string;
}

export interface DialogueSpeaker {
  id: string;
  name: string;
  voice: VoiceId;
}

export interface DialogueLine {
  id: string;
  speakerId: string;
  text: string;
}

export interface SentenceMetric {
  index: number;
  text: string;
  wordCount: number;
  status: 'short' | 'matched' | 'long';
}

export interface CadenceReport {
  wordCount: number;
  sentenceCount: number;
  avgWordsPerSentence: number;
  referenceAvgWordsPerSentence: number;
  estimatedDurationSec: number;
  pauseCueCount: number;
  explicitPauseSec: number;
  commaCount: number;
  sentences: SentenceMetric[];
  notes: string[];
}

export interface AdaptedScriptResult {
  adaptedScript: string;
  rationale: string;
  changesSummary: string[];
  estimatedDurationSec: number;
}

export type ActiveView = 'studio' | 'agents' | 'music' | 'match' | 'coach' | 'transcribe' | 'library';

export interface ScriptPreset {
  id: string;
  title: string;
  topic: string;
  text: string;
}

export type MusicLeadInstrument = 'piano' | 'pluck' | 'bell' | 'synth' | 'strings';

export type MusicAmbience = 'none' | 'rain' | 'vinyl' | 'wind';

export type MusicPadType = 'warm' | 'glass' | 'dark' | 'organ';

export interface MusicChordBar {
  name: string;
  padNotes: string[];
  bassNote: string;
  melodyNotes: Array<{
    note: string;
    beat: number; // 0..3.75 within the 4-beat bar
    duration: number; // beats
    velocity: number; // 0.1..1.0
  }>;
}

export interface MusicSection {
  name: string;
  bars: MusicChordBar[];
  padLevel: number; // 0..1
  leadLevel: number; // 0..1
  bassLevel: number; // 0..1
  drumLevel: number; // 0..1
  filterCutoffHz: number; // 250..6500
  kickSteps: number[]; // 0..15
  snareSteps: number[]; // 0..15
  hatSteps: number[]; // 0..15
  tickSteps: number[]; // 0..15
}

export interface MusicScore {
  title: string;
  summary: string;
  mood: string;
  genre: string;
  keySignature: string;
  bpm: number;
  durationSec: number;
  leadInstrument: MusicLeadInstrument;
  padType: MusicPadType;
  ambience: MusicAmbience;
  reverbMix: number; // 0..0.75
  delayMix: number; // 0..0.5
  brightness: number; // 0..1
  bassStyle: 'sustained' | 'pulse' | 'syncopated' | 'sub';
  lyrics?: string;
  vocalStyle?: string;
  sections: MusicSection[];
}

export interface MusicTrackRecord {
  id: string;
  title: string;
  prompt: string;
  moods: string[];
  genre: string;
  keySignature: string;
  bpm: number;
  durationSec: number;
  leadInstrument: MusicLeadInstrument;
  ambience: MusicAmbience;
  summary: string;
  createdAt: string;
  waveformPeaks: number[];
  score: MusicScore;
  hasVocals?: boolean;
  singerVoice?: VoiceId;
  lyrics?: string;
  audioUrl?: string; // runtime blob URL hydrated from IndexedDB
}

export interface VoiceAgentConfig {
  id: string;
  name: string;
  role: string;
  voice: VoiceId;
  language: string;
  toneStyle: string;
  firstGreeting: string;
  systemPrompt: string;
  knowledgeBase: string;
  createdAt: string;
}

export interface AgentChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: string;
  latencyMs?: number;
  audioUrl?: string;
}

