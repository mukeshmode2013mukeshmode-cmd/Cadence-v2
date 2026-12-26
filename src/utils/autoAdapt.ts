import type { DialogueLine, DialogueSpeaker, SentenceDeliveryPlan, VoiceId } from '../types';

const EMOTION_LABELS: Record<SentenceDeliveryPlan['emotion'], string> = {
  neutral: 'Clear',
  curious: 'Curious',
  emphatic: 'Emphatic',
  warm: 'Warm',
  reflective: 'Reflective',
  excited: 'Energetic',
  calm: 'Calm',
  urgent: 'Brisk',
};

export function getEmotionLabel(emotion: SentenceDeliveryPlan['emotion']): string {
  return EMOTION_LABELS[emotion] ?? 'Clear';
}

export function splitIntoSentences(text: string): string[] {
  const normalized = text
    .replace(/\[pause\s+\d+(?:\.\d+)?s?\]/gi, ' ')
    .replace(/<breath>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!normalized) return [];

  const matches = normalized.match(/[^.!?]+(?:[.!?]+|$)/g);
  if (!matches) return [normalized];
  return matches.map((s) => s.trim()).filter((s) => s.length > 0);
}

/**
 * Deterministically infers emotion, pacing multiplier, pause duration, and a
 * concise spoken-delivery hint for every sentence in a script.
 */
export function buildSentenceDeliveryPlans(
  script: string,
  options: {
    basePauseSec?: number;
    energy?: number;
    pitchExpressiveness?: number;
  } = {}
): SentenceDeliveryPlan[] {
  const sentences = splitIntoSentences(script);
  const basePause = Math.max(0.18, Math.min(0.85, options.basePauseSec ?? 0.36));
  const energyNorm = Math.max(0, Math.min(1, (options.energy ?? 55) / 100));
  const pitchNorm = Math.max(0, Math.min(1, (options.pitchExpressiveness ?? 55) / 100));

  return sentences.map((sentence, index) => {
    const lower = sentence.toLowerCase();
    const wordCount = sentence.split(/\s+/).filter(Boolean).length;
    const isLast = index === sentences.length - 1;

    let emotion: SentenceDeliveryPlan['emotion'] = 'neutral';
    let speedMultiplier = 1.0;
    let pauseFactor = 1.0;
    let styleHint = 'Deliver with natural conversational clarity and steady forward rhythm.';

    if (sentence.endsWith('?')) {
      emotion = 'curious';
      speedMultiplier = 0.98;
      pauseFactor = 1.25;
      styleHint = 'Lift slightly at the end with genuine curiosity and leave a thoughtful beat after asking.';
    } else if (sentence.endsWith('!')) {
      emotion = 'excited';
      speedMultiplier = 1.06 + energyNorm * 0.06;
      pauseFactor = 1.15;
      styleHint = 'Speak with bright, uplifting energy and crisp emphasis on the key phrase.';
    } else if (/\b(imagine|picture|remember|notice|feel|welcome|thank|thanks|together|love|warm|friend)\b/.test(lower)) {
      emotion = 'warm';
      speedMultiplier = 0.96;
      pauseFactor = 1.1;
      styleHint = 'Use a warm, inviting tone that draws the listener in comfortably.';
    } else if (/\b(but|however|yet|instead|never|critical|warning|danger|secret|surprising|actually|turns out)\b/.test(lower)) {
      emotion = 'emphatic';
      speedMultiplier = 0.95;
      pauseFactor = 1.2;
      styleHint = 'Give deliberate weight to the contrast word and articulate each syllable cleanly.';
    } else if (/\b(finally|ultimately|meanwhile|quiet|silence|slowly|over time|years later|you've just)\b/.test(lower) || isLast) {
      emotion = 'reflective';
      speedMultiplier = 0.93;
      pauseFactor = isLast ? 0.6 : 1.3;
      styleHint = 'Ease back slightly into a grounded, resonant landing that lets the takeaway settle.';
    } else if (/\b(fast|quick|now|immediately|suddenly|break|crash|boom|race|rush)\b/.test(lower) || wordCount <= 5) {
      emotion = 'urgent';
      speedMultiplier = 1.07;
      pauseFactor = 0.85;
      styleHint = 'Keep momentum brisk and punchy with tight articulation.';
    } else if (wordCount >= 22) {
      emotion = 'calm';
      speedMultiplier = 0.97;
      pauseFactor = 1.15;
      styleHint = 'Pace evenly with relaxed phrasing and crisp micro-breaths at commas.';
    }

    const scaledSpeed = Number(
      Math.max(0.86, Math.min(1.18, speedMultiplier + (energyNorm - 0.5) * 0.08)).toFixed(2)
    );
    const pauseAfterSec = Number(
      Math.max(0.15, Math.min(1.2, basePause * pauseFactor)).toFixed(2)
    );
    const pitchNote =
      pitchNorm >= 0.7
        ? 'Use expressive melodic pitch contrast.'
        : pitchNorm <= 0.3
          ? 'Keep intonation calm and measured.'
          : 'Maintain natural, balanced intonation.';

    return {
      index,
      text: sentence,
      emotion,
      speedMultiplier: scaledSpeed,
      pauseAfterSec,
      styleHint: `${styleHint} ${pitchNote}`,
    };
  });
}

export function buildAutoStyleDirective(
  plans: SentenceDeliveryPlan[],
  targetWpm: number,
  energy: number,
  pitchExpressiveness: number
): string {
  const safeWpm = Math.round(Math.max(120, Math.min(240, targetWpm || 180)));
  const energyLabel = energy >= 70 ? 'energetic and vibrant' : energy <= 30 ? 'calm and understated' : 'engaged and natural';
  const pitchLabel =
    pitchExpressiveness >= 70
      ? 'rich expressive pitch movement'
      : pitchExpressiveness <= 30
        ? 'steady measured pitch'
        : 'balanced natural pitch lift';

  const summary = plans
    .slice(0, 6)
    .map((p, i) => `Sentence ${i + 1} (${p.emotion}, ~${p.speedMultiplier}x): ${p.styleHint}`)
    .join(' ');

  return `Deliver at roughly ${safeWpm} words per minute with an ${energyLabel} tone and ${pitchLabel}. Automatically adapt emotion, emphasis, and phrasing per sentence. ${summary}`.slice(
    0,
    1150
  );
}

const DEFAULT_VOICE_CYCLE: VoiceId[] = ['Charon', 'Kore', 'Fenrir', 'Puck', 'Zephyr'];

/**
 * Parses raw "Speaker: line" transcript text into structured dialogue speakers and turns.
 */
export function parseDialogueScript(
  rawText: string,
  existingSpeakers: DialogueSpeaker[] = []
): { speakers: DialogueSpeaker[]; lines: DialogueLine[] } {
  const speakers: DialogueSpeaker[] = [...existingSpeakers];
  const byName = new Map<string, DialogueSpeaker>();
  speakers.forEach((s) => byName.set(s.name.toLowerCase(), s));

  const lines: DialogueLine[] = [];
  const rawLines = rawText
    .split(/\r?\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (const row of rawLines) {
    const colonIdx = row.indexOf(':');
    let speaker: DialogueSpeaker;
    let text = row;

    if (colonIdx > 0 && colonIdx <= 24) {
      const candidateName = row.slice(0, colonIdx).trim();
      const rest = row.slice(colonIdx + 1).trim();
      if (candidateName && rest && /^[A-Za-z0-9 _-]+$/.test(candidateName)) {
        const key = candidateName.toLowerCase();
        const found = byName.get(key);
        if (found) {
          speaker = found;
        } else {
          const nextVoice =
            DEFAULT_VOICE_CYCLE[speakers.length % DEFAULT_VOICE_CYCLE.length] ?? 'Charon';
          speaker = {
            id: `spk-${speakers.length + 1}-${key.replace(/[^a-z0-9]+/g, '')}`,
            name: candidateName,
            voice: nextVoice,
          };
          speakers.push(speaker);
          byName.set(key, speaker);
        }
        text = rest;
      } else {
        speaker = speakers[0] ?? { id: 'spk-1', name: 'Host', voice: 'Charon' };
        if (speakers.length === 0) {
          speakers.push(speaker);
          byName.set(speaker.name.toLowerCase(), speaker);
        }
      }
    } else {
      speaker = speakers[lines.length % Math.max(1, speakers.length)] ?? {
        id: 'spk-1',
        name: 'Host',
        voice: 'Charon',
      };
      if (speakers.length === 0) {
        speakers.push(speaker);
        byName.set(speaker.name.toLowerCase(), speaker);
      }
    }

    lines.push({
      id: `line-${Date.now()}-${lines.length}`,
      speakerId: speaker.id,
      text,
    });
  }

  return { speakers: speakers.slice(0, 4), lines };
}

export function toAudioFilename(title: string, ext: 'wav' | 'mp3'): string {
  const cleaned = (title || 'cadence-take')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return `${cleaned || 'cadence-take'}.${ext}`;
}
