import { useRef, useState, type ChangeEvent } from 'react';
import {
  AudioLines,
  FileAudio,
  Headset,
  Music,
  SlidersHorizontal,
  PenLine,
  History,
  Play,
  Pause,
  X,
  Upload,
  RotateCcw,
} from 'lucide-react';
import type { ActiveView, VoiceProfile } from '../types';

const CUSTOM_LOGO_STORAGE_KEY = 'cadence.customLogo.v1';
const MAX_LOGO_BYTES = 2 * 1024 * 1024;

function loadStoredLogo(): string | null {
  try {
    const raw = window.localStorage.getItem(CUSTOM_LOGO_STORAGE_KEY);
    if (!raw) return null;
    if (/^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml|x-icon);base64,/i.test(raw)) {
      return raw;
    }
    return null;
  } catch {
    return null;
  }
}

interface SidebarNavProps {
  activeView: ActiveView;
  activeProfile: VoiceProfile;
  referencePlaying: boolean;
  takeCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSelectView: (view: ActiveView) => void;
  onToggleReferencePlay: () => void;
}

const PRIMARY_ITEMS: Array<{
  id: ActiveView;
  label: string;
  icon: typeof AudioLines;
}> = [
  { id: 'studio', label: 'Text to Speech', icon: AudioLines },
  { id: 'agents', label: 'Voice Agents', icon: Headset },
  { id: 'music', label: 'Generate Music', icon: Music },
  { id: 'transcribe', label: 'Speech to Text', icon: FileAudio },
  { id: 'match', label: 'Voice Match', icon: SlidersHorizontal },
];

const WORKSPACE_ITEMS: Array<{
  id: ActiveView;
  label: string;
  icon: typeof PenLine;
}> = [
  { id: 'coach', label: 'Script Coach', icon: PenLine },
  { id: 'library', label: 'History', icon: History },
];

export function SidebarNav({
  activeView,
  activeProfile,
  referencePlaying,
  takeCount,
  mobileOpen,
  onCloseMobile,
  onSelectView,
  onToggleReferencePlay,
}: SidebarNavProps) {
  const [customLogo, setCustomLogo] = useState<string | null>(() => loadStoredLogo());
  const [logoError, setLogoError] = useState<string | null>(null);
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  const handleNav = (view: ActiveView) => {
    onSelectView(view);
    onCloseMobile();
  };

  const handleLogoUpload = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setLogoError(null);
    if (!file.type.startsWith('image/')) {
      setLogoError('Choose an image file.');
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      setLogoError('Max logo size is 2 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!/^data:image\/(?:png|jpeg|jpg|webp|gif|svg\+xml|x-icon);base64,/i.test(result)) {
        setLogoError('Unsupported image format.');
        return;
      }
      setCustomLogo(result);
      try {
        window.localStorage.setItem(CUSTOM_LOGO_STORAGE_KEY, result);
      } catch {
        setLogoError('Saved for this session.');
      }
    };
    reader.onerror = () => setLogoError('Could not read file.');
    reader.readAsDataURL(file);
  };

  const handleResetLogo = () => {
    setCustomLogo(null);
    setLogoError(null);
    try {
      window.localStorage.removeItem(CUSTOM_LOGO_STORAGE_KEY);
    } catch {
      // Ignore storage errors
    }
  };

  const navContent = (
    <div className="flex h-full flex-col bg-[#F8F8F9] border-r border-[#E4E4E7] select-none">
      {/* Brand Header */}
      <div className="shrink-0 px-4 pt-3 pb-2">
        <div className="flex h-9 items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <input
              ref={logoInputRef}
              type="file"
              accept="image/*"
              onChange={handleLogoUpload}
              className="hidden"
              aria-label="Upload custom brand logo"
            />
            <button
              type="button"
              onClick={() => logoInputRef.current?.click()}
              title="Click to upload a different logo"
              aria-label="Upload your custom logo"
              className="group relative flex h-8.5 w-8.5 shrink-0 items-center justify-center overflow-hidden rounded-[9px] bg-[#0A0D14] shadow-xs ring-1 ring-black/10 hover:ring-[#6366F1]/70 transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2"
            >
              <img
                src={customLogo || '/cadence-logo.png?v=2'}
                alt="Cadence logo"
                className={customLogo ? 'h-full w-full object-contain p-0.5' : 'h-full w-full object-cover'}
              />
              <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/55 text-white opacity-0 group-hover:opacity-100 transition-opacity">
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            </button>

            <button
              type="button"
              onClick={() => handleNav('studio')}
              className="font-display text-[17px] font-semibold tracking-tight text-[#0A0A0A] whitespace-nowrap truncate cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-4 rounded"
            >
              Cadence
            </button>

            {customLogo && (
              <button
                type="button"
                onClick={handleResetLogo}
                title="Reset to default logo"
                aria-label="Reset to default logo"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[#71717A] hover:bg-[#ECECED] hover:text-[#0A0A0A] cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="flex lg:hidden h-8 w-8 items-center justify-center rounded-md text-[#52525B] hover:bg-[#ECECED] hover:text-[#0A0A0A] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        {logoError && (
          <p className="mt-1 text-[11px] text-[#DC2626] truncate">{logoError}</p>
        )}
      </div>

      {/* Navigation Sections */}
      <nav aria-label="Workspace navigation" className="flex-1 overflow-y-auto px-3 py-3 space-y-6">
        <div className="space-y-1">
          <div className="px-2.5 pb-1 text-[11px] font-medium text-[#71717A]">
            Playground
          </div>
          {PRIMARY_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => handleNav(item.id)}
                className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13.5px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#EAEAEF] text-[#0A0A0A]'
                    : 'text-[#52525B] hover:bg-[#EFEFF2] hover:text-[#0A0A0A]'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 ${active ? 'text-[#0A0A0A]' : 'text-[#71717A]'}`}
                  strokeWidth={active ? 2 : 1.75}
                  aria-hidden="true"
                />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>

        <div className="space-y-1">
          <div className="px-2.5 pb-1 text-[11px] font-medium text-[#71717A]">
            Workspace
          </div>
          {WORKSPACE_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => handleNav(item.id)}
                className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-[13.5px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-[#EAEAEF] text-[#0A0A0A]'
                    : 'text-[#52525B] hover:bg-[#EFEFF2] hover:text-[#0A0A0A]'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${active ? 'text-[#0A0A0A]' : 'text-[#71717A]'}`}
                    strokeWidth={active ? 2 : 1.75}
                    aria-hidden="true"
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.id === 'library' && takeCount > 0 && (
                  <span className="font-mono text-[11px] tabular-nums text-[#71717A]">
                    {takeCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Active Reference Voice Anchor Card */}
      <div className="p-3 border-t border-[#E4E4E7] shrink-0">
        <div className="rounded-xl border border-[#E4E4E7] bg-white p-2.5">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onToggleReferencePlay}
              disabled={!activeProfile.audioUrl}
              aria-label={
                referencePlaying ? 'Pause reference voice' : 'Play reference voice'
              }
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#0A0A0A] text-white hover:bg-[#27272A] disabled:opacity-40 transition-colors cursor-pointer"
            >
              {referencePlaying ? (
                <Pause className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5 ml-0.5" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              onClick={() => handleNav('match')}
              className="min-w-0 flex-1 text-left cursor-pointer"
            >
              <div className="text-[12.5px] font-medium text-[#0A0A0A] truncate">
                {activeProfile.name}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-[#71717A] truncate">
                {activeProfile.acoustics.wpmTotal} WPM · {activeProfile.acoustics.f0Median} Hz
              </div>
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop persistent left sidebar */}
      <aside className="hidden lg:block w-[240px] shrink-0 h-screen sticky top-0">
        {navContent}
      </aside>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <button
            type="button"
            aria-label="Close navigation overlay"
            onClick={onCloseMobile}
            className="fixed inset-0 bg-black/30 backdrop-blur-[1px] cursor-pointer"
          />
          <div className="relative w-[264px] max-w-[82vw] h-full shadow-xl">
            {navContent}
          </div>
        </div>
      )}
    </>
  );
}
