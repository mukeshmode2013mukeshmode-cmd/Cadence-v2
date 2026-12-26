import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Menu } from 'lucide-react';
import type {
  AcousticProfile,
  ActiveView,
  DeliverySettings,
  DialogueLine,
  DialogueSpeaker,
  MusicAmbience,
  MusicLeadInstrument,
  MusicTrackRecord,
  ScriptPreset,
  StudioMode,
  TakeRecord,
  VoiceAgentConfig,
  VoiceId,
  VoiceProfile,
} from './types';
import {
  DEFAULT_REFERENCE_PROFILE,
  DEFAULT_REFERENCE_TRANSCRIPT,
  createDefaultDeliverySettings,
} from './data/presets';
import { countWords } from './utils/audioAnalysis';
import {
  analyzeAudioBlob,
  blobToBase64,
  decodeAudioBlob,
  encodeCompactWavFromBuffer,
  renderMasteredWavBlob,
} from './utils/audioMastering';
import { loadSavedAgents, saveAgents } from './utils/agentStorage';
import { renderMusicScoreToWav } from './utils/musicSynth';
import { normalizeMusicScore } from './utils/musicTheory';
import { buildStyleDirective } from './utils/scriptCadence';
import { toAudioFilename } from './utils/autoAdapt';
import { convertAudioUrlToMp3Blob } from './utils/mp3Export';
import {
  deleteAudioBlob,
  loadAudioBlob,
  loadSavedMusicMeta,
  loadSavedProfiles,
  loadSavedTakesMeta,
  saveAudioBlob,
  saveCustomProfiles,
  saveMusicMeta,
  saveTakesMeta,
} from './utils/takeStorage';
import { friendlyErrorMessage, readJsonSafely } from './utils/http';
import { base64ToWavBlob } from './utils/wavUtils';
import { SidebarNav } from './components/SidebarNav';
import { PlayerDock } from './components/PlayerDock';
import { StudioView } from './components/StudioView';
import { MusicView } from './components/MusicView';
import { VoiceMatchView } from './components/VoiceMatchView';
import { ScriptCoachView } from './components/ScriptCoachView';
import { TranscribeView } from './components/TranscribeView';
import { VoiceAgentsComingSoon } from './components/VoiceAgentsComingSoon';
import { LibraryView } from './components/LibraryView';

const AUDITION_SAMPLE_TEXT =
  'Imagine you want to explain a complex idea in thirty seconds. Keep each beat crisp, drop the fluff, and let the answer land.';

const VIEW_TITLES: Record<ActiveView, string> = {
  studio: 'Text to Speech',
  music: 'Generate Music',
  agents: 'Voice Agents',
  transcribe: 'Speech to Text',
  match: 'Voice Match',
  coach: 'Script Coach',
  library: 'History',
};

function safeResolveAudioHref(url: string): string {
  if (!url) return '';
  if (url.startsWith('blob:') || url.startsWith('data:')) return url;
  try {
    return new URL(url, window.location.origin).href;
  } catch {
    return url;
  }
}

export default function App() {
  const [activeView, setActiveView] = useState<ActiveView>('studio');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [deckMode, setDeckMode] = useState<'reference' | 'take'>('reference');

  const [profiles, setProfiles] = useState<VoiceProfile[]>([DEFAULT_REFERENCE_PROFILE]);
  const [activeProfileId, setActiveProfileId] = useState<string>(DEFAULT_REFERENCE_PROFILE.id);
  const [script, setScript] = useState<string>(DEFAULT_REFERENCE_TRANSCRIPT);
  const [takeTitle, setTakeTitle] = useState<string>('Suspension Bridge — Matched Take');
  const [settings, setSettings] = useState<DeliverySettings>(() =>
    createDefaultDeliverySettings(DEFAULT_REFERENCE_PROFILE)
  );

  const [savedTakes, setSavedTakes] = useState<TakeRecord[]>([]);
  const [selectedTakeId, setSelectedTakeId] = useState<string | null>(null);
  const [libraryPlayingId, setLibraryPlayingId] = useState<string | null>(null);

  const [isGenerating, setIsGenerating] = useState(false);
  const [auditioningVoice, setAuditioningVoice] = useState<VoiceId | null>(null);
  const [isAnalyzingUpload, setIsAnalyzingUpload] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<'wav' | 'mp3' | null>(null);
  const [studioMode, setStudioMode] = useState<StudioMode>('single');
  const [dialogueSpeakers, setDialogueSpeakers] = useState<DialogueSpeaker[]>([
    { id: 'spk-host', name: 'Host', voice: 'Charon' },
    { id: 'spk-guest', name: 'Guest', voice: 'Kore' },
  ]);
  const [dialogueLines, setDialogueLines] = useState<DialogueLine[]>([
    {
      id: 'line-init-1',
      speakerId: 'spk-host',
      text: 'Welcome back to the studio! What makes a voice sound genuinely human?',
    },
    {
      id: 'line-init-2',
      speakerId: 'spk-guest',
      text: 'Natural rhythm and emotional contrast. A great narrator adapts to every single sentence.',
    },
  ]);
  const [studioError, setStudioError] = useState<string | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [analysisSuccess, setAnalysisSuccess] = useState<string | null>(null);

  const [musicTracks, setMusicTracks] = useState<MusicTrackRecord[]>([]);
  const [activeMusicId, setActiveMusicId] = useState<string | null>(null);
  const [musicPlaying, setMusicPlaying] = useState(false);
  const [musicTime, setMusicTime] = useState(0);
  const [musicLoop, setMusicLoop] = useState(false);
  const [isGeneratingMusic, setIsGeneratingMusic] = useState(false);
  const [musicError, setMusicError] = useState<string | null>(null);

  const [agents, setAgents] = useState<VoiceAgentConfig[]>(() => loadSavedAgents());
  const [selectedAgentId, setSelectedAgentId] = useState<string>(() => {
    const initial = loadSavedAgents();
    return initial[0]?.id ?? '';
  });

  const refAudioEl = useRef<HTMLAudioElement | null>(null);
  const takeAudioEl = useRef<HTMLAudioElement | null>(null);
  const musicAudioEl = useRef<HTMLAudioElement | null>(null);
  const auditionAudioEl = useRef<HTMLAudioElement | null>(null);
  const auditionCacheRef = useRef<Record<string, string>>({});
  const objectUrlsRef = useRef<string[]>([]);

  const [referencePlaying, setReferencePlaying] = useState(false);
  const [referenceTime, setReferenceTime] = useState(0);
  const [takePlaying, setTakePlaying] = useState(false);
  const [takeTime, setTakeTime] = useState(0);

  const activeProfile = useMemo(
    () => profiles.find((p) => p.id === activeProfileId) ?? profiles[0],
    [profiles, activeProfileId]
  );

  const activeTake = useMemo(() => {
    if (selectedTakeId) {
      const found = savedTakes.find((t) => t.id === selectedTakeId);
      if (found) return found;
    }
    return savedTakes[0] ?? null;
  }, [savedTakes, selectedTakeId]);

  const referenceLibraryEntry = useMemo<TakeRecord>(
    () => ({
      id: `ref-entry-${activeProfile.id}`,
      title: activeProfile.name,
      script: activeProfile.transcript || activeProfile.sourceLabel,
      voice: activeProfile.recommendedVoice,
      engine: 'expressive',
      targetWpm: activeProfile.acoustics.wpmTotal,
      styleDirective: activeProfile.defaultStyleDirective,
      masteringEnabled: false,
      createdAt: new Date(0).toISOString(),
      durationSec: activeProfile.acoustics.durationSec,
      wordCount: activeProfile.acoustics.wordCount,
      isReference: true,
      audioUrl: activeProfile.audioUrl,
      acoustics: activeProfile.acoustics,
      waveformPeaks: activeProfile.waveformPeaks,
      referenceProfileId: activeProfile.id,
    }),
    [activeProfile]
  );

  const allLibraryTakes = useMemo(
    () => [referenceLibraryEntry, ...savedTakes],
    [referenceLibraryEntry, savedTakes]
  );

  const trackObjectUrl = useCallback((url: string) => {
    objectUrlsRef.current.push(url);
    return url;
  }, []);

  useEffect(() => {
    let cancelled = false;

    const bootstrap = async () => {
      try {
        const res = await fetch(DEFAULT_REFERENCE_PROFILE.audioUrl);
        if (res.ok) {
          const blob = await res.blob();
          const { acoustics, waveformPeaks } = await analyzeAudioBlob(
            blob,
            countWords(DEFAULT_REFERENCE_TRANSCRIPT)
          );
          if (!cancelled) {
            setProfiles((prev) =>
              prev.map((p) =>
                p.isDefault
                  ? { ...p, acoustics: { ...p.acoustics, ...acoustics }, waveformPeaks }
                  : p
              )
            );
          }
        }
      } catch {
        // Keep measured static metrics if decode fails
      }

      const customMeta = loadSavedProfiles();
      if (customMeta.length > 0 && !cancelled) {
        const hydratedProfiles: VoiceProfile[] = [];
        for (const prof of customMeta) {
          const blob = await loadAudioBlob(prof.id);
          const url = blob ? trackObjectUrl(URL.createObjectURL(blob)) : '';
          hydratedProfiles.push({ ...prof, audioUrl: url });
        }
        if (!cancelled) {
          setProfiles((prev) => {
            const existingIds = new Set(prev.map((p) => p.id));
            return [...prev, ...hydratedProfiles.filter((p) => !existingIds.has(p.id))];
          });
        }
      }

      const takesMeta = loadSavedTakesMeta();
      if (takesMeta.length > 0 && !cancelled) {
        const hydratedTakes: TakeRecord[] = [];
        for (const take of takesMeta) {
          const blob = await loadAudioBlob(take.id);
          if (blob) {
            const url = trackObjectUrl(URL.createObjectURL(blob));
            hydratedTakes.push({ ...take, audioUrl: url });
          } else {
            hydratedTakes.push(take);
          }
        }
        if (!cancelled) {
          setSavedTakes(hydratedTakes);
          if (hydratedTakes[0]) {
            setSelectedTakeId(hydratedTakes[0].id);
          }
        }
      }

      const musicMeta = loadSavedMusicMeta();
      if (musicMeta.length > 0 && !cancelled) {
        const hydratedMusic: MusicTrackRecord[] = [];
        for (const track of musicMeta) {
          const blob = await loadAudioBlob(track.id);
          const url = blob ? trackObjectUrl(URL.createObjectURL(blob)) : undefined;
          hydratedMusic.push({ ...track, audioUrl: url });
        }
        if (!cancelled) {
          setMusicTracks(hydratedMusic);
          if (hydratedMusic[0]) {
            setActiveMusicId(hydratedMusic[0].id);
          }
        }
      }
    };

    bootstrap();

    return () => {
      cancelled = true;
    };
  }, [trackObjectUrl]);

  useEffect(() => {
    const urls = objectUrlsRef.current;
    return () => {
      urls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  useEffect(() => {
    const audio = new Audio();
    audio.preload = 'metadata';
    refAudioEl.current = audio;

    const onTime = () => setReferenceTime(audio.currentTime);
    const onPlay = () => {
      setReferencePlaying(true);
      setDeckMode('reference');
    };
    const onPause = () => {
      setReferencePlaying(false);
      setLibraryPlayingId((prev) => (prev?.startsWith('ref-entry-') ? null : prev));
    };
    const onEnded = () => {
      setReferencePlaying(false);
      setReferenceTime(0);
      setLibraryPlayingId((prev) => (prev?.startsWith('ref-entry-') ? null : prev));
    };

    const onError = () => {
      setReferencePlaying(false);
      setLibraryPlayingId((prev) => (prev?.startsWith('ref-entry-') ? null : prev));
    };

    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    return () => {
      audio.pause();
      audio.removeEventListener('timeupdate', onTime);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
    };
  }, []);

  useEffect(() => {
    const audio = new Audio();
    audio.preload = 'metadata';
    takeAudioEl.current = audio;

    const onTime = () => setTakeTime(audio.currentTime);
    const onPlay = () => {
      setTakePlaying(true);
      setDeckMode('take');
    };
    const onPause = () => {
      setTakePlaying(false);
      setLibraryPlayingId((prev) => (prev && !prev.startsWith('ref-entry-') ? null : prev));
    };
    const onEnded = () => {
      setTakePlaying(false);
      setTakeTime(0);
      setLibraryPlayingId((prev) => (prev && !prev.startsWith('ref-entry-') ? null : prev));
    };

    const onError = () => {
      setTakePlaying(false);
      setLibraryPlayingId((prev) => (prev && !prev.startsWith('ref-entry-') ? null : prev));
      setStudioError('Audio playback failed for this take. Try generating a fresh take.');
    };

    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    return () => {
      audio.pause();
      audio.removeEventListener('timeupdate', onTime);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
    };
  }, []);

  useEffect(() => {
    if (takeAudioEl.current) {
      takeAudioEl.current.playbackRate = settings.playbackRate;
    }
  }, [settings.playbackRate]);

  useEffect(() => {
    const audio = refAudioEl.current;
    if (!audio || !activeProfile.audioUrl) return;
    const targetHref = safeResolveAudioHref(activeProfile.audioUrl);
    if (targetHref && audio.src !== targetHref) {
      audio.pause();
      audio.src = targetHref;
      audio.load();
      setReferenceTime(0);
      setReferencePlaying(false);
    }
  }, [activeProfile.audioUrl]);

  useEffect(() => {
    const audio = takeAudioEl.current;
    if (!audio || !activeTake?.audioUrl) return;
    if (audio.src !== activeTake.audioUrl) {
      audio.pause();
      audio.src = activeTake.audioUrl;
      audio.playbackRate = settings.playbackRate;
      audio.load();
      setTakeTime(0);
      setTakePlaying(false);
    }
  }, [activeTake?.audioUrl, settings.playbackRate]);

  useEffect(() => {
    const audio = new Audio();
    audio.preload = 'metadata';
    musicAudioEl.current = audio;

    const onTime = () => setMusicTime(audio.currentTime);
    const onPlay = () => setMusicPlaying(true);
    const onPause = () => setMusicPlaying(false);
    const onEnded = () => {
      if (!audio.loop) {
        setMusicPlaying(false);
        setMusicTime(0);
      }
    };

    const onError = () => {
      setMusicPlaying(false);
      setMusicError('Audio playback failed for this track. Try regenerating it.');
    };

    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('error', onError);

    return () => {
      audio.pause();
      audio.removeEventListener('timeupdate', onTime);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('error', onError);
    };
  }, []);

  useEffect(() => {
    if (musicAudioEl.current) {
      musicAudioEl.current.loop = musicLoop;
    }
  }, [musicLoop]);

  const pauseAllOther = useCallback((except: 'ref' | 'take' | 'audition' | 'music') => {
    if (except !== 'ref') refAudioEl.current?.pause();
    if (except !== 'take') takeAudioEl.current?.pause();
    if (except !== 'audition') auditionAudioEl.current?.pause();
    if (except !== 'music') musicAudioEl.current?.pause();
  }, []);

  const handleToggleReferencePlay = useCallback(() => {
    const audio = refAudioEl.current;
    if (!audio || !activeProfile.audioUrl) return;
    if (!audio.paused) {
      audio.pause();
      return;
    }
    pauseAllOther('ref');
    const targetHref = safeResolveAudioHref(activeProfile.audioUrl);
    if (targetHref && audio.src !== targetHref) {
      audio.src = targetHref;
    }
    setDeckMode('reference');
    audio.play().catch(() => {
      setStudioError('Unable to play the reference audio in this browser.');
    });
  }, [activeProfile.audioUrl, pauseAllOther]);

  const handleSeekReference = useCallback((sec: number) => {
    const audio = refAudioEl.current;
    if (!audio) return;
    audio.currentTime = sec;
    setReferenceTime(sec);
  }, []);

  const handleToggleTakePlay = useCallback(() => {
    const audio = takeAudioEl.current;
    if (!audio || !activeTake?.audioUrl) return;
    if (!audio.paused) {
      audio.pause();
      return;
    }
    pauseAllOther('take');
    if (audio.src !== activeTake.audioUrl) {
      audio.src = activeTake.audioUrl;
      audio.playbackRate = settings.playbackRate;
    }
    setDeckMode('take');
    audio.play().catch(() => {
      setStudioError('Unable to play the generated take.');
    });
  }, [activeTake, pauseAllOther, settings.playbackRate]);

  const handleSeekTake = useCallback((sec: number) => {
    const audio = takeAudioEl.current;
    if (!audio) return;
    audio.currentTime = sec;
    setTakeTime(sec);
  }, []);

  const handleUpdateSettings = useCallback(
    (patch: Partial<DeliverySettings>, syncDirective = false) => {
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        if (syncDirective) {
          next.styleDirective = buildStyleDirective(next, activeProfile.acoustics);
        }
        return next;
      });
    },
    [activeProfile.acoustics]
  );

  const handleResetToReference = useCallback(() => {
    setSettings(createDefaultDeliverySettings(activeProfile));
  }, [activeProfile]);

  const handleGenerate = useCallback(async () => {
    setStudioError(null);
    const trimmed = script.trim();
    if (!trimmed) {
      setActiveView('studio');
      setStudioError('Please enter a narration script before generating speech.');
      return;
    }

    setIsGenerating(true);
    try {
      const response = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: trimmed,
          voice: settings.voice,
          engine: settings.engine,
          targetWpm: settings.targetWpm,
          pauseScale: settings.pauseScale,
          energy: settings.energy,
          pitchExpressiveness: settings.pitchExpressiveness,
          language: 'en-US',
        }),
      });
      const data = await readJsonSafely<{ audioBase64?: string; mimeType?: string }>(
        response,
        'Voice generation failed.'
      );
      if (typeof data.audioBase64 !== 'string' || !data.audioBase64) {
        throw new Error('Speech generation returned no playable audio.');
      }

      const rawBlob = base64ToWavBlob(data.audioBase64, data.mimeType || 'audio/wav');

      const finalBlob = await renderMasteredWavBlob(rawBlob, {
        enabled: settings.masteringEnabled,
        targetPeakDbfs: activeProfile.acoustics.peakDbfs || -1.1,
        warmth: settings.warmth,
      }).catch(() => rawBlob);

      const words = countWords(trimmed);
      const { acoustics, waveformPeaks } = await analyzeAudioBlob(finalBlob, words);
      const objectUrl = trackObjectUrl(URL.createObjectURL(finalBlob));
      const takeId = `take-${Date.now()}`;

      const newTake: TakeRecord = {
        id: takeId,
        title: takeTitle.trim() || `Take ${savedTakes.length + 1}`,
        script: trimmed,
        voice: settings.voice,
        engine: settings.engine,
        targetWpm: settings.targetWpm,
        styleDirective: settings.styleDirective,
        masteringEnabled: settings.masteringEnabled,
        createdAt: new Date().toISOString(),
        durationSec: acoustics.durationSec,
        wordCount: words,
        audioUrl: objectUrl,
        acoustics,
        waveformPeaks,
        referenceProfileId: activeProfile.id,
      };

      await saveAudioBlob(takeId, finalBlob);

      setSavedTakes((prev) => {
        const next = [newTake, ...prev];
        saveTakesMeta(next);
        return next;
      });
      setSelectedTakeId(takeId);
      setDeckMode('take');
      setTakeTime(0);
      setActiveView('studio');

      const audio = takeAudioEl.current;
      if (audio) {
        pauseAllOther('take');
        audio.src = objectUrl;
        audio.playbackRate = settings.playbackRate;
        audio.play().catch(() => {});
      }
    } catch (err) {
      setActiveView('studio');
      setStudioError(friendlyErrorMessage(err, 'Unable to generate narration.'));
    } finally {
      setIsGenerating(false);
    }
  }, [activeProfile, pauseAllOther, savedTakes.length, script, settings, takeTitle, trackObjectUrl]);

  const handleGenerateDialogue = useCallback(async () => {
    setStudioError(null);
    const readyLines = dialogueLines
      .map((line) => {
        const spk = dialogueSpeakers.find((s) => s.id === line.speakerId) ?? dialogueSpeakers[0];
        return {
          text: line.text.trim(),
          voice: spk?.voice ?? 'Charon',
          speakerName: spk?.name ?? 'Speaker',
        };
      })
      .filter((l) => l.text.length > 0);

    if (readyLines.length === 0) {
      setActiveView('studio');
      setStudioError('Add at least one spoken line before generating dialogue.');
      return;
    }

    setIsGenerating(true);
    try {
      const response = await fetch('/api/tts/dialogue', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          lines: readyLines,
          engine: settings.engine,
          targetWpm: settings.targetWpm,
          pauseScale: settings.pauseScale,
          energy: settings.energy,
          pitchExpressiveness: settings.pitchExpressiveness,
          language: 'en-US',
        }),
      });
      const data = await readJsonSafely<{ audioBase64?: string; mimeType?: string }>(
        response,
        'Dialogue generation failed.'
      );
      if (typeof data.audioBase64 !== 'string' || !data.audioBase64) {
        throw new Error('Dialogue generation returned no playable audio.');
      }

      const rawBlob = base64ToWavBlob(data.audioBase64, data.mimeType || 'audio/wav');
      const finalBlob = await renderMasteredWavBlob(rawBlob, {
        enabled: true,
        targetPeakDbfs: activeProfile.acoustics.peakDbfs || -1.1,
        warmth: settings.warmth,
      }).catch(() => rawBlob);

      const transcriptText = readyLines.map((l) => `${l.speakerName}: ${l.text}`).join('\n');
      const words = countWords(transcriptText);
      const { acoustics, waveformPeaks } = await analyzeAudioBlob(finalBlob, words);
      const objectUrl = trackObjectUrl(URL.createObjectURL(finalBlob));
      const takeId = `take-dlg-${Date.now()}`;
      const uniqueSpeakers = Array.from(new Set(readyLines.map((l) => l.speakerName)));

      const newTake: TakeRecord = {
        id: takeId,
        title: takeTitle.trim() || `Dialogue ${savedTakes.length + 1}`,
        script: transcriptText,
        voice: readyLines[0].voice,
        engine: settings.engine,
        targetWpm: settings.targetWpm,
        styleDirective: 'Auto-adapted per sentence (multi-speaker dialogue)',
        masteringEnabled: true,
        createdAt: new Date().toISOString(),
        durationSec: acoustics.durationSec,
        wordCount: words,
        audioUrl: objectUrl,
        acoustics,
        waveformPeaks,
        referenceProfileId: activeProfile.id,
        isDialogue: true,
        speakerSummary: `${uniqueSpeakers.length} speakers`,
      };

      await saveAudioBlob(takeId, finalBlob);

      setSavedTakes((prev) => {
        const next = [newTake, ...prev];
        saveTakesMeta(next);
        return next;
      });
      setSelectedTakeId(takeId);
      setDeckMode('take');
      setTakeTime(0);
      setActiveView('studio');

      const audio = takeAudioEl.current;
      if (audio) {
        pauseAllOther('take');
        audio.src = objectUrl;
        audio.playbackRate = settings.playbackRate;
        audio.play().catch(() => {});
      }
    } catch (err) {
      setActiveView('studio');
      setStudioError(friendlyErrorMessage(err, 'Unable to generate dialogue.'));
    } finally {
      setIsGenerating(false);
    }
  }, [
    activeProfile,
    dialogueLines,
    dialogueSpeakers,
    pauseAllOther,
    savedTakes.length,
    settings,
    takeTitle,
    trackObjectUrl,
  ]);

  const handleAuditionVoice = useCallback(
    async (voice: VoiceId) => {
      setStudioError(null);
      pauseAllOther('audition');
      const cacheKey = `${voice}:${settings.engine}:${Math.round(settings.targetWpm)}:${settings.energy}`;
      const cachedUrl = auditionCacheRef.current[cacheKey];

      if (cachedUrl) {
        if (!auditionAudioEl.current) auditionAudioEl.current = new Audio();
        auditionAudioEl.current.src = cachedUrl;
        auditionAudioEl.current.play().catch(() => {});
        return;
      }

      setAuditioningVoice(voice);
      try {
        const response = await fetch('/api/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: AUDITION_SAMPLE_TEXT,
            voice,
            engine: settings.engine,
            targetWpm: settings.targetWpm,
            pauseScale: settings.pauseScale,
            energy: settings.energy,
            pitchExpressiveness: settings.pitchExpressiveness,
            language: 'en-US',
          }),
        });
        const data = await readJsonSafely<{ audioBase64?: string; mimeType?: string }>(
          response,
          `Could not audition ${voice}.`
        );
        if (typeof data.audioBase64 !== 'string' || !data.audioBase64) {
          throw new Error(`Could not audition ${voice}.`);
        }
        const blob = base64ToWavBlob(data.audioBase64, data.mimeType || 'audio/wav');
        const url = trackObjectUrl(URL.createObjectURL(blob));
        auditionCacheRef.current[cacheKey] = url;
        if (!auditionAudioEl.current) auditionAudioEl.current = new Audio();
        auditionAudioEl.current.src = url;
        auditionAudioEl.current.play().catch(() => {});
      } catch (err) {
        setStudioError(friendlyErrorMessage(err, 'Voice audition failed.'));
      } finally {
        setAuditioningVoice(null);
      }
    },
    [pauseAllOther, settings.engine, settings.styleDirective, trackObjectUrl]
  );

  const handleAnalyzeAudioFile = useCallback(
    async (file: File) => {
      setAnalysisError(null);
      setAnalysisSuccess(null);
      if (file.size === 0) {
        setAnalysisError('That audio file is empty. Please upload or record a spoken clip.');
        return;
      }
      if (file.size > 18 * 1024 * 1024) {
        setAnalysisError('That audio file is too large (max 18 MB). Try trimming it under 60 seconds.');
        return;
      }

      setIsAnalyzingUpload(true);
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 75_000);
      try {
        // Attempt local acoustic analysis & compact 16 kHz WAV conversion.
        // If this browser cannot decode the codec (e.g. WebM/Opus on Safari),
        // gracefully fall back to sending the original file straight to /api/voice/analyze.
        let acoustics: AcousticProfile = {
          durationSec: 0,
          sampleRate: 24000,
          channels: 1,
          wordCount: 0,
          wpmTotal: 165,
          wpmActive: 175,
          activeSpeechRatio: 0.8,
          segmentCount: 1,
          segments: [],
          pausesSec: [],
          avgPauseSec: 0.35,
          f0Median: 0,
          f0MinP10: 0,
          f0MaxP90: 0,
          rangeSemitones: 0,
          avgRmsDbfs: -18,
          activeRmsDbfs: -16,
          peakDbfs: -1.1,
        };
        let waveformPeaks: number[] = Array.from({ length: 96 }, (_, i) =>
          Number((0.25 + 0.55 * Math.abs(Math.sin(i * 0.37))).toFixed(3))
        );
        let uploadBlob: Blob = file;
        let uploadMime = file.type || 'audio/wav';

        try {
          const decoded = await analyzeAudioBlob(file, 0);
          if (decoded.acoustics.durationSec < 0.8) {
            throw new Error('SHORT_CLIP');
          }
          acoustics = decoded.acoustics;
          waveformPeaks = decoded.waveformPeaks;
          try {
            uploadBlob = await encodeCompactWavFromBuffer(decoded.audioBuffer, 45, 16000);
            uploadMime = 'audio/wav';
          } catch {
            // Fall back to original blob if OfflineAudioContext fails
          }
        } catch (decodeErr) {
          if (decodeErr instanceof Error && decodeErr.message === 'SHORT_CLIP') {
            throw new Error('Please provide at least 1–2 seconds of clear speech to match a voice.');
          }
          // Proceed without local acoustic pre-decode so Safari/exotic formats still match
        }

        const audioBase64 = await blobToBase64(uploadBlob);

        const response = await fetch('/api/voice/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            audioBase64,
            mimeType: uploadMime,
            fileName: file.name,
            acoustics: {
              durationSec: acoustics.durationSec,
              avgPauseSec: acoustics.avgPauseSec,
              activeSpeechRatio: acoustics.activeSpeechRatio,
              f0Median: acoustics.f0Median,
              f0MinP10: acoustics.f0MinP10,
              f0MaxP90: acoustics.f0MaxP90,
              rangeSemitones: acoustics.rangeSemitones,
              activeRmsDbfs: acoustics.activeRmsDbfs,
            },
          }),
        });

        const data = await readJsonSafely<{
          suggestedName?: string;
          transcript?: string;
          personaSummary?: string;
          toneTags?: string[];
          pacingNote?: string;
          recommendedVoice?: string;
          defaultStyleDirective?: string;
          energy?: number;
          warmth?: number;
          pitchExpressiveness?: number;
        }>(response, 'Reference clip analysis failed.');

        const transcript = String(data.transcript || '').trim();
        const wordCount = countWords(transcript);
        const effectiveDurationSec =
          acoustics.durationSec > 0 ? acoustics.durationSec : Math.max(2, Math.round(wordCount / 2.75));
        const wpmTotal =
          effectiveDurationSec > 0 && wordCount > 0
            ? Math.round(wordCount / (effectiveDurationSec / 60))
            : DEFAULT_REFERENCE_PROFILE.acoustics.wpmTotal;

        const profileId = `ref-${Date.now()}`;
        await saveAudioBlob(profileId, uploadBlob);
        const objectUrl = trackObjectUrl(URL.createObjectURL(uploadBlob));

        const recommendedVoice = (
          typeof data.recommendedVoice === 'string' ? data.recommendedVoice : 'Charon'
        ) as VoiceId;

        const newProfile: VoiceProfile = {
          id: profileId,
          name: String(data.suggestedName || file.name.replace(/\.[^.]+$/, '') || 'Custom Voice'),
          audioUrl: objectUrl,
          sourceLabel: file.name,
          isDefault: false,
          transcript,
          personaSummary:
            typeof data.personaSummary === 'string'
              ? data.personaSummary
              : 'Clear studio narration profile extracted from uploaded audio.',
          toneTags: Array.isArray(data.toneTags)
            ? (data.toneTags as string[])
            : ['Custom reference'],
          pacingNote:
            typeof data.pacingNote === 'string'
              ? data.pacingNote
              : `${wpmTotal} WPM overall with ${acoustics.avgPauseSec.toFixed(2)}s pauses.`,
          recommendedVoice,
          defaultStyleDirective:
            typeof data.defaultStyleDirective === 'string'
              ? data.defaultStyleDirective
              : 'Speak with clear broadcast diction, balanced pacing, and natural rhythmic pauses.',
          acoustics: {
            ...acoustics,
            durationSec: effectiveDurationSec,
            wordCount,
            wpmTotal,
            wpmActive:
              acoustics.activeSpeechRatio > 0 && wordCount > 0
                ? Math.round(wordCount / ((effectiveDurationSec * acoustics.activeSpeechRatio) / 60))
                : wpmTotal,
          },
          waveformPeaks,
        };

        setProfiles((prev) => {
          const next = [...prev, newProfile];
          saveCustomProfiles(next);
          return next;
        });
        setActiveProfileId(profileId);
        setDeckMode('reference');
        setSettings({
          voice: newProfile.recommendedVoice,
          engine: 'expressive',
          targetWpm: wpmTotal,
          energy: typeof data.energy === 'number' ? data.energy : 52,
          pauseScale: Math.max(0.2, Math.min(0.75, acoustics.avgPauseSec || 0.39)),
          pitchExpressiveness:
            typeof data.pitchExpressiveness === 'number' ? data.pitchExpressiveness : 52,
          warmth: typeof data.warmth === 'number' ? data.warmth : 55,
          masteringEnabled: true,
          playbackRate: 1.0,
          styleDirective: newProfile.defaultStyleDirective,
        });
        setAnalysisSuccess(
          `Matched "${newProfile.name}" — ${wpmTotal} WPM, ${acoustics.f0Median > 0 ? `${acoustics.f0Median} Hz, ` : ''}recommended base voice ${newProfile.recommendedVoice}.`
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          setAnalysisError('Voice analysis timed out. Please try a shorter 15–30 second clip.');
        } else {
          setAnalysisError(friendlyErrorMessage(err, 'Unable to analyze uploaded audio.'));
        }
      } finally {
        window.clearTimeout(timeoutId);
        setIsAnalyzingUpload(false);
      }
    },
    [trackObjectUrl]
  );

  const handleSelectProfile = useCallback(
    (profileId: string) => {
      const target = profiles.find((p) => p.id === profileId);
      if (!target) return;
      setAnalysisSuccess(null);
      setActiveProfileId(target.id);
      setDeckMode('reference');
      setSettings(createDefaultDeliverySettings(target));
    },
    [profiles]
  );

  const handleDeleteProfile = useCallback(
    (profileId: string) => {
      const target = profiles.find((p) => p.id === profileId);
      if (!target || target.isDefault) return;
      deleteAudioBlob(profileId);
      setProfiles((prev) => {
        const next = prev.filter((p) => p.id !== profileId);
        saveCustomProfiles(next);
        if (activeProfileId === profileId) {
          const fallback = next[0] ?? DEFAULT_REFERENCE_PROFILE;
          setActiveProfileId(fallback.id);
          setDeckMode('reference');
          setSettings(createDefaultDeliverySettings(fallback));
        }
        return next;
      });
      setAnalysisSuccess(null);
    },
    [activeProfileId, profiles]
  );

  const triggerAudioDownload = useCallback(
    async (sourceUrl: string, title: string, format: 'wav' | 'mp3') => {
      if (!sourceUrl) return;
      if (format === 'wav') {
        const link = document.createElement('a');
        link.href = sourceUrl;
        link.download = toAudioFilename(title, 'wav');
        document.body.appendChild(link);
        link.click();
        link.remove();
        return;
      }

      setExportingFormat('mp3');
      try {
        const mp3Blob = await convertAudioUrlToMp3Blob(sourceUrl, 128);
        const mp3Url = URL.createObjectURL(mp3Blob);
        const link = document.createElement('a');
        link.href = mp3Url;
        link.download = toAudioFilename(title, 'mp3');
        document.body.appendChild(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(mp3Url), 5_000);
      } catch (err) {
        setStudioError(friendlyErrorMessage(err, 'Could not export MP3 audio.'));
      } finally {
        setExportingFormat(null);
      }
    },
    []
  );

  const handleDownloadTake = useCallback(
    (take: TakeRecord, format: 'wav' | 'mp3' = 'wav') => {
      if (!take.audioUrl) return;
      void triggerAudioDownload(take.audioUrl, take.title, format);
    },
    [triggerAudioDownload]
  );

  const handleDownloadReference = useCallback(
    (format: 'wav' | 'mp3' = 'wav') => {
      if (!activeProfile.audioUrl) return;
      void triggerAudioDownload(activeProfile.audioUrl, activeProfile.name, format);
    },
    [activeProfile.audioUrl, activeProfile.name, triggerAudioDownload]
  );

  const handlePlayLibraryTake = useCallback(
    (take: TakeRecord) => {
      if (take.isReference) {
        if (libraryPlayingId === take.id) {
          refAudioEl.current?.pause();
          setLibraryPlayingId(null);
        } else {
          setLibraryPlayingId(take.id);
          handleToggleReferencePlay();
        }
        return;
      }

      if (!take.audioUrl) return;
      if (libraryPlayingId === take.id && takeAudioEl.current && !takeAudioEl.current.paused) {
        takeAudioEl.current.pause();
        setLibraryPlayingId(null);
        return;
      }

      setSelectedTakeId(take.id);
      setDeckMode('take');
      setLibraryPlayingId(take.id);
      pauseAllOther('take');
      const audio = takeAudioEl.current;
      if (audio) {
        audio.src = take.audioUrl;
        audio.currentTime = 0;
        audio.playbackRate = settings.playbackRate;
        audio.play().catch(() => setLibraryPlayingId(null));
      }
    },
    [handleToggleReferencePlay, libraryPlayingId, pauseAllOther, settings.playbackRate]
  );

  const handleDeleteTake = useCallback(
    (takeId: string) => {
      deleteAudioBlob(takeId);
      setSavedTakes((prev) => {
        const next = prev.filter((t) => t.id !== takeId);
        saveTakesMeta(next);
        if (selectedTakeId === takeId) {
          setSelectedTakeId(next[0]?.id ?? null);
          if (!next[0]) setDeckMode('reference');
        }
        return next;
      });
    },
    [selectedTakeId]
  );

  const handleLoadTakeInStudio = useCallback((take: TakeRecord) => {
    setScript(take.script);
    setTakeTitle(take.title);
    if (!take.isReference) {
      setSelectedTakeId(take.id);
      setDeckMode('take');
      setSettings((prev) => ({
        ...prev,
        voice: take.voice,
        engine: take.engine,
        targetWpm: take.targetWpm,
        styleDirective: take.styleDirective,
      }));
    }
    setActiveView('studio');
  }, []);

  const handleSelectPreset = useCallback((preset: ScriptPreset) => {
    setTakeTitle(preset.title);
    setScript(preset.text);
  }, []);

  const handleGenerateMusic = useCallback(
    async (params: {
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
    }) => {
      setMusicError(null);
      if (!params.prompt.trim()) {
        setMusicError('Describe the music, mood, or scene before generating.');
        return;
      }

      setIsGeneratingMusic(true);
      try {
        const response = await fetch('/api/music/compose', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params),
        });
        const data = await readJsonSafely<{ score?: unknown }>(
          response,
          'Music composition failed.'
        );

        const score = normalizeMusicScore(data.score, {
          durationSec: params.durationSec,
          requestedBpm: params.bpmOverride,
          requestedLead: params.leadInstrument === 'auto' ? null : params.leadInstrument,
          requestedAmbience: params.ambience === 'auto' ? null : params.ambience,
          fallbackMood: params.moods[0] || 'Cinematic',
          fallbackGenre: params.genre === 'Auto' ? 'Ambient' : params.genre,
        });

        const trackId = `music-${Date.now()}`;
        const wantsVocals = params.includeVocals && Boolean(score.lyrics?.trim());
        let vocalBuffer: AudioBuffer | null = null;
        let hasVocals = false;

        if (wantsVocals && score.lyrics) {
          try {
            const styleDirective = [
              `Sing these lyrics melodically in ${score.keySignature} around ${score.bpm} BPM with ${score.mood.toLowerCase()} emotional phrasing.`,
              score.vocalStyle || 'Warm, expressive lead vocal with gentle legato melody and rhythmic musical cadence.',
              'Sound like a real singer performing a song with musical pitch contours, sustained vowel notes, and natural breath pauses between lines.',
            ].join(' ');

            const ttsRes = await fetch('/api/tts', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                text: score.lyrics,
                voice: params.singerVoice,
                engine: 'expressive',
                styleDirective,
                language: 'en-US',
              }),
            });
            const ttsData = await readJsonSafely<{ audioBase64?: string; mimeType?: string }>(
              ttsRes,
              'Singing vocal generation failed.'
            );
            if (typeof ttsData.audioBase64 !== 'string' || !ttsData.audioBase64) {
              throw new Error('Singing vocal generation returned empty audio.');
            }

            const vocalBlob = base64ToWavBlob(ttsData.audioBase64, ttsData.mimeType || 'audio/wav');
            await saveAudioBlob(`${trackId}-vocal`, vocalBlob);
            vocalBuffer = await decodeAudioBlob(vocalBlob);
            hasVocals = true;
          } catch (vocalErr) {
            const msg = vocalErr instanceof Error ? vocalErr.message : 'Singing vocals could not be generated.';
            setMusicError(`Saved instrumental track — ${msg}`);
          }
        }

        const rendered = await renderMusicScoreToWav(score, vocalBuffer);
        await saveAudioBlob(trackId, rendered.wavBlob);
        const objectUrl = trackObjectUrl(URL.createObjectURL(rendered.wavBlob));

        const newTrack: MusicTrackRecord = {
          id: trackId,
          title: score.title,
          prompt: params.prompt,
          moods: params.moods.length > 0 ? params.moods : [score.mood],
          genre: score.genre,
          keySignature: score.keySignature,
          bpm: score.bpm,
          durationSec: rendered.durationSec,
          leadInstrument: score.leadInstrument,
          ambience: score.ambience,
          summary: score.summary,
          createdAt: new Date().toISOString(),
          waveformPeaks: rendered.waveformPeaks,
          score,
          audioUrl: objectUrl,
          hasVocals,
          singerVoice: hasVocals ? params.singerVoice : undefined,
          lyrics: hasVocals ? score.lyrics : undefined,
        };

        setMusicTracks((prev) => {
          const next = [newTrack, ...prev];
          saveMusicMeta(next);
          return next;
        });
        setActiveMusicId(trackId);
        setMusicTime(0);

        const audio = musicAudioEl.current;
        if (audio) {
          pauseAllOther('music');
          audio.src = objectUrl;
          audio.loop = musicLoop;
          audio.currentTime = 0;
          audio.play().catch(() => {});
        }
      } catch (err) {
        setMusicError(friendlyErrorMessage(err, 'Unable to generate music track.'));
      } finally {
        setIsGeneratingMusic(false);
      }
    },
    [musicLoop, pauseAllOther, trackObjectUrl]
  );

  const handleToggleMusicPlay = useCallback(
    (track: MusicTrackRecord) => {
      const audio = musicAudioEl.current;
      if (!audio || !track.audioUrl) return;
      if (activeMusicId === track.id && !audio.paused) {
        audio.pause();
        return;
      }
      pauseAllOther('music');
      if (audio.src !== track.audioUrl) {
        audio.src = track.audioUrl;
        audio.currentTime = 0;
        setMusicTime(0);
      }
      audio.loop = musicLoop;
      setActiveMusicId(track.id);
      audio.play().catch(() => {
        setMusicError('Unable to play generated music in this browser.');
      });
    },
    [activeMusicId, musicLoop, pauseAllOther]
  );

  const handleSelectMusicTrack = useCallback((track: MusicTrackRecord) => {
    setActiveMusicId(track.id);
    const audio = musicAudioEl.current;
    if (audio && track.audioUrl && audio.src !== track.audioUrl) {
      audio.pause();
      audio.src = track.audioUrl;
      audio.currentTime = 0;
      setMusicTime(0);
    }
  }, []);

  const handleSeekMusic = useCallback((sec: number) => {
    const audio = musicAudioEl.current;
    if (!audio) return;
    audio.currentTime = sec;
    setMusicTime(sec);
  }, []);

  const handleDownloadMusic = useCallback((track: MusicTrackRecord) => {
    if (!track.audioUrl) return;
    const link = document.createElement('a');
    link.href = track.audioUrl;
    const slug =
      track.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '') || 'cadence-music';
    link.download = `${slug}.wav`;
    document.body.appendChild(link);
    link.click();
    link.remove();
  }, []);

  const handleDeleteMusic = useCallback(
    (trackId: string) => {
      deleteAudioBlob(trackId);
      deleteAudioBlob(`${trackId}-vocal`);
      setMusicTracks((prev) => {
        const next = prev.filter((t) => t.id !== trackId);
        saveMusicMeta(next);
        if (activeMusicId === trackId) {
          musicAudioEl.current?.pause();
          setMusicPlaying(false);
          setMusicTime(0);
          setActiveMusicId(next[0]?.id ?? null);
        }
        return next;
      });
    },
    [activeMusicId]
  );

  const handleReRenderMusicBpm = useCallback(
    async (track: MusicTrackRecord, newBpm: number) => {
      setMusicError(null);
      setIsGeneratingMusic(true);
      try {
        const updatedScore = { ...track.score, bpm: Math.max(55, Math.min(170, Math.round(newBpm))) };
        let vocalBuffer: AudioBuffer | null = null;
        if (track.hasVocals) {
          const savedVocal = await loadAudioBlob(`${track.id}-vocal`);
          if (savedVocal) {
            vocalBuffer = await decodeAudioBlob(savedVocal).catch(() => null);
          }
        }
        const rendered = await renderMusicScoreToWav(updatedScore, vocalBuffer);
        await saveAudioBlob(track.id, rendered.wavBlob);
        const objectUrl = trackObjectUrl(URL.createObjectURL(rendered.wavBlob));

        setMusicTracks((prev) => {
          const next = prev.map((item) =>
            item.id === track.id
              ? {
                  ...item,
                  bpm: updatedScore.bpm,
                  durationSec: rendered.durationSec,
                  waveformPeaks: rendered.waveformPeaks,
                  score: updatedScore,
                  audioUrl: objectUrl,
                }
              : item
          );
          saveMusicMeta(next);
          return next;
        });

        setActiveMusicId(track.id);
        setMusicTime(0);
        const audio = musicAudioEl.current;
        if (audio) {
          pauseAllOther('music');
          audio.src = objectUrl;
          audio.loop = musicLoop;
          audio.currentTime = 0;
          audio.play().catch(() => {});
        }
      } catch (err) {
        setMusicError(err instanceof Error ? err.message : 'Unable to re-render track tempo.');
      } finally {
        setIsGeneratingMusic(false);
      }
    },
    [musicLoop, pauseAllOther, trackObjectUrl]
  );

  const handleCreateAgent = useCallback(() => {
    const newAgent: VoiceAgentConfig = {
      id: `agent-${Date.now()}`,
      name: `Agent ${agents.length + 1}`,
      role: 'Voice Assistant',
      voice: 'Kore',
      language: 'en-US',
      toneStyle: 'Warm, calm, conversational helper with natural pauses.',
      firstGreeting: 'Hi there! How can I help you today?',
      systemPrompt:
        'You are a helpful, concise voice assistant. Reply in 1–3 natural spoken sentences and ask one clear follow-up question when helpful.',
      knowledgeBase: '',
      createdAt: new Date().toISOString(),
    };
    setAgents((prev) => {
      const next = [...prev, newAgent];
      saveAgents(next);
      return next;
    });
    setSelectedAgentId(newAgent.id);
  }, [agents.length]);

  const handleUpdateAgent = useCallback((id: string, patch: Partial<VoiceAgentConfig>) => {
    setAgents((prev) => {
      const next = prev.map((agent) => (agent.id === id ? { ...agent, ...patch } : agent));
      saveAgents(next);
      return next;
    });
  }, []);

  const handleDeleteAgent = useCallback(
    (id: string) => {
      setAgents((prev) => {
        if (prev.length <= 1) return prev;
        const next = prev.filter((agent) => agent.id !== id);
        saveAgents(next);
        if (selectedAgentId === id) {
          setSelectedAgentId(next[0]?.id ?? '');
        }
        return next;
      });
    },
    [selectedAgentId]
  );

  const handlePauseAllGlobalAudio = useCallback(() => {
    refAudioEl.current?.pause();
    takeAudioEl.current?.pause();
    musicAudioEl.current?.pause();
    auditionAudioEl.current?.pause();
  }, []);

  return (
    <div className="flex min-h-screen lg:h-screen lg:overflow-hidden bg-white text-[#0A0A0A]">
      <SidebarNav
        activeView={activeView}
        activeProfile={activeProfile}
        referencePlaying={referencePlaying}
        takeCount={allLibraryTakes.length}
        mobileOpen={mobileNavOpen}
        onCloseMobile={() => setMobileNavOpen(false)}
        onSelectView={setActiveView}
        onToggleReferencePlay={handleToggleReferencePlay}
      />

      <div className="flex flex-1 min-w-0 flex-col min-h-screen lg:min-h-0 lg:h-screen lg:overflow-hidden">
        {/* Minimal top bar matching ElevenLabs workspace header */}
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-[#E4E4E7] bg-white/95 backdrop-blur-sm px-4 sm:px-6 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="flex lg:hidden h-9 w-9 items-center justify-center rounded-lg text-[#0A0A0A] hover:bg-[#F4F4F5] shrink-0 cursor-pointer"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>
            <span className="font-display text-[15px] font-semibold tracking-tight text-[#0A0A0A] whitespace-nowrap truncate">
              {VIEW_TITLES[activeView]}
            </span>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setActiveView(activeView === 'match' ? 'studio' : 'match')}
              className={`${
                activeView === 'match' ? 'inline-flex' : 'inline-flex lg:hidden'
              } h-8 items-center rounded-lg border border-[#E4E4E7] bg-white px-3 text-xs font-medium text-[#0A0A0A] hover:bg-[#F4F4F5] transition-colors whitespace-nowrap shrink-0 cursor-pointer`}
            >
              {activeView === 'match' ? 'Back to Studio' : 'Voice Match'}
            </button>
          </div>
        </header>

        {/* Active View Content */}
        <main
          className={
            activeView === 'studio' ||
            activeView === 'music' ||
            activeView === 'agents' ||
            activeView === 'match'
              ? 'flex flex-1 min-w-0 min-h-0 flex-col lg:overflow-hidden'
              : 'flex-1 min-w-0 min-h-0 overflow-y-auto'
          }
        >
          {activeView === 'studio' && (
            <StudioView
              profile={activeProfile}
              studioMode={studioMode}
              script={script}
              takeTitle={takeTitle}
              settings={settings}
              dialogueSpeakers={dialogueSpeakers}
              dialogueLines={dialogueLines}
              allTakes={allLibraryTakes}
              activePlayingId={libraryPlayingId}
              referencePlaying={referencePlaying}
              referenceTime={referenceTime}
              isGenerating={isGenerating}
              auditioningVoice={auditioningVoice}
              errorMessage={studioError}
              onDismissError={() => setStudioError(null)}
              onChangeStudioMode={setStudioMode}
              onChangeScript={setScript}
              onChangeTitle={setTakeTitle}
              onChangeDialogueSpeakers={setDialogueSpeakers}
              onChangeDialogueLines={setDialogueLines}
              onSelectPreset={handleSelectPreset}
              onUpdateSettings={handleUpdateSettings}
              onResetToReference={handleResetToReference}
              onGenerate={handleGenerate}
              onGenerateDialogue={handleGenerateDialogue}
              onAuditionVoice={handleAuditionVoice}
              onToggleReferencePlay={handleToggleReferencePlay}
              onSeekReference={handleSeekReference}
              onPlayLibraryTake={handlePlayLibraryTake}
              onLoadTake={handleLoadTakeInStudio}
              onDownloadTake={handleDownloadTake}
              onOpenVoiceMatch={() => setActiveView('match')}
              onOpenScriptCoach={() => setActiveView('coach')}
            />
          )}

          {activeView === 'music' && (
            <MusicView
              tracks={musicTracks}
              activeTrackId={activeMusicId}
              isPlaying={musicPlaying}
              currentTime={musicTime}
              loopEnabled={musicLoop}
              isGenerating={isGeneratingMusic}
              errorMessage={musicError}
              onDismissError={() => setMusicError(null)}
              onGenerateMusic={handleGenerateMusic}
              onSelectTrack={handleSelectMusicTrack}
              onTogglePlay={handleToggleMusicPlay}
              onSeek={handleSeekMusic}
              onToggleLoop={() => setMusicLoop((v) => !v)}
              onDownloadTrack={handleDownloadMusic}
              onDeleteTrack={handleDeleteMusic}
              onReRenderTrackBpm={handleReRenderMusicBpm}
            />
          )}

          {activeView === 'agents' && (
            <VoiceAgentsComingSoon
              key="agents-coming-soon"
              ariaLabel="Voice Agents coming soon"
              eyebrow="Voice Agents"
              title="Coming Soon"
              description="Real-time conversational voice agents with natural turn-taking, live emotion control, and your matched studio voices."
              secondaryLabel="Generate Music"
              onBackToStudio={() => setActiveView('studio')}
              onSecondaryAction={() => setActiveView('music')}
            />
          )}

          {activeView === 'transcribe' && (
            <TranscribeView
              onSendToStudio={(text, title) => {
                setScript(text);
                if (title) setTakeTitle(title);
                setActiveView('studio');
              }}
            />
          )}

          {activeView === 'match' && (
            <VoiceAgentsComingSoon
              key="match-coming-soon"
              ariaLabel="Voice Match coming soon"
              eyebrow="Voice Match"
              title="Coming Soon"
              description="Precision acoustic voice cloning and side-by-side delivery matching for pace, pitch register, and studio warmth."
              secondaryLabel="Generate Music"
              onBackToStudio={() => setActiveView('studio')}
              onSecondaryAction={() => setActiveView('music')}
            />
          )}

          {activeView === 'coach' && (
            <ScriptCoachView
              profile={activeProfile}
              initialDraft={script}
              targetWpm={settings.targetWpm}
              onSendToStudio={(adapted) => {
                setScript(adapted);
                setTakeTitle(`${activeProfile.name.split(' ')[0]} — Adapted Script`);
                setActiveView('studio');
              }}
            />
          )}

          {activeView === 'library' && (
            <LibraryView
              takes={allLibraryTakes}
              activePlayingId={libraryPlayingId}
              onPlayTake={handlePlayLibraryTake}
              onLoadTakeInStudio={handleLoadTakeInStudio}
              onCompareTake={(take) => {
                setSelectedTakeId(take.id);
                setActiveView('match');
              }}
              onDownloadTake={handleDownloadTake}
              onDeleteTake={handleDeleteTake}
              onGoToStudio={() => setActiveView('studio')}
            />
          )}
        </main>

        {/* Signature pinned bottom audio player dock (hidden on full-bleed 3D Coming Soon views) */}
        {activeView !== 'agents' && activeView !== 'match' && (
          <PlayerDock
            profile={activeProfile}
            latestTake={activeTake}
            deckMode={deckMode}
            onChangeDeckMode={setDeckMode}
            referencePlaying={referencePlaying}
            referenceTime={referenceTime}
            takePlaying={takePlaying}
            takeTime={takeTime}
            playbackRate={settings.playbackRate}
            exportingFormat={exportingFormat}
            onChangePlaybackRate={(rate) => handleUpdateSettings({ playbackRate: rate }, false)}
            onToggleReferencePlay={handleToggleReferencePlay}
            onSeekReference={handleSeekReference}
            onToggleTakePlay={handleToggleTakePlay}
            onSeekTake={handleSeekTake}
            onDownloadTake={handleDownloadTake}
            onDownloadReference={handleDownloadReference}
          />
        )}
      </div>
    </div>
  );
}
