import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  Loader2,
  Mic,
  Phone,
  PhoneOff,
  Plus,
  Send,
  Square,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { AgentChatMessage, VoiceAgentConfig, VoiceId } from '../types';
import { VOICE_CATALOG } from '../data/presets';
import { blobToBase64 } from '../utils/audioMastering';
import { readJsonSafely } from '../utils/http';
import { base64ToWavBlob } from '../utils/wavUtils';

interface VoiceAgentsViewProps {
  agents: VoiceAgentConfig[];
  selectedAgentId: string;
  onSelectAgent: (id: string) => void;
  onCreateAgent: () => void;
  onUpdateAgent: (id: string, patch: Partial<VoiceAgentConfig>) => void;
  onDeleteAgent: (id: string) => void;
  onPauseGlobalAudio: () => void;
}

type CallState = 'idle' | 'listening' | 'transcribing' | 'thinking' | 'speaking';

export function VoiceAgentsView({
  agents,
  selectedAgentId,
  onSelectAgent,
  onCreateAgent,
  onUpdateAgent,
  onDeleteAgent,
  onPauseGlobalAudio,
}: VoiceAgentsViewProps) {
  const activeAgent = agents.find((a) => a.id === selectedAgentId) ?? agents[0];

  const [inCall, setInCall] = useState(false);
  const [callState, setCallState] = useState<CallState>('idle');
  const [muted, setMuted] = useState(false);
  const [messages, setMessages] = useState<AgentChatMessage[]>([]);
  const [draftText, setDraftText] = useState('');
  const [agentError, setAgentError] = useState<string | null>(null);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [testingVoice, setTestingVoice] = useState(false);

  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const urlsRef = useRef<string[]>([]);

  useEffect(() => {
    const audio = new Audio();
    audioElRef.current = audio;
    const onEnded = () => setCallState((prev) => (prev === 'speaking' ? 'idle' : prev));
    const onPause = () => setCallState((prev) => (prev === 'speaking' ? 'idle' : prev));
    const onError = () => {
      setCallState((prev) => (prev === 'speaking' ? 'idle' : prev));
      setAgentError('Voice audio could not be played in this browser. Tap Replay or try again.');
    };
    audio.addEventListener('ended', onEnded);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('error', onError);
    return () => {
      audio.pause();
      audio.removeEventListener('ended', onEnded);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('error', onError);
      urlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    };
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, callState]);

  // Reset transcript cleanly when switching agents
  useEffect(() => {
    audioElRef.current?.pause();
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    setInCall(false);
    setCallState('idle');
    setMessages([]);
    setAgentError(null);
  }, [activeAgent?.id]);

  const stopPlayback = () => {
    audioElRef.current?.pause();
    setCallState((prev) => (prev === 'speaking' ? 'idle' : prev));
  };

  const synthesizeAndPlay = async (text: string, agent: VoiceAgentConfig): Promise<string | undefined> => {
    const ttsRes = await fetch('/api/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        voice: agent.voice,
        engine: 'fast',
        styleDirective: agent.toneStyle || 'Speak naturally and warmly like a live phone assistant.',
        language: agent.language || 'en-US',
      }),
    });
    const ttsData = await readJsonSafely<{ audioBase64?: string; mimeType?: string }>(
      ttsRes,
      'Voice playback failed.'
    );
    if (typeof ttsData.audioBase64 !== 'string' || !ttsData.audioBase64) {
      throw new Error('Voice synthesis returned no playable audio.');
    }
    const blob = base64ToWavBlob(ttsData.audioBase64, ttsData.mimeType || 'audio/wav');
    const url = URL.createObjectURL(blob);
    urlsRef.current.push(url);

    if (!muted && audioElRef.current) {
      onPauseGlobalAudio();
      audioElRef.current.src = url;
      setCallState('speaking');
      await audioElRef.current.play().catch(() => {
        setCallState('idle');
        setAgentError('Audio ready — tap Replay on the message to listen.');
      });
    } else {
      setCallState('idle');
    }
    return url;
  };

  const playUrl = (url?: string) => {
    if (!url || !audioElRef.current) return;
    setAgentError(null);
    onPauseGlobalAudio();
    audioElRef.current.src = url;
    audioElRef.current.currentTime = 0;
    setCallState('speaking');
    audioElRef.current.play().catch(() => {
      setCallState('idle');
      setAgentError('Unable to play audio in this browser.');
    });
  };

  const handleStartCall = async () => {
    if (!activeAgent) return;
    setAgentError(null);
    onPauseGlobalAudio();
    setInCall(true);
    setMessages([]);
    const greeting = activeAgent.firstGreeting.trim() || `Hi, I am ${activeAgent.name}. How can I help you?`;
    const msgId = `msg-${Date.now()}`;
    const initialMsg: AgentChatMessage = {
      id: msgId,
      role: 'model',
      text: greeting,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
    setMessages([initialMsg]);
    if (!muted) {
      try {
        setCallState('thinking');
        const audioUrl = await synthesizeAndPlay(greeting, activeAgent);
        setMessages((prev) => prev.map((m) => (m.id === msgId ? { ...m, audioUrl } : m)));
      } catch (err) {
        setCallState('idle');
        setAgentError(err instanceof Error ? err.message : 'Unable to speak greeting.');
      }
    }
  };

  const handleEndCall = () => {
    stopPlayback();
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setInCall(false);
    setCallState('idle');
  };

  const sendUserMessage = async (text: string) => {
    const clean = text.trim();
    if (!clean || !activeAgent) return;
    setAgentError(null);
    if (!inCall) setInCall(true);

    const userMsg: AgentChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      text: clean,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    setDraftText('');
    setCallState('thinking');

    try {
      const chatRes = await fetch('/api/agents/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agent: activeAgent,
          messages: nextHistory.map((m) => ({ role: m.role, text: m.text })),
        }),
      });
      const chatData = await readJsonSafely<{ reply?: string; latencyMs?: number }>(
        chatRes,
        'Agent failed to respond.'
      );

      const replyId = `model-${Date.now()}`;
      const replyMsg: AgentChatMessage = {
        id: replyId,
        role: 'model',
        text: String(chatData.reply || '').trim(),
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        latencyMs: typeof chatData.latencyMs === 'number' ? chatData.latencyMs : undefined,
      };
      setMessages((prev) => [...prev, replyMsg]);

      if (!muted) {
        const audioUrl = await synthesizeAndPlay(replyMsg.text, activeAgent);
        setMessages((prev) => prev.map((m) => (m.id === replyId ? { ...m, audioUrl } : m)));
      } else {
        setCallState('idle');
      }
    } catch (err) {
      setCallState('idle');
      setAgentError(err instanceof Error ? err.message : 'Unable to reach voice agent.');
    }
  };

  const handleToggleMic = async () => {
    if (callState === 'listening') {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
      return;
    }

    setAgentError(null);
    stopPlayback();
    if (!inCall) setInCall(true);
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        throw new Error('Microphone recording is not supported in this browser.');
      }
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        if (timerRef.current !== null) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 800) {
          setCallState('idle');
          setAgentError('Recording was too short. Hold or speak for at least a second.');
          return;
        }
        setCallState('transcribing');
        try {
          const audioBase64 = await blobToBase64(blob);
          const trRes = await fetch('/api/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              audioBase64,
              mimeType: blob.type || 'audio/webm',
              fileName: 'agent-turn.webm',
            }),
          });
          const trData = await readJsonSafely<{ transcript?: string }>(
            trRes,
            'Could not transcribe voice input.'
          );
          const spokenText = String(trData.transcript || '').trim();
          if (!spokenText) {
            setCallState('idle');
            setAgentError('No speech detected. Try speaking closer to your microphone or type below.');
            return;
          }
          await sendUserMessage(spokenText);
        } catch (err) {
          setCallState('idle');
          setAgentError(err instanceof Error ? err.message : 'Microphone transcription failed.');
        }
      };
      recorderRef.current = recorder;
      recorder.start();
      setCallState('listening');
      setRecordSeconds(0);
      timerRef.current = window.setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    } catch {
      setCallState('idle');
      setAgentError('Microphone access was unavailable or denied. You can type a message below to test the agent.');
    }
  };

  const handleTestVoice = async () => {
    if (!activeAgent) return;
    setAgentError(null);
    setTestingVoice(true);
    try {
      await synthesizeAndPlay(
        activeAgent.firstGreeting.trim() || `Hi, I am ${activeAgent.name}.`,
        activeAgent
      );
    } catch (err) {
      setAgentError(err instanceof Error ? err.message : 'Voice test failed.');
    } finally {
      setTestingVoice(false);
    }
  };

  const statusLabel: Record<CallState, string> = {
    idle: inCall ? 'On call · Ready' : 'Ready to test',
    listening: `Listening (${recordSeconds}s)...`,
    transcribing: 'Transcribing speech...',
    thinking: 'Thinking...',
    speaking: 'Speaking...',
  };

  if (!activeAgent) return null;

  return (
    <div className="lg:h-full grid grid-cols-1 lg:grid-cols-[236px_1fr_380px] min-h-0">
      {/* Left Agent Directory */}
      <aside className="border-b lg:border-b-0 lg:border-r border-[#E4E4E7] bg-[#FAFAFA]/70 flex flex-col min-h-0">
        <div className="flex items-center justify-between px-4 py-3.5 border-b border-[#E4E4E7] shrink-0">
          <span className="text-xs font-semibold text-[#0A0A0A]">Agents ({agents.length})</span>
          <button
            type="button"
            onClick={onCreateAgent}
            className="inline-flex h-7 items-center gap-1 rounded-md bg-[#0A0A0A] px-2.5 text-xs font-medium text-white hover:bg-[#27272A] cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            New
          </button>
        </div>

        <div className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-y-auto p-2.5">
          {agents.map((agent) => {
            const selected = agent.id === activeAgent.id;
            return (
              <button
                key={agent.id}
                type="button"
                onClick={() => onSelectAgent(agent.id)}
                className={`flex flex-col items-start text-left rounded-lg px-3 py-2.5 min-w-[160px] lg:min-w-0 lg:w-full transition-colors cursor-pointer ${
                  selected
                    ? 'bg-[#EAEAEF] text-[#0A0A0A]'
                    : 'text-[#52525B] hover:bg-[#EFEFF2] hover:text-[#0A0A0A]'
                }`}
              >
                <span className="text-[13.5px] font-medium truncate w-full">{agent.name}</span>
                <span className="text-[11px] text-[#71717A] truncate w-full">
                  {agent.role || 'Voice Assistant'} · {agent.voice}
                </span>
              </button>
            );
          })}
        </div>
      </aside>

      {/* Center Agent Builder */}
      <section className="flex flex-col min-w-0 min-h-0 px-4 sm:px-7 py-6 space-y-5 lg:overflow-y-auto">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E4E4E7] pb-4">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-[#0A0A0A]">
              {activeAgent.name || 'Untitled Agent'}
            </h1>
            <p className="mt-0.5 text-xs text-[#71717A]">
              Configure persona, voice, instructions, and facts — then test it live in the call simulator.
            </p>
          </div>
          {agents.length > 1 && (
            <button
              type="button"
              onClick={() => onDeleteAgent(activeAgent.id)}
              aria-label={`Delete agent ${activeAgent.name}`}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-white px-2.5 text-xs font-medium text-[#52525B] hover:border-[#FECACA] hover:bg-[#FEF2F2] hover:text-[#DC2626] transition-colors cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Delete
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label htmlFor="agent-name-input" className="text-xs font-medium text-[#0A0A0A]">
              Agent Name
            </label>
            <input
              id="agent-name-input"
              type="text"
              value={activeAgent.name}
              onChange={(e) => onUpdateAgent(activeAgent.id, { name: e.target.value })}
              className="h-9 w-full rounded-lg border border-[#E4E4E7] bg-white px-3 text-sm text-[#0A0A0A] focus:border-[#0A0A0A] focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label htmlFor="agent-role-input" className="text-xs font-medium text-[#0A0A0A]">
              Role / Title
            </label>
            <input
              id="agent-role-input"
              type="text"
              value={activeAgent.role}
              onChange={(e) => onUpdateAgent(activeAgent.id, { role: e.target.value })}
              placeholder="e.g. Support Specialist"
              className="h-9 w-full rounded-lg border border-[#E4E4E7] bg-white px-3 text-sm text-[#0A0A0A] focus:border-[#0A0A0A] focus:outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-3 items-end">
          <div className="space-y-1.5">
            <label htmlFor="agent-voice-select" className="text-xs font-medium text-[#0A0A0A]">
              Speaking Voice
            </label>
            <div className="relative">
              <select
                id="agent-voice-select"
                value={activeAgent.voice}
                onChange={(e) => onUpdateAgent(activeAgent.id, { voice: e.target.value as VoiceId })}
                className="h-9 w-full appearance-none rounded-lg border border-[#E4E4E7] bg-white pl-3 pr-8 text-sm text-[#0A0A0A] focus:border-[#0A0A0A] focus:outline-none cursor-pointer"
              >
                {VOICE_CATALOG.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} — {v.register}
                  </option>
                ))}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#71717A]"
                aria-hidden="true"
              />
            </div>
          </div>

          <button
            type="button"
            disabled={testingVoice}
            onClick={handleTestVoice}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-white px-3.5 text-xs font-medium text-[#0A0A0A] hover:bg-[#F4F4F5] disabled:opacity-50 cursor-pointer"
          >
            {testingVoice ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Test voice
          </button>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="agent-greeting-input" className="text-xs font-medium text-[#0A0A0A]">
            First Greeting
          </label>
          <input
            id="agent-greeting-input"
            type="text"
            value={activeAgent.firstGreeting}
            onChange={(e) => onUpdateAgent(activeAgent.id, { firstGreeting: e.target.value })}
            className="h-9 w-full rounded-lg border border-[#E4E4E7] bg-white px-3 text-sm text-[#0A0A0A] focus:border-[#0A0A0A] focus:outline-none"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="agent-prompt-textarea" className="text-xs font-medium text-[#0A0A0A]">
            System Instructions
          </label>
          <textarea
            id="agent-prompt-textarea"
            rows={4}
            value={activeAgent.systemPrompt}
            onChange={(e) => onUpdateAgent(activeAgent.id, { systemPrompt: e.target.value })}
            className="w-full resize-none rounded-lg border border-[#E4E4E7] bg-white p-3 text-sm leading-relaxed text-[#0A0A0A] focus:border-[#0A0A0A] focus:outline-none"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="agent-kb-textarea" className="text-xs font-medium text-[#0A0A0A]">
            Knowledge &amp; Facts (optional)
          </label>
          <textarea
            id="agent-kb-textarea"
            rows={3}
            value={activeAgent.knowledgeBase}
            onChange={(e) => onUpdateAgent(activeAgent.id, { knowledgeBase: e.target.value })}
            placeholder="Hours, pricing, policies, product details, FAQs..."
            className="w-full resize-none rounded-lg border border-[#E4E4E7] bg-white p-3 text-sm leading-relaxed text-[#0A0A0A] placeholder:text-[#A1A1AA] focus:border-[#0A0A0A] focus:outline-none"
          />
        </div>

        <div className="space-y-1.5">
          <label htmlFor="agent-tone-input" className="text-xs font-medium text-[#0A0A0A]">
            Vocal Tone &amp; Pacing
          </label>
          <input
            id="agent-tone-input"
            type="text"
            value={activeAgent.toneStyle}
            onChange={(e) => onUpdateAgent(activeAgent.id, { toneStyle: e.target.value })}
            className="h-9 w-full rounded-lg border border-[#E4E4E7] bg-white px-3 text-sm text-[#0A0A0A] focus:border-[#0A0A0A] focus:outline-none"
          />
        </div>
      </section>

      {/* Right Live Test Call Simulator */}
      <aside className="border-t lg:border-t-0 lg:border-l border-[#E4E4E7] bg-[#FAFAFA] flex flex-col min-h-[480px] lg:min-h-0">
        <div className="flex items-center justify-between gap-2 border-b border-[#E4E4E7] bg-white px-4 py-3 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full shrink-0 ${
                  callState === 'listening'
                    ? 'bg-[#DC2626] animate-pulse'
                    : callState === 'speaking'
                      ? 'bg-[#16A34A] animate-pulse'
                      : callState === 'thinking' || callState === 'transcribing'
                        ? 'bg-[#D97706] animate-pulse'
                        : inCall
                          ? 'bg-[#16A34A]'
                          : 'bg-[#A1A1AA]'
                }`}
              />
              <span className="text-sm font-semibold text-[#0A0A0A] truncate">
                Test {activeAgent.name}
              </span>
            </div>
            <p className="text-[11px] text-[#71717A] pl-4">{statusLabel[callState]}</p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setMuted((m) => !m);
                if (!muted) stopPlayback();
              }}
              aria-label={muted ? 'Unmute agent voice' : 'Mute agent voice'}
              title={muted ? 'Unmute voice' : 'Mute voice'}
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#E4E4E7] bg-white text-[#52525B] hover:text-[#0A0A0A] cursor-pointer"
            >
              {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
            </button>

            {!inCall ? (
              <button
                type="button"
                onClick={handleStartCall}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#0A0A0A] px-3 text-xs font-medium text-white hover:bg-[#27272A] cursor-pointer"
              >
                <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                Start call
              </button>
            ) : (
              <button
                type="button"
                onClick={handleEndCall}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#DC2626] px-3 text-xs font-medium text-white hover:bg-[#B91C1C] cursor-pointer"
              >
                <PhoneOff className="h-3.5 w-3.5" aria-hidden="true" />
                End
              </button>
            )}
          </div>
        </div>

        {agentError && (
          <div
            role="alert"
            className="mx-3 mt-3 flex items-start gap-2 rounded-lg border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]"
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0 mt-0.5 text-[#DC2626]" aria-hidden="true" />
            <span>{agentError}</span>
          </div>
        )}

        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3 min-h-0">
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center px-4">
              <div className="flex h-12 w-12 items-center justify-center rounded-full border border-[#E4E4E7] bg-white mb-3">
                <Phone className="h-5 w-5 text-[#0A0A0A]" aria-hidden="true" />
              </div>
              <p className="text-sm font-medium text-[#0A0A0A]">Live Voice Call Simulator</p>
              <p className="mt-1 text-xs text-[#71717A] max-w-[260px]">
                Click <strong>Start call</strong> to hear {activeAgent.name}&apos;s greeting, then talk using your mic or type a question below.
              </p>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[88%] rounded-xl px-3.5 py-2.5 text-[13.5px] leading-relaxed ${
                    msg.role === 'user'
                      ? 'bg-[#0A0A0A] text-white'
                      : 'border border-[#E4E4E7] bg-white text-[#0A0A0A]'
                  }`}
                >
                  {msg.text}
                </div>
                <div className="mt-1 flex items-center gap-2 text-[10px] font-mono text-[#71717A] px-1">
                  <span>{msg.role === 'user' ? 'You' : activeAgent.name}</span>
                  <span>{msg.timestamp}</span>
                  {typeof msg.latencyMs === 'number' && <span>{msg.latencyMs}ms</span>}
                  {msg.role === 'model' && msg.audioUrl && (
                    <button
                      type="button"
                      onClick={() => playUrl(msg.audioUrl)}
                      className="inline-flex items-center gap-1 text-[#0A0A0A] hover:underline cursor-pointer"
                    >
                      <Volume2 className="h-3 w-3" aria-hidden="true" />
                      Replay
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
          {(callState === 'thinking' || callState === 'transcribing') && (
            <div className="flex items-center gap-2 text-xs text-[#71717A] px-1">
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>{statusLabel[callState]}</span>
            </div>
          )}
          <div ref={messagesEndRef} />
        </div>

        {/* Input Controls */}
        <div className="border-t border-[#E4E4E7] bg-white p-3 shrink-0 space-y-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={callState === 'thinking' || callState === 'transcribing'}
              onClick={handleToggleMic}
              aria-label={callState === 'listening' ? 'Stop speaking' : 'Speak to agent'}
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors cursor-pointer disabled:opacity-45 ${
                callState === 'listening'
                  ? 'bg-[#DC2626] text-white hover:bg-[#B91C1C]'
                  : 'border border-[#E4E4E7] bg-white text-[#0A0A0A] hover:bg-[#F4F4F5]'
              }`}
            >
              {callState === 'listening' ? (
                <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              ) : (
                <Mic className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            <form
              className="flex flex-1 items-center gap-2 min-w-0"
              onSubmit={(e) => {
                e.preventDefault();
                sendUserMessage(draftText);
              }}
            >
              <input
                type="text"
                aria-label="Message the voice agent"
                value={draftText}
                onChange={(e) => setDraftText(e.target.value)}
                disabled={callState === 'thinking' || callState === 'transcribing' || callState === 'listening'}
                placeholder="Ask or reply to agent..."
                className="h-9 flex-1 min-w-0 rounded-lg border border-[#E4E4E7] bg-[#FAFAFA] px-3 text-sm text-[#0A0A0A] placeholder:text-[#A1A1AA] focus:border-[#0A0A0A] focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                disabled={!draftText.trim() || callState === 'thinking' || callState === 'transcribing'}
                aria-label="Send message to agent"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#0A0A0A] text-white hover:bg-[#27272A] disabled:opacity-35 cursor-pointer"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </form>
          </div>
        </div>
      </aside>
    </div>
  );
}
