import { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Copy,
  Download,
  ExternalLink,
  MapPin,
  Mic,
  MicOff,
  Send,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { ChatMessage, GeoLocation, MemoryItem, UserPreferences } from '../types/memorymap';
import { downloadTextFile, isSafeHttpUrl } from '../lib/geo';

interface AiAssistantPanelProps {
  selectedLocation: GeoLocation | null;
  messages: ChatMessage[];
  isThinking: boolean;
  aiConfigured: boolean | null;
  backendMode?: 'checking' | 'connected' | 'static-preview';
  preferences: UserPreferences;
  memories: MemoryItem[];
  onSendMessage: (text: string) => void;
  onClearHistory: () => void;
  onOpenVision: () => void;
  onHighlightNearby: () => void;
  onCloseMobile?: () => void;
}

interface SpeechRecognitionEventLike {
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      0: { transcript: string };
    };
  };
}

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function buildContextualPrompts(location: GeoLocation | null): string[] {
  if (!location) {
    return [
      'Where should a curious traveler start exploring today?',
      'Which historic cities preserve ancient architecture best?',
      'Summarize my saved memories and destinations.',
      'Suggest a memorable cultural weekend destination.',
    ];
  }
  const shortName = location.name.split(',')[0];
  return [
    `What makes ${shortName} historically notable?`,
    `Find top-rated cafes, museums, and attractions nearby ${shortName}.`,
    `What was life in ${shortName} like 100 years ago?`,
    `Share a hidden local story or tradition from ${shortName}.`,
    `Build a balanced walking route around ${shortName}.`,
  ];
}

// Clean safe JSX renderer for assistant replies (bold **text** & bullet lists)
function FormattedMessage({ content }: { content: string }) {
  const lines = content.split('\n');
  return (
    <div className="space-y-1.5">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={i} className="h-1" />;
        const isBullet = /^[-*•]\s+/.test(trimmed);
        const cleanLine = isBullet ? trimmed.replace(/^[-*•]\s+/, '') : trimmed;
        const parts = cleanLine.split(/(\*\*[^*]+\*\*)/g);
        const rendered = parts.map((part, idx) => {
          if (part.startsWith('**') && part.endsWith('**')) {
            return (
              <strong key={idx} className="font-semibold text-slate-900 dark:text-white">
                {part.slice(2, -2)}
              </strong>
            );
          }
          return <span key={idx}>{part}</span>;
        });

        if (isBullet) {
          return (
            <div key={i} className="flex items-start gap-2 pl-1">
              <span className="text-[#20D9C2] mt-0.5 shrink-0">•</span>
              <span className="flex-1">{rendered}</span>
            </div>
          );
        }
        return <p key={i}>{rendered}</p>;
      })}
    </div>
  );
}

export function AiAssistantPanel({
  selectedLocation,
  messages,
  isThinking,
  aiConfigured,
  backendMode = 'checking',
  preferences,
  memories,
  onSendMessage,
  onClearHistory,
  onOpenVision,
  onHighlightNearby,
  onCloseMobile,
}: AiAssistantPanelProps) {
  const [input, setInput] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [speechSupported, setSpeechSupported] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionInstance })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionInstance })
        .webkitSpeechRecognition;
    setSpeechSupported(Boolean(SpeechRec));
  }, []);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isThinking]);

  useEffect(() => {
    if (!preferences.autoSpeakResponses || !preferences.voiceEnabled) return;
    const latest = messages[messages.length - 1];
    if (latest && latest.role === 'assistant' && !latest.isError) {
      speakText(latest.id, latest.content);
    }
  }, [messages.length]);

  const speakText = (id: string, text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    if (speakingId === id) {
      setSpeakingId(null);
      return;
    }
    const clean = text.replace(/[#*_`]/g, '');
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.rate = preferences.voiceRate || 1.0;
    utterance.onend = () => setSpeakingId(null);
    utterance.onerror = () => setSpeakingId(null);
    setSpeakingId(id);
    window.speechSynthesis.speak(utterance);
  };

  const stopSpeaking = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingId(null);
  };

  const toggleRecording = () => {
    setVoiceError(null);
    if (isRecording) {
      recognitionRef.current?.stop();
      setIsRecording(false);
      return;
    }

    const SpeechRec =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionInstance })
        .SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionInstance })
        .webkitSpeechRecognition;

    if (!SpeechRec) {
      setVoiceError('Speech recognition is unavailable in this browser. Type your message below.');
      return;
    }

    try {
      const recognition = new SpeechRec();
      recognition.continuous = false;
      recognition.interimResults = true;
      recognition.lang = 'en-US';

      recognition.onresult = (event) => {
        let transcript = '';
        for (let i = 0; i < event.results.length; i++) {
          transcript += event.results[i][0].transcript;
        }
        setInput(transcript);
      };

      recognition.onerror = (event) => {
        setVoiceError(`Microphone unavailable (${event.error}). Check browser permissions.`);
        setIsRecording(false);
      };

      recognition.onend = () => {
        setIsRecording(false);
      };

      recognitionRef.current = recognition;
      recognition.start();
      setIsRecording(true);
    } catch {
      setVoiceError('Unable to start microphone transcription.');
      setIsRecording(false);
    }
  };

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1600);
  };

  const handleExportChat = () => {
    if (messages.length === 0) return;
    const text = messages
      .map(
        (m) =>
          `[${m.timestamp}] ${m.role === 'user' ? 'Explorer' : 'MemoryMap AI'}${
            m.locationName ? ` (${m.locationName})` : ''
          }:\n${m.content}`
      )
      .join('\n\n---\n\n');
    downloadTextFile('memorymap-ai-transcript.txt', text, 'text/plain');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || isThinking) return;
    if (trimmed.toLowerCase().includes('nearby') || trimmed.toLowerCase().includes('places')) {
      onHighlightNearby();
    }
    setInput('');
    onSendMessage(trimmed);
  };

  return (
    <aside className="w-full h-full flex flex-col bg-white dark:bg-[#0B1426] border-l border-slate-200 dark:border-white/10 text-slate-900 dark:text-slate-100">
      {/* Integrated Header + Active Context */}
      <div className="px-4 py-3.5 border-b border-slate-200 dark:border-white/10 space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-semibold tracking-tight">
              Spatial Intelligence
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Contextual map & memory guide
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onOpenVision}
              title="Identify Landmark from Photo"
              className="p-2 rounded-lg text-slate-500 hover:text-[#20D9C2] hover:bg-slate-100 dark:hover:bg-[#101D32] transition-colors"
              aria-label="Open AI Vision Landmark Identifier"
            >
              <Camera className="w-4 h-4" />
            </button>
            {messages.length > 0 && (
              <button
                type="button"
                onClick={handleExportChat}
                title="Export transcript"
                className="p-2 rounded-lg text-slate-500 hover:text-[#438BFF] hover:bg-slate-100 dark:hover:bg-[#101D32] transition-colors"
                aria-label="Export conversation"
              >
                <Download className="w-4 h-4" />
              </button>
            )}
            {speakingId && (
              <button
                type="button"
                onClick={stopSpeaking}
                title="Stop voice playback"
                className="p-2 rounded-lg text-[#20D9C2] hover:bg-slate-100 dark:hover:bg-[#101D32] transition-colors"
                aria-label="Stop voice playback"
              >
                <VolumeX className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={onClearHistory}
              title="Clear conversation"
              className="p-2 rounded-lg text-slate-500 hover:text-rose-500 hover:bg-slate-100 dark:hover:bg-[#101D32] transition-colors"
              aria-label="Clear conversation"
            >
              <Trash2 className="w-4 h-4" />
            </button>
            {onCloseMobile && (
              <button
                type="button"
                onClick={onCloseMobile}
                className="lg:hidden p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-[#101D32]"
                aria-label="Close AI panel"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {/* Active Location Context Strip */}
        <div className="px-3 py-2 rounded-lg bg-slate-100 dark:bg-[#101D32] border border-slate-200 dark:border-white/10 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <MapPin className="w-3.5 h-3.5 text-[#20D9C2] shrink-0" />
            <span className="truncate font-medium">
              {selectedLocation ? selectedLocation.name : 'No map place selected'}
            </span>
          </div>
          {selectedLocation && (
            <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
              {selectedLocation.lat.toFixed(2)}°, {selectedLocation.lng.toFixed(2)}°
            </span>
          )}
        </div>
      </div>

      {backendMode === 'static-preview' ? (
        <div className="mx-4 mt-3 p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300">
          <div className="font-semibold">Backend Offline (Static Preview)</div>
          <p className="mt-0.5 leading-relaxed">
            Static Share links do not run the Node AI server or inject private API secrets. Deploy
            to Cloud Run with <span className="font-mono">GEMINI_API_KEY</span> and{' '}
            <span className="font-mono">VITE_GOOGLE_MAPS_API_KEY</span> to enable live AI when
            published.
          </p>
        </div>
      ) : aiConfigured === false ? (
        <div className="mx-4 mt-3 p-3 rounded-lg border border-amber-500/40 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-300">
          <div className="font-semibold">AI Credentials Required</div>
          <p className="mt-0.5 leading-relaxed">
            Configure <span className="font-mono">GEMINI_API_KEY</span> in Settings &gt; Secrets (or
            Cloud Run environment variables) to enable live responses.
          </p>
        </div>
      ) : null}

      {/* Conversation Stream */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {messages.length === 0 ? (
          <div className="space-y-4 py-2">
            <div className="space-y-1">
              <p className="text-sm font-medium">
                {selectedLocation
                  ? `Exploring ${selectedLocation.name}`
                  : 'Ask anything about the world'}
              </p>
              <p className="text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                Use text or voice to explore documented history, nearby places, or your{' '}
                <span className="font-mono tabular-nums">{memories.length}</span> saved memories.
              </p>
            </div>
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Suggested Prompts
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                {buildContextualPrompts(selectedLocation).map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => {
                      if (q.toLowerCase().includes('nearby') || q.toLowerCase().includes('attractions')) {
                        onHighlightNearby();
                      }
                      onSendMessage(q);
                    }}
                    className="text-left px-3 py-2.5 rounded-lg bg-slate-50 dark:bg-[#101D32]/75 border border-slate-200 dark:border-white/8 hover:border-[#20D9C2]/60 text-xs transition-colors"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <div
              key={msg.id}
              className={`flex flex-col ${
                msg.role === 'user' ? 'items-end' : 'items-start'
              }`}
            >
              <div
                className={`max-w-[92%] rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                  msg.role === 'user'
                    ? 'bg-[#438BFF] text-white font-medium'
                    : msg.isError
                    ? 'bg-rose-500/10 border border-rose-500/40 text-rose-600 dark:text-rose-300'
                    : 'bg-slate-100 dark:bg-[#101D32] border border-slate-200 dark:border-white/8 text-slate-800 dark:text-slate-200'
                }`}
              >
                {msg.locationName && msg.role === 'user' && (
                  <div className="text-[10px] opacity-80 mb-1">
                    Context: {msg.locationName}
                  </div>
                )}

                {msg.role === 'assistant' && !msg.isError ? (
                  <FormattedMessage content={msg.content} />
                ) : (
                  <div className="whitespace-pre-wrap">{msg.content}</div>
                )}

                {msg.sources && msg.sources.length > 0 && (
                  <div className="mt-2.5 pt-2 border-t border-slate-200 dark:border-white/10 space-y-1.5">
                    <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                      Verified Grounding & Sources
                    </div>
                    {msg.sources.map(
                      (src, i) =>
                        isSafeHttpUrl(src.uri) && (
                          <div key={i} className="space-y-0.5">
                            <a
                              href={src.uri}
                              target="_blank"
                              rel="noreferrer"
                              className="flex items-center gap-1.5 text-[11px] text-[#438BFF] hover:underline truncate"
                            >
                              {src.kind === 'maps' ? (
                                <MapPin className="w-2.5 h-2.5 text-[#20D9C2] shrink-0" />
                              ) : (
                                <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                              )}
                              <span className="truncate">{src.title}</span>
                              {src.kind && (
                                <span className="ml-auto text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-200/70 dark:bg-white/10 text-slate-600 dark:text-slate-300 shrink-0">
                                  {src.kind}
                                </span>
                              )}
                            </a>
                            {src.snippet && (
                              <p className="text-[10px] text-slate-500 dark:text-slate-400 pl-4 line-clamp-2 italic">
                                "{src.snippet}"
                              </p>
                            )}
                          </div>
                        )
                    )}
                  </div>
                )}
              </div>

              <div className="flex items-center gap-2.5 mt-1 px-1 text-[11px] text-slate-400">
                <span className="font-mono tabular-nums">{msg.timestamp}</span>
                {msg.role === 'assistant' && !msg.isError && (
                  <>
                    <button
                      type="button"
                      onClick={() => handleCopy(msg.id, msg.content)}
                      className="inline-flex items-center gap-1 text-slate-500 hover:text-[#20D9C2] transition-colors"
                    >
                      {copiedId === msg.id ? (
                        <>
                          <Check className="w-3 h-3 text-[#20D9C2]" />
                          <span className="text-[#20D9C2]">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                    {preferences.voiceEnabled && (
                      <button
                        type="button"
                        onClick={() => speakText(msg.id, msg.content)}
                        className="inline-flex items-center gap-1 text-slate-500 hover:text-[#20D9C2] transition-colors"
                        aria-label={speakingId === msg.id ? 'Stop speaking' : 'Listen to response'}
                      >
                        {speakingId === msg.id ? (
                          <>
                            <Square className="w-2.5 h-2.5 fill-current" />
                            <span>Stop</span>
                          </>
                        ) : (
                          <>
                            <Volume2 className="w-3 h-3" />
                            <span>Listen</span>
                          </>
                        )}
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          ))
        )}

        {isThinking && (
          <div className="flex items-start">
            <div className="px-3.5 py-2.5 rounded-xl bg-slate-100 dark:bg-[#101D32] border border-slate-200 dark:border-white/8 text-xs text-slate-500 dark:text-slate-300 flex items-center gap-2.5">
              <span className="inline-flex gap-1">
                <span className="w-1.5 h-1.5 rounded-full bg-[#20D9C2] animate-bounce" />
                <span className="w-1.5 h-1.5 rounded-full bg-[#20D9C2] animate-bounce [animation-delay:120ms]" />
                <span className="w-1.5 h-1.5 rounded-full bg-[#20D9C2] animate-bounce [animation-delay:240ms]" />
              </span>
              <span>Analyzing spatial context...</span>
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Voice Waveform & Composer */}
      <div className="p-3.5 border-t border-slate-200 dark:border-white/10 space-y-2.5 shrink-0">
        {isRecording && (
          <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-[#20D9C2]/10 border border-[#20D9C2]/40 text-xs">
            <div className="flex items-center gap-2.5">
              <div className="flex items-center gap-0.5 h-4" aria-hidden="true">
                {[0, 120, 240, 80, 180].map((delay, idx) => (
                  <span
                    key={idx}
                    style={{ animationDelay: `${delay}ms` }}
                    className="w-1 h-4 rounded-full bg-[#20D9C2] mm-wave-bar"
                  />
                ))}
              </div>
              <span className="text-[#20D9C2] font-medium">
                Listening... review transcript below
              </span>
            </div>
            <button
              type="button"
              onClick={toggleRecording}
              className="text-rose-400 font-semibold hover:underline"
            >
              Stop
            </button>
          </div>
        )}

        {voiceError && (
          <div className="text-[11px] text-amber-600 dark:text-amber-400 px-1">
            {voiceError}
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex items-end gap-2">
          <button
            type="button"
            onClick={toggleRecording}
            disabled={!preferences.voiceEnabled}
            title={
              !speechSupported
                ? 'Speech recognition unsupported in this browser'
                : isRecording
                ? 'Stop recording'
                : 'Start voice input'
            }
            aria-label={isRecording ? 'Stop voice recording' : 'Start voice input'}
            className={`p-2.5 rounded-lg border transition-colors shrink-0 ${
              isRecording
                ? 'bg-rose-500 border-rose-500 text-white'
                : 'border-slate-200 dark:border-white/15 hover:border-[#20D9C2] text-slate-600 dark:text-slate-300'
            } disabled:opacity-40`}
          >
            {isRecording ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
          </button>

          <textarea
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSubmit(e);
              }
            }}
            placeholder={
              selectedLocation
                ? `Ask about ${selectedLocation.name.split(',')[0]}...`
                : 'Ask about any place or memory...'
            }
            className="flex-1 resize-none px-3 py-2 text-xs rounded-lg bg-slate-100 dark:bg-[#101D32] border border-slate-200 dark:border-white/10 focus:outline-none focus:border-[#20D9C2] max-h-24"
          />

          <button
            type="submit"
            disabled={!input.trim() || isThinking}
            aria-label="Send message"
            className="p-2.5 rounded-lg bg-[#20D9C2] hover:bg-[#2be8d0] text-[#080E1C] disabled:opacity-40 transition-colors shrink-0"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </aside>
  );
}
