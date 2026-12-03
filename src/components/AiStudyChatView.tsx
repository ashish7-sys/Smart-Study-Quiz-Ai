import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Camera,
  Check,
  Copy,
  FileQuestion,
  Globe,
  ImagePlus,
  Loader2,
  Menu,
  MessageSquare,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import type { AiChatMessage, AiChatSession, QuizFile, StudyProfileStats } from '../types';
import { api } from '../services/api';
import { compressImageFile, type CapturedImagePayload } from '../utils/mediaCapture';
import { RichAiText, stripRichAiMarkup } from './RichAiText';

interface AiStudyChatViewProps {
  userName: string | null;
  messages: AiChatMessage[];
  onSetMessages: React.Dispatch<React.SetStateAction<AiChatMessage[]>>;
  chatSessions: AiChatSession[];
  activeSessionId: string | null;
  onSelectSession: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => void;
  onNewChatSession: () => void;
  onQuizCreated: (quiz: QuizFile, stats?: StudyProfileStats) => void;
  onOpenQuiz: (quizId: string) => void;
  onBackHome: () => void;
  onOpenServerSettings?: () => void;
}

const STARTER_PROMPTS = [
  {
    title: 'Explain a concept simply',
    prompt: "Explain Newton's three laws of motion with real-life examples in simple Hindi & English.",
    quizMode: false,
  },
  {
    title: 'Create a 5-Q quiz',
    prompt: 'Create a 5-question quiz on Photosynthesis',
    quizMode: true,
  },
  {
    title: 'Quick exam revision notes',
    prompt: 'Give me crisp board-exam revision notes on Human Digestive System with key points.',
    quizMode: false,
  },
  {
    title: 'Create a 6-Q Physics quiz',
    prompt: 'Make a 6-question quiz on Electricity and Ohm’s Law',
    quizMode: true,
  },
];

function formatChatSessionDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startMsg = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((startToday - startMsg) / 86_400_000);
  if (diffDays === 0) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function AiStudyChatView({
  userName,
  messages,
  onSetMessages,
  chatSessions,
  activeSessionId,
  onSelectSession,
  onDeleteSession,
  onNewChatSession,
  onQuizCreated,
  onOpenQuiz,
  onBackHome,
}: AiStudyChatViewProps) {
  const [inputText, setInputText] = useState('');
  const [stagedImages, setStagedImages] = useState<CapturedImagePayload[]>([]);
  const [quizMode, setQuizMode] = useState(false);
  const [quizCount, setQuizCount] = useState(5);
  const [isSending, setIsSending] = useState(false);
  const [isPreparingImages, setIsPreparingImages] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historySearch, setHistorySearch] = useState('');

  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);

  const stopAudioPlayback = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
  };

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isSending]);

  useEffect(() => {
    return () => {
      stopAudioPlayback();
    };
  }, []);

  const handleAttachFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setLocalError(null);
    setIsPreparingImages(true);
    try {
      const selected = Array.from(files).slice(0, 4);
      const compressed = await Promise.all(selected.map((f) => compressImageFile(f)));
      setStagedImages((prev) => [...prev, ...compressed].slice(0, 4));
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Could not read image.');
    } finally {
      setIsPreparingImages(false);
    }
  };

  const handleCopy = async (id: string, text: string) => {
    const cleanText = stripRichAiMarkup(text);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(cleanText);
      } else {
        const ta = document.createElement('textarea');
        ta.value = cleanText;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const handleSpeak = async (id: string, text: string) => {
    if (speakingId === id) {
      stopAudioPlayback();
      setSpeakingId(null);
      return;
    }
    try {
      stopAudioPlayback();
      setSpeakingId(id);
      const res = await api.speakHindiAudio(stripRichAiMarkup(text).slice(0, 1200));
      const binary = atob(res.audioBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: res.mimeType || 'audio/wav' });
      const url = URL.createObjectURL(blob);
      audioUrlRef.current = url;
      const audio = new Audio(url);
      audioRef.current = audio;
      audio.onended = () => {
        stopAudioPlayback();
        setSpeakingId(null);
      };
      audio.onerror = () => {
        stopAudioPlayback();
        setSpeakingId(null);
      };
      await audio.play();
    } catch {
      stopAudioPlayback();
      setSpeakingId(null);
    }
  };

  const sendMessage = async (
    overrideText?: string,
    overrideForceQuiz?: boolean
  ) => {
    const textToSend = (overrideText ?? inputText).trim();
    const imagesToSend = [...stagedImages];
    const shouldForceQuiz = overrideForceQuiz ?? quizMode;

    if ((!textToSend && imagesToSend.length === 0) || isSending) return;

    setLocalError(null);
    const displayUserText =
      textToSend ||
      (shouldForceQuiz
        ? `Create a ${quizCount}-question Hindi quiz from this photo`
        : 'Analyze this photo and explain it clearly');

    const userMsg: AiChatMessage = {
      id: `chat-u-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      role: 'user',
      text: displayUserText,
      imagePreviews: imagesToSend.map((img) => img.previewUrl),
      timestamp: new Date().toISOString(),
    };

    const nextHistory = [...messages, userMsg];
    onSetMessages(nextHistory);
    setInputText('');
    setStagedImages([]);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
    }
    setIsSending(true);

    try {
      const apiMessages = nextHistory
        .filter((m) => !m.isError)
        .slice(-12)
        .map((m) => ({ role: m.role, text: m.text }));

      const res = await api.sendAiChat({
        messages: apiMessages,
        images: imagesToSend.map((img) => ({
          mimeType: img.mimeType,
          data: img.data,
          label: img.label,
        })),
        forceQuiz: shouldForceQuiz,
        questionCount: shouldForceQuiz ? quizCount : undefined,
      });

      if (res.createdQuiz) {
        onQuizCreated(res.createdQuiz, res.stats);
      }

      const aiMsg: AiChatMessage = {
        id: `chat-a-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        role: 'assistant',
        text: res.reply,
        chatTitle: res.chatTitle,
        createdQuiz: res.createdQuiz,
        modelUsed: res.modelUsed,
        modelLabel: res.modelLabel,
        timestamp: new Date().toISOString(),
      };
      onSetMessages((prev) => [...prev, aiMsg]);

      if (shouldForceQuiz) {
        setQuizMode(false);
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'AI is temporarily busy. Please try sending your message again.';
      onSetMessages((prev) => [
        ...prev,
        {
          id: `chat-err-${Date.now()}`,
          role: 'assistant',
          text: msg,
          isError: true,
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setIsSending(false);
    }
  };

  const handleTextareaChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInputText(e.target.value);
    const el = e.target;
    el.style.height = 'auto';
    el.style.height = `${Math.min(180, el.scrollHeight)}px`;
  };

  const handleNewChat = () => {
    audioRef.current?.pause();
    setSpeakingId(null);
    onNewChatSession();
    setStagedImages([]);
    setInputText('');
    setQuizMode(false);
    setLocalError(null);
    setHistoryOpen(false);
  };

  const handleLoadOldChat = (sessionId: string) => {
    audioRef.current?.pause();
    setSpeakingId(null);
    onSelectSession(sessionId);
    setLocalError(null);
    setHistoryOpen(false);
  };

  const filteredSessions = historySearch.trim()
    ? chatSessions.filter((s) => {
        const q = historySearch.trim().toLowerCase();
        return (
          s.title.toLowerCase().includes(q) ||
          s.messages.some((m) => m.text.toLowerCase().includes(q))
        );
      })
    : chatSessions;

  const displayName = userName?.trim() || 'Student';

  return (
    <div className="relative mx-auto flex h-full w-full max-w-4xl flex-col">
      {/* Sticky Gemini-Style Top Bar */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-slate-200/80 bg-white/80 px-3 py-2.5 backdrop-blur-xl sm:px-5 dark:border-purple-500/20 dark:bg-[#0b0822]/85">
        <div className="flex min-w-0 items-center gap-2">
          <button
            type="button"
            onClick={onBackHome}
            aria-label="Back to Home"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-slate-600 hover:bg-slate-100 dark:text-indigo-200 dark:hover:bg-purple-900/40"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-fuchsia-500 via-purple-600 to-cyan-500 text-white shadow-[0_0_16px_rgba(168,85,247,0.5)]">
              <Sparkles className="h-4 w-4" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h1 className="truncate font-display text-sm font-bold text-slate-900 sm:text-base dark:text-white">
                StudyQuiz AI Chat
              </h1>
              <p className="truncate text-[11px] text-slate-500 dark:text-indigo-200/70">
                Ask doubts · Upload photos · Generate quizzes
              </p>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={handleNewChat}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-purple-400 dark:border-purple-500/30 dark:bg-[#141038] dark:text-indigo-100 dark:hover:border-cyan-400/60"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>New Chat</span>
          </button>

          {/* Three-Line (≡) Old Chats History Button (Gemini / ChatGPT style) */}
          <button
            type="button"
            onClick={() => setHistoryOpen((prev) => !prev)}
            aria-label="Old chats history"
            title="Old Chats"
            className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border transition ${
              historyOpen
                ? 'border-cyan-400/70 bg-purple-600 text-white shadow-[0_0_14px_rgba(168,85,247,0.55)]'
                : 'border-slate-200 bg-white text-slate-700 hover:border-purple-400 dark:border-purple-500/30 dark:bg-[#141038] dark:text-indigo-100 dark:hover:border-cyan-400/60'
            }`}
          >
            <Menu className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* OLD CHATS HISTORY DRAWER (Gemini / ChatGPT Style) */}
      {historyOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/60 backdrop-blur-xs">
          <button
            type="button"
            aria-label="Close chat history"
            onClick={() => setHistoryOpen(false)}
            className="flex-1 cursor-default"
          />
          <aside className="flex h-full w-full max-w-xs flex-col border-l border-purple-500/30 bg-white shadow-2xl sm:max-w-sm dark:bg-[#0e0a2b]">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 px-4 py-3.5 dark:border-purple-500/20">
              <div className="flex items-center gap-2">
                <MessageSquare className="h-4 w-4 text-purple-600 dark:text-cyan-300" />
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  Old Chats ({chatSessions.length})
                </h2>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleNewChat}
                  className="inline-flex items-center gap-1 rounded-lg bg-gradient-to-r from-fuchsia-600 to-purple-600 px-2.5 py-1 text-[11px] font-bold text-white hover:brightness-110"
                >
                  <Plus className="h-3.5 w-3.5" />
                  New
                </button>
                <button
                  type="button"
                  onClick={() => setHistoryOpen(false)}
                  aria-label="Close history"
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 dark:text-indigo-200 dark:hover:bg-purple-900/40"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {chatSessions.length > 3 && (
              <div className="border-b border-slate-200/70 px-3.5 py-2.5 dark:border-purple-500/15">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 dark:text-indigo-300/60" />
                  <input
                    type="text"
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    placeholder="Search old chats..."
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-purple-500 focus:outline-none dark:border-purple-500/30 dark:bg-[#1a1345] dark:text-white dark:placeholder:text-indigo-300/55 dark:focus:border-cyan-400 dark:focus:bg-[#221957] dark:focus:text-white"
                  />
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto px-3 py-3">
              {filteredSessions.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-12 text-center">
                  <MessageSquare className="h-8 w-8 text-slate-300 dark:text-purple-400/40" />
                  <p className="mt-2 text-xs font-semibold text-slate-600 dark:text-indigo-200/80">
                    {chatSessions.length === 0
                      ? 'No old chats yet'
                      : 'No matching chats found'}
                  </p>
                  <p className="mt-1 max-w-[220px] text-[11px] text-slate-500 dark:text-indigo-300/60">
                    Every conversation you have with StudyQuiz AI is automatically saved here.
                  </p>
                </div>
              ) : (
                <div className="space-y-1.5">
                  {filteredSessions.map((session) => {
                    const isActive = session.id === activeSessionId;
                    return (
                      <div
                        key={session.id}
                        className={`group flex items-center gap-1.5 rounded-2xl border p-2.5 transition ${
                          isActive
                            ? 'border-cyan-400/50 bg-purple-600/15 dark:bg-purple-600/25'
                            : 'border-transparent bg-slate-50/90 hover:border-purple-400/35 hover:bg-slate-100 dark:bg-[#15103d]/85 dark:hover:bg-[#1e1754]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleLoadOldChat(session.id)}
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-1.5">
                            <p className="truncate text-xs font-bold text-slate-900 dark:text-white">
                              {session.title}
                            </p>
                            {isActive && (
                              <span className="shrink-0 rounded-md bg-cyan-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase text-cyan-700 dark:text-cyan-300">
                                Active
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 flex items-center gap-2 text-[10px] text-slate-500 dark:text-indigo-200/65">
                            <span>{session.messages.length} msgs</span>
                            <span>·</span>
                            <span>{formatChatSessionDate(session.updatedAt)}</span>
                          </p>
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteSession(session.id);
                          }}
                          aria-label={`Delete chat ${session.title}`}
                          title="Delete chat"
                          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 opacity-80 hover:bg-rose-500/15 hover:text-rose-500 hover:opacity-100 dark:text-indigo-300/60 dark:hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Scrollable Message Thread */}
      <div className="flex-1 overflow-y-auto px-3.5 py-4 sm:px-6">
        {messages.length === 0 ? (
          <div className="mx-auto flex max-w-2xl flex-col justify-center py-6 sm:py-10">
            <div className="mb-6 text-left sm:text-center">
              <div className="mb-3 inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-fuchsia-500 via-purple-600 to-cyan-500 text-white shadow-[0_0_28px_rgba(168,85,247,0.55)]">
                <Sparkles className="h-6 w-6" aria-hidden="true" />
              </div>
              <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl dark:text-white">
                Hello,{' '}
                <span className="bg-gradient-to-r from-fuchsia-400 via-purple-400 to-cyan-300 bg-clip-text text-transparent">
                  {displayName}
                </span>
              </h2>
              <p className="mt-1.5 text-sm text-slate-600 dark:text-indigo-200/80">
                Ask any question, send a photo of your notes or math problem, or tell me to create a CBT quiz on any topic in any language.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {STARTER_PROMPTS.map((item) => (
                <button
                  key={item.title}
                  type="button"
                  onClick={() => void sendMessage(item.prompt, item.quizMode)}
                  className="glass-card group flex flex-col items-start justify-between rounded-2xl p-3.5 text-left transition-all hover:-translate-y-0.5 hover:border-purple-400/60"
                >
                  <span className="inline-flex items-center gap-1.5 text-xs font-bold text-purple-600 dark:text-cyan-300">
                    {item.quizMode ? (
                      <FileQuestion className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>{item.title}</span>
                  </span>
                  <p className="mt-1.5 line-clamp-2 text-xs text-slate-600 dark:text-indigo-100/85">
                    {item.prompt}
                  </p>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-5 pb-4">
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <div
                  key={msg.id}
                  className={`flex gap-2.5 ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  {!isUser && (
                    <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-fuchsia-500 via-purple-600 to-cyan-500 text-white shadow-[0_0_14px_rgba(168,85,247,0.45)]">
                      <Sparkles className="h-4 w-4" aria-hidden="true" />
                    </div>
                  )}

                  <div
                    className={`min-w-0 max-w-[88%] sm:max-w-[82%] ${
                      isUser
                        ? 'rounded-3xl rounded-tr-lg bg-gradient-to-br from-purple-600 to-indigo-600 px-4 py-3 text-sm text-white shadow-[0_8px_24px_-8px_rgba(124,58,237,0.65)]'
                        : msg.isError
                          ? 'rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-200'
                          : 'flex-1 rounded-3xl rounded-tl-lg border border-slate-200/80 bg-white/90 px-4 py-3.5 text-sm text-slate-800 shadow-xs dark:border-purple-500/25 dark:bg-[#130f34]/90 dark:text-indigo-50'
                    }`}
                  >
                    {/* User Attached Photo Thumbnails */}
                    {msg.imagePreviews && msg.imagePreviews.length > 0 && (
                      <div className="mb-2.5 flex flex-wrap gap-2">
                        {msg.imagePreviews.map((url, idx) => (
                          <img
                            key={`${msg.id}-img-${idx}`}
                            src={url}
                            alt={`Attached study photo ${idx + 1}`}
                            referrerPolicy="no-referrer"
                            className="h-24 w-28 rounded-xl border border-white/25 object-cover"
                          />
                        ))}
                      </div>
                    )}

                    {/* Message Body */}
                    <div className="font-devanagari break-words text-[14px]">
                      {isUser ? (
                        <p className="whitespace-pre-wrap leading-relaxed">{msg.text}</p>
                      ) : (
                        <RichAiText content={msg.text} />
                      )}
                    </div>

                    {/* Created Quiz Interactive Card (Saved to My Quizzes & Others' Quizzes) */}
                    {msg.createdQuiz && (
                      <div className="mt-3.5 overflow-hidden rounded-2xl border border-cyan-400/40 bg-gradient-to-br from-purple-950/90 via-[#181242] to-[#0f172a] p-3.5 text-white shadow-[0_10px_28px_-10px_rgba(34,211,238,0.4)]">
                        <div className="flex items-start justify-between gap-2.5">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-cyan-500/20 text-cyan-300">
                              <BookOpen className="h-5 w-5" aria-hidden="true" />
                            </span>
                            <div className="min-w-0">
                              <p className="truncate font-display text-sm font-bold text-white">
                                {msg.createdQuiz.title}
                              </p>
                              <p className="mt-0.5 text-[11px] text-indigo-200/85">
                                {msg.createdQuiz.subject} · {msg.createdQuiz.questions.length} Questions
                              </p>
                            </div>
                          </div>
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2.5">
                          <span className="inline-flex items-center gap-1 text-[11px] text-cyan-300">
                            <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>
                              {msg.createdQuiz.isShared
                                ? "Saved to My Quizzes & Others' Quizzes"
                                : 'Saved to My Quizzes'}
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() => onOpenQuiz(msg.createdQuiz!.id)}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-cyan-500 to-purple-600 px-3.5 py-2 text-xs font-semibold text-white hover:from-cyan-400 hover:to-purple-500"
                          >
                            <span>Start CBT Quiz</span>
                            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    )}

                    {/* Assistant Utility Footer: Copy, Listen, Model Badge */}
                    {!isUser && !msg.isError && (
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/70 pt-2 text-[11px] text-slate-500 dark:border-purple-500/20 dark:text-indigo-200/70">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void handleCopy(msg.id, msg.text)}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-purple-900/40 dark:hover:text-white"
                          >
                            {copiedId === msg.id ? (
                              <Check className="h-3.5 w-3.5 text-emerald-500" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleSpeak(msg.id, msg.text)}
                            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-slate-100 hover:text-slate-800 dark:hover:bg-purple-900/40 dark:hover:text-white"
                          >
                            <Volume2
                              className={`h-3.5 w-3.5 ${
                                speakingId === msg.id ? 'animate-pulse text-cyan-400' : ''
                              }`}
                            />
                            <span>{speakingId === msg.id ? 'Stop' : 'Listen'}</span>
                          </button>
                        </div>

                        {(msg.modelLabel || msg.modelUsed) && (
                          <span
                            title={msg.modelUsed}
                            className="font-mono text-[10px] text-slate-400 dark:text-cyan-300/75"
                          >
                            {msg.modelLabel || msg.modelUsed}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {isSending && (
              <div className="flex items-start gap-2.5">
                <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-fuchsia-500 via-purple-600 to-cyan-500 text-white">
                  <Sparkles className="h-4 w-4 animate-pulse" aria-hidden="true" />
                </div>
                <div className="flex items-center gap-2 rounded-3xl rounded-tl-lg border border-slate-200/80 bg-white/85 px-4 py-3 text-xs font-medium text-slate-600 dark:border-purple-500/25 dark:bg-[#130f34]/90 dark:text-indigo-200">
                  <Loader2 className="h-4 w-4 animate-spin text-cyan-400" aria-hidden="true" />
                  <span>
                    {quizMode
                      ? quizCount >= 25
                        ? `Generating ${quizCount}-question CBT quiz in batches (takes ~15–25s)...`
                        : `Generating ${quizCount}-question CBT quiz...`
                      : 'StudyQuiz AI is thinking...'}
                  </span>
                </div>
              </div>
            )}

            <div ref={scrollEndRef} />
          </div>
        )}
      </div>

      {/* Bottom Gemini-Mobile-Style Composer */}
      <div className="shrink-0 border-t border-slate-200/80 bg-white/90 px-3 pt-2.5 pb-3 backdrop-blur-xl sm:px-5 dark:border-purple-500/20 dark:bg-[#09071d]/95">
        <div className="mx-auto max-w-3xl">
          {localError && (
            <p className="mb-2 text-xs font-medium text-rose-600 dark:text-rose-300">{localError}</p>
          )}

          {/* Staged Photos Preview */}
          {stagedImages.length > 0 && (
            <div className="mb-2.5 flex flex-wrap gap-2">
              {stagedImages.map((img, idx) => (
                <div
                  key={`${img.label}-${idx}`}
                  className="relative h-16 w-20 overflow-hidden rounded-xl border border-purple-400/40 bg-slate-100 dark:bg-[#141038]"
                >
                  <img
                    src={img.previewUrl}
                    alt={img.label}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setStagedImages((prev) => prev.filter((_, itemIdx) => itemIdx !== idx))
                    }
                    aria-label="Remove attached photo"
                    className="absolute top-1 right-1 flex h-5 w-5 items-center justify-center rounded-full bg-slate-950/80 text-white hover:bg-rose-600"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Quick Quiz Mode Toggle Bar */}
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setQuizMode((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  quizMode
                    ? 'bg-gradient-to-r from-cyan-500 to-purple-600 text-white shadow-[0_0_14px_rgba(34,211,238,0.4)]'
                    : 'border border-slate-200 bg-slate-100 text-slate-600 hover:border-purple-400 dark:border-purple-500/25 dark:bg-[#141038] dark:text-indigo-200'
                }`}
              >
                <FileQuestion className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{quizMode ? 'Create Quiz Mode: ON' : 'Create Quiz'}</span>
              </button>

              {quizMode && (
                <div className="flex flex-wrap items-center gap-1 text-[11px]">
                  {[5, 10, 25, 50, 100].map((cnt) => (
                    <button
                      key={cnt}
                      type="button"
                      onClick={() => setQuizCount(cnt)}
                      className={`rounded-lg px-2 py-0.5 font-mono font-semibold tabular-nums ${
                        quizCount === cnt
                          ? 'bg-purple-600 text-white'
                          : 'bg-slate-200 text-slate-700 dark:bg-[#1c164d] dark:text-indigo-200'
                      }`}
                    >
                      {cnt} Qs
                    </button>
                  ))}
                </div>
              )}
            </div>

            {isPreparingImages && (
              <span className="text-[11px] text-cyan-500">Compressing photo...</span>
            )}
          </div>

          {/* Main Input Pill */}
          <div className="flex items-end gap-1.5 rounded-3xl border border-slate-300 bg-slate-50 px-2.5 py-2 focus-within:border-purple-500 dark:border-purple-500/35 dark:bg-[#141038] dark:focus-within:border-cyan-400/70">
            <input
              ref={galleryInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              className="hidden"
              onChange={(e) => {
                void handleAttachFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                void handleAttachFiles(e.target.files);
                e.target.value = '';
              }}
            />

            <button
              type="button"
              onClick={() => galleryInputRef.current?.click()}
              disabled={isSending || isPreparingImages}
              aria-label="Upload photo from gallery"
              title="Upload photo"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-600 hover:bg-slate-200/70 hover:text-purple-600 disabled:opacity-40 dark:text-indigo-200 dark:hover:bg-purple-900/50 dark:hover:text-cyan-300"
            >
              <ImagePlus className="h-5 w-5" />
            </button>

            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              disabled={isSending || isPreparingImages}
              aria-label="Take photo with camera"
              title="Take photo"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-slate-600 hover:bg-slate-200/70 hover:text-purple-600 disabled:opacity-40 dark:text-indigo-200 dark:hover:bg-purple-900/50 dark:hover:text-cyan-300"
            >
              <Camera className="h-5 w-5" />
            </button>

            <textarea
              ref={textareaRef}
              rows={1}
              value={inputText}
              onChange={handleTextareaChange}
              placeholder={
                quizMode
                  ? 'Enter quiz topic or chapter...'
                  : 'Ask StudyQuiz AI anything...'
              }
              className="max-h-44 min-h-[36px] flex-1 resize-none overflow-y-auto bg-transparent py-2 text-sm leading-5 text-slate-900 placeholder:truncate placeholder:text-slate-400 focus:outline-none dark:text-white dark:placeholder:text-indigo-300/60"
            />

            <button
              type="button"
              onClick={() => void sendMessage()}
              disabled={isSending || (!inputText.trim() && stagedImages.length === 0)}
              aria-label="Send message"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-fuchsia-500 via-purple-600 to-cyan-500 text-white shadow-[0_0_16px_rgba(168,85,247,0.55)] transition-transform hover:scale-105 active:scale-95 disabled:opacity-40 disabled:hover:scale-100"
            >
              {isSending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <ArrowUp className="h-5 w-5" />
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
