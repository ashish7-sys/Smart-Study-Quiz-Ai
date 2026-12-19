import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  BookOpen,
  Camera,
  Check,
  Clock,
  Copy,
  ExternalLink,
  FileQuestion,
  Globe,
  GraduationCap,
  ImagePlus,
  Languages,
  Loader2,
  Menu,
  MessageSquare,
  PenTool,
  Play,
  Plus,
  Search,
  Sparkles,
  Square,
  Trash2,
  Video,
  Volume2,
  X,
} from 'lucide-react';
import type {
  AiChatMessage,
  AiChatSession,
  ChapterAiContext,
  QuizFile,
  StudyProfileStats,
} from '../types';
import { api } from '../services/api';
import {
  compressChatImageFile,
  extractImagesContextViaBackend,
  MAX_CHAT_IMAGES,
} from '../services/liveVisionClient';
import { compressImageForAi } from '../utils/imageCompress';
import { getApiBaseUrl } from '../utils/apiBase';
import { getPersonalGeminiKey, getPersonalKeyHeaders } from '../utils/userApiKeyStore';
import { directSendAiChat } from '../services/directUserGemini';
import type { CapturedImagePayload } from '../utils/mediaCapture';
import { RichAiText, stripRichAiMarkup } from './RichAiText';
const WhiteboardTutorModal = lazy(() =>
  import('./WhiteboardTutorModal').then((m) => ({ default: m.WhiteboardTutorModal }))
);
const JeetInteractiveTutorModal = lazy(() =>
  import('./JeetInteractiveTutorModal').then((m) => ({ default: m.JeetInteractiveTutorModal }))
);
import {
  evaluateWhiteboardAutoTrigger,
  type SavedWhiteboardSolution,
  type WhiteboardAutoTriggerReason,
  type WhiteboardInitialImage,
} from '../types/whiteboardTutor';
import {
  deleteSavedWhiteboardSolution,
  listSavedWhiteboardSolutions,
  subscribeSavedWhiteboardSolutions,
} from '../services/whiteboardSolutionsStore';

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
  chapterContext?: ChapterAiContext | null;
  onClearChapterContext?: () => void;
  pendingHandoff?: {
    id: string;
    prompt: string;
    images: CapturedImagePayload[];
    openWhiteboard?: boolean;
  } | null;
  onConsumePendingHandoff?: () => void;
}

const STARTER_PROMPTS = [
  {
    title: 'Board VVI Predictor Quiz',
    prompt: 'Bihar Board Class 10 Science ke most important VVI predicted questions ka 10-question quiz banao',
    quizMode: true,
  },
  {
    title: 'Official PYQ & Model Paper Links',
    prompt: 'Bihar Board Class 10 official model paper aur previous year question paper website link do',
    quizMode: false,
  },
  {
    title: 'Explain a concept simply',
    prompt: "Explain Newton's three laws of motion with real-life examples in simple Hindi & English.",
    quizMode: false,
  },
  {
    title: 'Quick exam revision notes',
    prompt: 'Give me crisp board-exam revision notes on Human Digestive System with key points.',
    quizMode: false,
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

function formatSolutionDuration(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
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
  chapterContext = null,
  onClearChapterContext,
  pendingHandoff = null,
  onConsumePendingHandoff,
}: AiStudyChatViewProps) {
  const [inputText, setInputText] = useState('');
  const [stagedImages, setStagedImages] = useState<CapturedImagePayload[]>([]);
  const [quizMode, setQuizMode] = useState(false);
  const [quizCount, setQuizCount] = useState(5);
  const [isSending, setIsSending] = useState(false);
  const [isPreparingImages, setIsPreparingImages] = useState(false);
  const [imageProgressText, setImageProgressText] = useState<string | null>(null);
  const [translateImageMode, setTranslateImageMode] = useState(false);
  const [imageWarning, setImageWarning] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyTab, setHistoryTab] = useState<'chats' | 'solutions'>('chats');
  const [historySearch, setHistorySearch] = useState('');
  const [savedSolutions, setSavedSolutions] = useState<SavedWhiteboardSolution[]>(() =>
    listSavedWhiteboardSolutions()
  );
  const [drawExplainMode, setDrawExplainMode] = useState(false);
  const [whiteboardState, setWhiteboardState] = useState<{
    open: boolean;
    prompt: string;
    images: WhiteboardInitialImage[];
    reason: WhiteboardAutoTriggerReason;
    savedSolution: SavedWhiteboardSolution | null;
  }>({ open: false, prompt: '', images: [], reason: 'none', savedSolution: null });
  const [jeetState, setJeetState] = useState<{
    open: boolean;
    topic: string;
    imageBase64?: string;
    imageMimeType?: string;
  }>({ open: false, topic: '' });

  const handleOpenJeetMode = async () => {
    const typed = inputText.trim();
    const lastUserText = [...messages].reverse().find((m) => m.role === 'user')?.text?.trim() || '';
    const hasImg = stagedImages.length > 0;
    const topic =
      typed ||
      lastUserText ||
      (hasImg ? 'Explain the attached question image' : chapterContext?.chapterName || '');

    if (!topic) {
      setLocalError('Enter a topic or question first to start Live AI Class (Jeet Mode).');
      textareaRef.current?.focus();
      return;
    }

    setLocalError(null);
    let imageBase64: string | undefined;
    let imageMimeType: string | undefined;
    if (hasImg) {
      const first = stagedImages[0];
      try {
        const dataUrl = first.previewUrl || `data:${first.mimeType};base64,${first.data}`;
        const compressed = await compressImageForAi(dataUrl, 1024, 0.72);
        const raw = compressed.base64.replace(/^data:[^;]+;base64,/, '');
        if (raw) {
          imageBase64 = raw;
          imageMimeType = compressed.mimeType || first.mimeType || 'image/jpeg';
        }
      } catch {
        imageBase64 = first.data;
        imageMimeType = first.mimeType || 'image/jpeg';
      }
    }

    setJeetState({ open: true, topic, imageBase64, imageMimeType });
  };

  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlRef = useRef<string | null>(null);
  const lastConsumedHandoffIdRef = useRef<string | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const handleStopGeneration = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
    setImageProgressText(null);
    setIsSending(false);
  };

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
  }, [messages, isSending, imageProgressText]);

  useEffect(() => {
    setSavedSolutions(listSavedWhiteboardSolutions());
    return subscribeSavedWhiteboardSolutions((next) => {
      setSavedSolutions(next);
    });
  }, []);

  // Apply incoming "ASK IN APP" handoff (typed prompt + selected/attached images) directly into composer!
  useEffect(() => {
    if (!pendingHandoff) return;
    if (lastConsumedHandoffIdRef.current === pendingHandoff.id) return;
    lastConsumedHandoffIdRef.current = pendingHandoff.id;

    setLocalError(null);
    setImageWarning(null);
    if (pendingHandoff.openWhiteboard) {
      setWhiteboardState({
        open: true,
        prompt:
          pendingHandoff.prompt ||
          'Please carefully inspect the attached screen image and explain step-by-step with colorful drawings on the whiteboard.',
        images: pendingHandoff.images.slice(0, 4).map((img) => ({
          data: img.data,
          mimeType: img.mimeType,
        })),
        reason: 'toggle_on',
        savedSolution: null,
      });
      onConsumePendingHandoff?.();
      return;
    }
    if (pendingHandoff.prompt) {
      setInputText(pendingHandoff.prompt);
    }
    if (pendingHandoff.images.length > 0) {
      setStagedImages(pendingHandoff.images.slice(0, MAX_CHAT_IMAGES));
    }
    onConsumePendingHandoff?.();
    window.setTimeout(() => {
      textareaRef.current?.focus();
    }, 80);
  }, [pendingHandoff, onConsumePendingHandoff]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      stopAudioPlayback();
    };
  }, []);

  const handleAttachFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setLocalError(null);
    setImageWarning(null);
    const remainingSlots = Math.max(0, MAX_CHAT_IMAGES - stagedImages.length);
    if (remainingSlots === 0) {
      setLocalError(`Maximum ${MAX_CHAT_IMAGES} images allowed per message.`);
      return;
    }
    setIsPreparingImages(true);
    try {
      const allSelected = Array.from(files);
      if (allSelected.length > remainingSlots) {
        setImageWarning(
          `Only the first ${remainingSlots} image${remainingSlots > 1 ? 's were' : ' was'} added (limit: ${MAX_CHAT_IMAGES} per message).`
        );
      }
      const selected = allSelected.slice(0, remainingSlots);
      // Compress in gentle groups of 4 (1024px, JPEG 0.72) for compact, high-speed mobile network payloads
      const compressed: CapturedImagePayload[] = [];
      for (let i = 0; i < selected.length; i += 4) {
        const chunk = selected.slice(i, i + 4);
        const batchResults = await Promise.all(
          chunk.map((f) => compressChatImageFile(f, 1024, 0.72))
        );
        compressed.push(...batchResults);
      }
      setStagedImages((prev) => [...prev, ...compressed].slice(0, MAX_CHAT_IMAGES));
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
    const rawImages = [...stagedImages];
    const shouldForceQuiz = overrideForceQuiz ?? quizMode;

    if ((!textToSend && rawImages.length === 0) || isSending) return;

    // Always compress attached images with compressImageForAi(image, 1024, 0.72) BEFORE sending
    const imagesToSend: CapturedImagePayload[] = await Promise.all(
      rawImages.map(async (img) => {
        try {
          const dataUrl = img.data.startsWith('data:')
            ? img.data
            : `data:${img.mimeType || 'image/jpeg'};base64,${img.data}`;
          const res = await compressImageForAi(dataUrl, 1024, 0.72);
          return {
            ...img,
            data: res.base64,
            mimeType: res.mimeType,
            previewUrl: `data:${res.mimeType};base64,${res.base64}`,
          };
        } catch {
          return img;
        }
      })
    );

    setLocalError(null);
    setImageWarning(null);
    const imgCount = imagesToSend.length;
    const displayUserText =
      textToSend ||
      (shouldForceQuiz
        ? `Create a ${quizCount}-question Hindi quiz from ${imgCount > 1 ? `these ${imgCount} photos` : 'this photo'}`
        : translateImageMode && imgCount > 0
          ? `Translate and explain ${imgCount > 1 ? `these ${imgCount} photos` : 'this photo'} clearly`
          : `Analyze ${imgCount > 1 ? `these ${imgCount} photos` : 'this photo'} and explain clearly`);

    // Smart Whiteboard Auto-Trigger for Main App AI Chat (unless user is creating a quiz)
    const isQuizIntent =
      shouldForceQuiz ||
      /\b(create|make|generate|build|prepare|ban[ao]|banao|banwa|taiyar)\b[\s\S]{0,45}\b(quiz|mcq|mcqs|test|mock test|practice test)\b/i.test(
        displayUserText
      ) ||
      /(क्विज़|क्विज|टेस्ट|एमसीक्यू)[\s\S]{0,25}(बनाओ|बनाइए|बनाना|बना\s*दो|तैयार\s*करो)/i.test(
        displayUserText
      );

    if (!isQuizIntent) {
      const recentUserMessages = messages.filter((m) => m.role === 'user').map((m) => m.text);
      const triggerCheck = evaluateWhiteboardAutoTrigger({
        toggleOn: drawExplainMode,
        userPrompt: displayUserText,
        recentUserMessages,
      });
      if (triggerCheck.shouldOpen) {
        setWhiteboardState({
          open: true,
          prompt: displayUserText,
          images: imagesToSend.slice(0, 4).map((img) => ({
            data: img.data,
            mimeType: img.mimeType,
          })),
          reason: triggerCheck.reason,
          savedSolution: null,
        });
        setInputText('');
        setStagedImages([]);
        if (textareaRef.current) {
          textareaRef.current.style.height = 'auto';
        }
        return;
      }
    }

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

      // Stage 1: Extract structured text from up to 20 compressed images via Backend Live API Vision (batches of 3)
      let extractedImageContext: string | undefined;
      let fallbackDirectImages: Array<{
        mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
        data: string;
        label?: string;
      }> = [];

      if (imagesToSend.length > 0) {
        const verb = translateImageMode ? 'Translating' : 'Analyzing';
        setImageProgressText(`${verb} images 1/${imagesToSend.length}...`);
        try {
          const extracted = await extractImagesContextViaBackend(
            imagesToSend.map((img) => ({
              mimeType: img.mimeType,
              data: img.data,
              label: img.label,
            })),
            (batchPayload) => api.extractChatImages(batchPayload),
            {
              isTranslateMode: translateImageMode,
              onProgress: (done, total) => {
                setImageProgressText(
                  done < total
                    ? `${verb} images ${Math.min(done + 1, total)}/${total}...`
                    : `${translateImageMode ? 'Translated' : 'Analyzed'} all ${total}/${total} images · Thinking...`
                );
              },
            }
          );
          extractedImageContext = extracted.contextBlock || undefined;
          if (extracted.failedCount > 0) {
            setImageWarning(
              `${extracted.failedCount} of ${extracted.totalCount} image${extracted.totalCount > 1 ? 's' : ''} could not be read clearly; continuing with the rest.`
            );
          }
        } catch (extractErr) {
          // Graceful backward-compatibility fallback if an older backend doesn't have /api/ai-chat/extract-images yet (<=4 images)
          const errMsg = extractErr instanceof Error ? extractErr.message : '';
          if (imagesToSend.length <= 4 && /404|older version/i.test(errMsg)) {
            fallbackDirectImages = imagesToSend.map((img) => ({
              mimeType: img.mimeType,
              data: img.data,
              label: img.label,
            }));
          } else {
            throw extractErr;
          }
        }
      }

      // Stage 2: Route Quiz Mode / explicit quiz creation prompts to structured JSON quiz engine,
      // and route all normal chat/doubt/photo questions to instant SSE streaming (gemini-2.5-flash)
      const isNaturalQuizCommand =
        !shouldForceQuiz &&
        (/\b(create|make|generate|build|prepare|ban[ao]|banao|banwa|taiyar)\b[\s\S]{0,45}\b(quiz|mcq|mcqs|test|mock test|practice test)\b/i.test(
          displayUserText
        ) ||
          /(क्विज़|क्विज|टेस्ट|एमसीक्यू)[\s\S]{0,25}(बनाओ|बनाइए|बनाना|बना\s*दो|तैयार\s*करो)/i.test(
            displayUserText
          ));

      if (!shouldForceQuiz && !isNaturalQuizCommand) {
        const aiMsgId = `chat-a-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`;

        // 1. Insert live assistant placeholder immediately for zero perceived wait
        const placeholderMsg: AiChatMessage = {
          id: aiMsgId,
          role: 'assistant',
          text: '',
          modelUsed: 'gemini-3.5-flash-lite',
          modelLabel: 'Gemini 3.5 Flash Lite',
          timestamp: new Date().toISOString(),
        };
        onSetMessages((prev) => [...prev, placeholderMsg]);

        // Always attach up to 4 high-res images directly so the multimodal vision model inspects actual pixels (diagrams, equations, graphs) alongside extracted OCR text!
        const directVisionImages =
          fallbackDirectImages.length > 0
            ? fallbackDirectImages
            : imagesToSend.slice(0, 4).map((img) => ({
                mimeType: img.mimeType,
                data: img.data,
                label: img.label,
              }));

        const streamAbort = new AbortController();
        abortControllerRef.current = streamAbort;

        try {
          const streamRes = await api.streamAiChat(
            {
              messages: apiMessages,
              images: directVisionImages,
              extractedImageContext,
              chapterContext: chapterContext ?? undefined,
            },
            {
              onChunk: (deltaText) => {
                setImageProgressText(null);
                onSetMessages((prev) =>
                  prev.map((m) => (m.id === aiMsgId ? { ...m, text: m.text + deltaText } : m))
                );
              },
              onDone: ({ modelUsed, modelLabel, chatTitle }) => {
                onSetMessages((prev) =>
                  prev.map((m) =>
                    m.id === aiMsgId
                      ? {
                          ...m,
                          text: m.text.replace(/^\s*\[\[\s*CHAT_TITLE\s*:[^\]]*\]\]\s*/i, ''),
                          modelUsed,
                          modelLabel,
                          ...(chatTitle ? { chatTitle } : {}),
                        }
                      : m
                  )
                );
              },
            },
            { signal: streamAbort.signal }
          );

          if (!streamRes.fullText.trim() && !streamAbort.signal.aborted) {
            throw new Error('No response received. Please try again.');
          }
        } catch (err) {
          const wasAborted =
            streamAbort.signal.aborted ||
            (err instanceof DOMException && err.name === 'AbortError') ||
            (err instanceof Error && err.name === 'AbortError');
          if (wasAborted) {
            onSetMessages((prev) =>
              prev.map((m) =>
                m.id === aiMsgId
                  ? m.text.trim()
                    ? m
                    : { ...m, text: 'Generation stopped.' }
                  : m
              )
            );
          } else {
            // AUTOMATIC SILENT FALLBACK: If POST /api/ai-chat/stream fails or throws on Android WebView,
            // immediately retry the same request via standard JSON POST /api/chat (the exact same reliable
            // JSON mechanism used by Hinata Pop-Up) before ever showing "Could not reach StudyQuiz AI server right now"!
            let fallbackSucceeded = false;
            try {
              const userKey = getPersonalGeminiKey();
              let fbData: {
                reply?: string;
                modelUsed?: string;
                modelLabel?: string;
                chatTitle?: string;
              } = {};
              if (userKey) {
                fbData = await directSendAiChat(
                  userKey,
                  {
                    messages: apiMessages,
                    images: directVisionImages,
                    extractedImageContext,
                    chapterContext: chapterContext ?? undefined,
                  },
                  streamAbort.signal
                );
              } else {
                const apiBase = getApiBaseUrl();
                const chatUrl = `${apiBase}/api/chat`;
                const fbRes = await fetch(chatUrl, {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', ...getPersonalKeyHeaders() },
                  body: JSON.stringify({
                    messages: apiMessages,
                    images: directVisionImages,
                    extractedImageContext,
                    chapterContext: chapterContext ?? undefined,
                    forceQuiz: false,
                  }),
                  signal: streamAbort.signal,
                });
                if (fbRes.ok) {
                  fbData = (await fbRes.json().catch(() => ({}))) as typeof fbData;
                }
              }
              if (fbData?.reply) {
                fallbackSucceeded = true;
                onSetMessages((prev) =>
                  prev.map((m) =>
                    m.id === aiMsgId
                      ? {
                          ...m,
                          text: fbData.reply!.replace(/^\s*\[\[\s*CHAT_TITLE\s*:[^\]]*\]\]\s*/i, ''),
                          modelUsed: fbData.modelUsed || 'gemini-3.5-flash-lite',
                          modelLabel: fbData.modelLabel || 'Gemini 3.5 Flash Lite',
                          ...(fbData.chatTitle ? { chatTitle: fbData.chatTitle } : {}),
                          isError: false,
                        }
                      : m
                  )
                );
              }
            } catch {
              // fallback failed
            }

            if (!fallbackSucceeded) {
              const friendlyMsg =
                err instanceof Error
                  ? err.message
                  : 'Could not reach StudyQuiz AI server right now — please try again.';

              // Preserve any partial text already streamed; otherwise show clean error bubble
              onSetMessages((prev) =>
                prev.map((m) =>
                  m.id === aiMsgId
                    ? m.text.trim()
                      ? m
                      : { ...m, text: friendlyMsg, isError: true }
                    : m
                )
              );
              setLocalError(friendlyMsg);
            }
          }
        } finally {
          if (abortControllerRef.current === streamAbort) {
            abortControllerRef.current = null;
          }
          setImageProgressText(null);
          setIsSending(false);
        }
        return;
      }

      const res = await api.sendAiChat({
        messages: apiMessages,
        images: fallbackDirectImages,
        extractedImageContext,
        forceQuiz: shouldForceQuiz,
        questionCount: shouldForceQuiz ? quizCount : undefined,
        chapterContext: chapterContext ?? undefined,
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
        sources: res.sources,
        webGrounded: res.webGrounded,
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
          : 'Too many requests right now — please wait a few seconds and try again.';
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
      abortControllerRef.current = null;
      setImageProgressText(null);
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

  const handleOpenSavedSolution = (solution: SavedWhiteboardSolution) => {
    audioRef.current?.pause();
    setSpeakingId(null);
    setHistoryOpen(false);
    const replayImages: WhiteboardInitialImage[] = [];
    if (solution.imageDataUrl) {
      const m = solution.imageDataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (m) {
        replayImages.push({ mimeType: m[1], data: m[2] });
      }
    }
    setWhiteboardState({
      open: true,
      prompt: solution.question,
      images: replayImages,
      reason: 'toggle_on',
      savedSolution: solution,
    });
  };

  const handleDeleteSavedSolution = (solutionId: string) => {
    deleteSavedWhiteboardSolution(solutionId);
    setSavedSolutions(listSavedWhiteboardSolutions());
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

  const filteredSolutions = historySearch.trim()
    ? savedSolutions.filter((sol) => {
        const q = historySearch.trim().toLowerCase();
        return (
          sol.title.toLowerCase().includes(q) ||
          sol.question.toLowerCase().includes(q) ||
          (sol.preparedSolution?.finalAnswer || '').toLowerCase().includes(q)
        );
      })
    : savedSolutions;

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
                Live Web Search · Official PYQs · Board VVI Quizzes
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

      {/* OLD CHATS & SAVED SOLUTIONS HISTORY DRAWER (Gemini / ChatGPT Style) */}
      {historyOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="fixed inset-0 z-[80] flex justify-end bg-slate-950/60 backdrop-blur-xs">
          <button
            type="button"
            aria-label="Close chat history"
            onClick={() => setHistoryOpen(false)}
            className="flex-1 cursor-default"
          />
          <aside className="flex h-full w-full max-w-xs flex-col border-l border-purple-500/30 bg-white shadow-2xl sm:max-w-sm dark:bg-[#0e0a2b]">
            <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 px-4 py-3.5 dark:border-purple-500/20">
              <div className="flex items-center gap-2">
                {historyTab === 'solutions' ? (
                  <Video className="h-4 w-4 text-fuchsia-600 dark:text-fuchsia-300" />
                ) : (
                  <MessageSquare className="h-4 w-4 text-purple-600 dark:text-cyan-300" />
                )}
                <h2 className="font-display text-sm font-bold text-slate-900 dark:text-white">
                  {historyTab === 'solutions'
                    ? `Solutions (${savedSolutions.length})`
                    : `Old Chats (${chatSessions.length})`}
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

            {/* Chats / Solutions Switcher */}
            <div className="grid grid-cols-2 gap-1.5 border-b border-slate-200/70 px-3.5 py-2.5 dark:border-purple-500/20">
              <button
                type="button"
                data-testid="aichat-history-chats-btn"
                onClick={() => setHistoryTab('chats')}
                className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-bold transition ${
                  historyTab === 'chats'
                    ? 'bg-gradient-to-r from-purple-600 to-indigo-600 text-white shadow-[0_0_12px_rgba(139,92,246,0.4)]'
                    : 'border border-slate-200 bg-slate-50 text-slate-700 hover:border-purple-400/50 dark:border-purple-500/25 dark:bg-[#171140] dark:text-indigo-200'
                }`}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                <span>Chats</span>
                <span className="rounded-md bg-black/15 px-1.5 py-0.5 text-[10px]">
                  {chatSessions.length}
                </span>
              </button>
              <button
                type="button"
                data-testid="aichat-history-solutions-btn"
                onClick={() => setHistoryTab('solutions')}
                className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 text-xs font-bold transition ${
                  historyTab === 'solutions'
                    ? 'bg-gradient-to-r from-fuchsia-600 via-purple-600 to-cyan-600 text-white shadow-[0_0_14px_rgba(217,70,239,0.45)]'
                    : 'border border-slate-200 bg-slate-50 text-slate-700 hover:border-fuchsia-400/50 dark:border-purple-500/25 dark:bg-[#171140] dark:text-indigo-200'
                }`}
              >
                <Video className="h-3.5 w-3.5" />
                <span>Solutions</span>
                <span className="rounded-md bg-black/15 px-1.5 py-0.5 text-[10px]">
                  {savedSolutions.length}
                </span>
              </button>
            </div>

            {((historyTab === 'chats' && chatSessions.length > 3) ||
              (historyTab === 'solutions' && savedSolutions.length > 2)) && (
              <div className="border-b border-slate-200/70 px-3.5 py-2.5 dark:border-purple-500/15">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-slate-400 dark:text-indigo-300/60" />
                  <input
                    type="text"
                    value={historySearch}
                    onChange={(e) => setHistorySearch(e.target.value)}
                    placeholder={
                      historyTab === 'solutions'
                        ? 'Search saved board solutions...'
                        : 'Search old chats...'
                    }
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pr-3 pl-8 text-xs text-slate-900 placeholder:text-slate-400 focus:border-purple-500 focus:outline-none dark:border-purple-500/30 dark:bg-[#1a1345] dark:text-white dark:placeholder:text-indigo-300/55 dark:focus:border-cyan-400 dark:focus:bg-[#221957] dark:focus:text-white"
                  />
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto px-3 py-3">
              {historyTab === 'solutions' ? (
                filteredSolutions.length === 0 ? (
                  <div
                    data-testid="aichat-solutions-empty"
                    className="flex flex-col items-center justify-center py-12 text-center"
                  >
                    <Video className="h-8 w-8 text-fuchsia-400/50 dark:text-fuchsia-300/45" />
                    <p className="mt-2 text-xs font-semibold text-slate-600 dark:text-indigo-200/80">
                      {savedSolutions.length === 0
                        ? 'No saved solutions yet'
                        : 'No matching solutions found'}
                    </p>
                    <p className="mt-1 max-w-[230px] text-[11px] text-slate-500 dark:text-indigo-300/60">
                      Completed Live Whiteboard lessons automatically save here so you can replay them like a video and ask follow-up doubts anytime.
                    </p>
                  </div>
                ) : (
                  <div data-testid="aichat-solutions-list" className="space-y-2">
                    {filteredSolutions.map((sol) => {
                      const stepCount =
                        sol.preparedSolution?.steps?.length ||
                        sol.events.filter((ev) => ev.kind === 'draw_command').length;
                      return (
                        <div
                          key={sol.id}
                          className="group flex items-center gap-2 rounded-2xl border border-purple-500/20 bg-slate-50/90 p-2.5 transition hover:border-fuchsia-400/55 hover:bg-purple-50/70 dark:bg-[#15103d]/90 dark:hover:bg-[#1f1759]"
                        >
                          <button
                            type="button"
                            onClick={() => handleOpenSavedSolution(sol)}
                            aria-label={`Replay solution ${sol.title}`}
                            className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                          >
                            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-fuchsia-500 via-purple-600 to-cyan-500 text-white shadow-[0_0_12px_rgba(168,85,247,0.45)]">
                              <Play className="ml-0.5 h-4 w-4" />
                            </span>
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-bold text-slate-900 dark:text-white">
                                {sol.title || sol.question}
                              </p>
                              <p className="mt-0.5 line-clamp-1 text-[11px] text-slate-600 dark:text-indigo-200/70">
                                {sol.question}
                              </p>
                              <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-slate-500 dark:text-indigo-300/65">
                                <span className="inline-flex items-center gap-0.5 font-mono font-semibold text-cyan-700 dark:text-cyan-300">
                                  <Clock className="h-2.5 w-2.5" />
                                  {formatSolutionDuration(sol.durationMs)}
                                </span>
                                {stepCount > 0 && (
                                  <>
                                    <span>·</span>
                                    <span>{stepCount} steps</span>
                                  </>
                                )}
                                <span>·</span>
                                <span>{formatChatSessionDate(sol.updatedAt || sol.createdAt)}</span>
                              </div>
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeleteSavedSolution(sol.id);
                            }}
                            aria-label={`Delete solution ${sol.title}`}
                            title="Delete solution"
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 opacity-80 hover:bg-rose-500/15 hover:text-rose-500 hover:opacity-100 dark:text-indigo-300/60 dark:hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )
              ) : filteredSessions.length === 0 ? (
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
        </div>,
          document.body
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
                Ask any doubt, search official Board PYQs &amp; verified links via live web access, upload notes/photos, or generate VVI predicted CBT quizzes.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {(chapterContext
                ? [
                    {
                      title: 'Explain this chapter simply',
                      prompt: `Explain Chapter ${chapterContext.chapterNumber}: "${chapterContext.chapterName}" (${chapterContext.classLabel} ${chapterContext.boardName}) in very simple step-by-step language with real-life examples.`,
                      quizMode: false,
                    },
                    {
                      title: 'Most important exam questions',
                      prompt: `Give me the most important board exam questions and crisp answers from Chapter ${chapterContext.chapterNumber}: "${chapterContext.chapterName}" (${chapterContext.boardName}).`,
                      quizMode: false,
                    },
                    {
                      title: 'Quick formula & revision summary',
                      prompt: `Give me a quick 5-minute revision sheet with key definitions, formulas, and facts for "${chapterContext.chapterName}".`,
                      quizMode: false,
                    },
                    {
                      title: 'Create 10-Q chapter practice quiz',
                      prompt: `Create a 10-question board exam MCQ quiz from Chapter ${chapterContext.chapterNumber}: "${chapterContext.chapterName}" (${chapterContext.classLabel} ${chapterContext.boardName}).`,
                      quizMode: true,
                    },
                  ]
                : STARTER_PROMPTS
              ).map((item) => (
                <button
                  key={item.title}
                  type="button"
                  data-radius="16"
                  onClick={() => void sendMessage(item.prompt, item.quizMode)}
                  className="glow-target glass-card group flex flex-col items-start justify-between rounded-2xl p-3.5 text-left transition-all hover:-translate-y-0.5 hover:border-purple-400/60"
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
          <div className="mx-auto w-full max-w-4xl space-y-5 pb-4">
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <div
                  key={msg.id}
                  data-testid={isUser ? 'aichat-user-msg' : 'aichat-assistant-msg'}
                  className={`flex ${isUser ? 'justify-end' : 'w-full justify-start'}`}
                >
                  <div
                    className={`min-w-0 ${
                      isUser
                        ? 'max-w-[88%] sm:max-w-[82%] rounded-3xl rounded-tr-lg bg-gradient-to-br from-purple-600 to-indigo-600 px-4 py-3 text-sm text-white shadow-[0_8px_24px_-8px_rgba(124,58,237,0.65)]'
                        : msg.isError
                          ? 'w-full rounded-2xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-700 dark:text-rose-200'
                          : 'w-full rounded-3xl border border-slate-200/80 bg-white/90 px-4 py-3.5 text-sm text-slate-800 shadow-xs sm:px-5 dark:border-purple-500/25 dark:bg-[#130f34]/90 dark:text-indigo-50'
                    }`}
                  >
                    {!isUser && (
                      <div
                        data-testid="aichat-assistant-header"
                        className="mb-2 flex items-center gap-2"
                      >
                        <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-fuchsia-500 via-purple-600 to-cyan-500 text-white shadow-[0_0_12px_rgba(168,85,247,0.45)]">
                          <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                        </div>
                        <span className="text-xs font-extrabold tracking-wide text-purple-700 dark:text-cyan-200">
                          StudyQuiz AI
                        </span>
                      </div>
                    )}
                    {/* User Attached Photo Thumbnails */}
                    {msg.imagePreviews && msg.imagePreviews.length > 0 && (
                      <div className="mb-2.5 flex flex-wrap gap-1.5">
                        {msg.imagePreviews.map((url, idx) => (
                          <img
                            key={`${msg.id}-img-${idx}`}
                            src={url}
                            alt={`Attached study photo ${idx + 1}`}
                            referrerPolicy="no-referrer"
                            className={`rounded-xl border border-white/25 object-cover ${
                              msg.imagePreviews && msg.imagePreviews.length > 4
                                ? 'h-16 w-16 sm:h-20 sm:w-20'
                                : 'h-24 w-28'
                            }`}
                          />
                        ))}
                      </div>
                    )}

                    {/* Message Body */}
                    <div className="font-devanagari break-words text-[14px]">
                      {isUser ? (
                        <p className="whitespace-pre-wrap leading-relaxed">{msg.text}</p>
                      ) : msg.text.trim() ? (
                        <RichAiText
                          content={msg.text.replace(/^\s*\[\[\s*CHAT_TITLE\s*:[^\]]*\]\]\s*/i, '')}
                        />
                      ) : (
                        <div className="flex items-center gap-2 py-0.5 text-xs font-medium text-slate-500 dark:text-indigo-200/80">
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-400" aria-hidden="true" />
                          <span>{imageProgressText || 'StudyQuiz AI is responding...'}</span>
                        </div>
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

                    {/* Verified Live Google Search Sources (Zero Fake Links) */}
                    {!isUser && !msg.isError && msg.sources && msg.sources.length > 0 && (
                      <div className="mt-3 rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-2.5 dark:border-cyan-400/25 dark:bg-cyan-950/25">
                        <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold text-emerald-700 dark:text-cyan-300">
                          <Globe className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>Verified Web Sources ({msg.sources.length})</span>
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {msg.sources.map((src, sIdx) => (
                            <a
                              key={`${msg.id}-src-${sIdx}`}
                              href={src.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex max-w-full items-center gap-1 rounded-xl border border-emerald-500/30 bg-white/80 px-2.5 py-1 text-[11px] font-medium text-slate-700 transition hover:border-cyan-400 hover:text-cyan-700 dark:border-cyan-400/25 dark:bg-[#17123f]/90 dark:text-indigo-100 dark:hover:border-cyan-300 dark:hover:text-cyan-200"
                            >
                              <span className="max-w-[200px] truncate">{src.title}</span>
                              <ExternalLink className="h-3 w-3 shrink-0 opacity-75" aria-hidden="true" />
                            </a>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Assistant Utility Footer: Copy, Listen, Web Grounded & Model Badge */}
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

                        <div className="flex items-center gap-2">
                          {msg.webGrounded && (
                            <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:bg-cyan-500/15 dark:text-cyan-300">
                              <Globe className="h-2.5 w-2.5" aria-hidden="true" />
                              <span>Web Verified</span>
                            </span>
                          )}
                          {(msg.modelLabel || msg.modelUsed) && (
                            <span
                              title={msg.modelUsed}
                              className="font-mono text-[10px] text-slate-400 dark:text-cyan-300/75"
                            >
                              {msg.modelLabel || msg.modelUsed}
                            </span>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {isSending && messages[messages.length - 1]?.role !== 'assistant' && (
              <div className="w-full rounded-3xl border border-slate-200/80 bg-white/85 px-4 py-3.5 text-xs font-medium text-slate-600 dark:border-purple-500/25 dark:bg-[#130f34]/90 dark:text-indigo-200">
                <div className="mb-2 flex items-center gap-2">
                  <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-fuchsia-500 via-purple-600 to-cyan-500 text-white">
                    <Sparkles className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
                  </div>
                  <span className="text-xs font-extrabold tracking-wide text-purple-700 dark:text-cyan-200">
                    StudyQuiz AI
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin text-cyan-400" aria-hidden="true" />
                  <span>
                    {imageProgressText
                      ? imageProgressText
                      : quizMode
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
        <div className="mx-auto w-full max-w-4xl">
          {chapterContext && (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-2xl border border-fuchsia-400/40 bg-gradient-to-r from-purple-900/25 via-fuchsia-900/20 to-rose-900/20 px-3 py-2 text-xs dark:border-fuchsia-400/40 dark:bg-[#190e38]/90">
              <div className="flex min-w-0 items-center gap-2">
                <BookOpen className="h-4 w-4 shrink-0 text-fuchsia-500 dark:text-fuchsia-300" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="truncate font-bold text-slate-900 dark:text-white">
                    Ch {chapterContext.chapterNumber}: {chapterContext.chapterName}
                  </p>
                  <p className="truncate text-[10px] text-slate-600 dark:text-indigo-200/75">
                    {chapterContext.classLabel} · {chapterContext.boardName} · {chapterContext.subjectName}
                    {chapterContext.partName ? ` · ${chapterContext.partName}` : ''}
                  </p>
                </div>
              </div>
              {onClearChapterContext && (
                <button
                  type="button"
                  onClick={onClearChapterContext}
                  aria-label="Clear chapter context"
                  title="Clear chapter context"
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 dark:text-indigo-200/75 dark:hover:bg-white/10 dark:hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}

          {localError && (
            <p className="mb-2 text-xs font-medium text-rose-600 dark:text-rose-300">{localError}</p>
          )}

          {imageWarning && (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-amber-400/35 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-800 dark:text-amber-200">
              <span>{imageWarning}</span>
              <button
                type="button"
                onClick={() => setImageWarning(null)}
                aria-label="Dismiss image warning"
                className="shrink-0 rounded-md p-0.5 hover:bg-amber-500/20"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Staged Photos Preview (up to 20 compressed images) */}
          {stagedImages.length > 0 && (
            <div className="mb-2.5 rounded-2xl border border-purple-500/25 bg-slate-100/75 p-2 dark:bg-[#110d30]/80">
              <div className="mb-1.5 flex items-center justify-between px-1 text-[11px] font-semibold text-slate-600 dark:text-indigo-200">
                <span>
                  {stagedImages.length}/{MAX_CHAT_IMAGES} image{stagedImages.length > 1 ? 's' : ''} attached
                </span>
                {stagedImages.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setStagedImages([])}
                    className="text-[11px] font-semibold text-rose-600 hover:underline dark:text-rose-300"
                  >
                    Clear all
                  </button>
                )}
              </div>
              <div className="flex max-h-32 flex-wrap gap-1.5 overflow-y-auto pr-0.5">
                {stagedImages.map((img, idx) => (
                  <div
                    key={`${img.label}-${idx}`}
                    className="relative h-14 w-16 shrink-0 overflow-hidden rounded-xl border border-purple-400/40 bg-slate-100 dark:bg-[#141038]"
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
                      className="absolute top-0.5 right-0.5 flex h-4.5 w-4.5 items-center justify-center rounded-full bg-slate-950/80 text-white hover:bg-rose-600"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Quick Mode Bar ABOVE Main App AI Chat Input: Explain Step by step with drawing + Create Quiz + Translate Image */}
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                role="switch"
                aria-checked={drawExplainMode}
                data-testid="aichat-whiteboard-toggle"
                onClick={() => setDrawExplainMode((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-[11px] font-bold transition-colors ${
                  drawExplainMode
                    ? 'bg-gradient-to-r from-[#7c3aed] via-[#c026d3] to-[#06b6d4] text-white shadow-[0_0_16px_rgba(217,70,239,0.45)]'
                    : 'border border-purple-400/35 bg-purple-950/10 text-purple-700 hover:border-fuchsia-400 dark:border-purple-400/35 dark:bg-[#171142] dark:text-indigo-100'
                }`}
              >
                <PenTool className="h-3.5 w-3.5" aria-hidden="true" />
                <span>
                  {drawExplainMode
                    ? 'Explain Step by step with drawing: ON'
                    : 'Explain Step by step with drawing'}
                </span>
              </button>

              <button
                type="button"
                data-testid="aichat-jeet-btn"
                onClick={() => void handleOpenJeetMode()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/45 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-bold text-emerald-700 transition-colors hover:border-emerald-400 hover:bg-emerald-500/25 dark:border-emerald-400/40 dark:bg-emerald-500/15 dark:text-emerald-200 dark:hover:text-white"
              >
                <GraduationCap className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Start Live AI Class (Jeet Mode)</span>
              </button>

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

              <button
                type="button"
                aria-pressed={translateImageMode}
                onClick={() => setTranslateImageMode((v) => !v)}
                title="Extract and translate text from attached images"
                className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                  translateImageMode
                    ? 'bg-gradient-to-r from-fuchsia-600 to-indigo-600 text-white shadow-[0_0_12px_rgba(192,38,211,0.35)]'
                    : 'border border-slate-200 bg-slate-100 text-slate-600 hover:border-purple-400 dark:border-purple-500/25 dark:bg-[#141038] dark:text-indigo-200'
                }`}
              >
                <Languages className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{translateImageMode ? 'Translate Image: ON' : 'Translate Image Text'}</span>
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
              <span className="text-[11px] text-cyan-500">Preparing high-res photos...</span>
            )}
          </div>

          {/* Main Input Pill */}
          <div
            data-radius="24"
            className="glow-target flex items-end gap-1.5 rounded-3xl border border-slate-300 bg-slate-50 px-2.5 py-2 focus-within:border-purple-500 dark:border-purple-500/35 dark:bg-[#141038] dark:focus-within:border-cyan-400/70"
          >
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
              data-testid="aichat-prompt-input"
              value={inputText}
              onChange={handleTextareaChange}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !isSending) {
                  e.preventDefault();
                  void sendMessage();
                }
              }}
              placeholder={
                quizMode
                  ? 'Enter quiz topic or chapter...'
                  : 'Ask StudyQuiz AI anything...'
              }
              className="max-h-44 min-h-[36px] flex-1 resize-none overflow-y-auto bg-transparent py-2 text-sm leading-5 text-slate-900 placeholder:truncate placeholder:text-slate-400 focus:outline-none dark:text-white dark:placeholder:text-indigo-300/60"
            />

            {isSending ? (
              <button
                type="button"
                data-testid="aichat-stop-btn"
                onClick={handleStopGeneration}
                aria-label="Stop generation"
                title="Stop generating"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-rose-500 to-fuchsia-600 text-white shadow-[0_0_14px_rgba(244,63,94,0.5)] transition-transform hover:scale-105 active:scale-95"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="button"
                data-testid="aichat-send-btn"
                data-radius="999"
                onClick={() => void sendMessage()}
                disabled={!inputText.trim() && stagedImages.length === 0}
                aria-label="Send message"
                className="glow-target flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-fuchsia-500 via-purple-600 to-cyan-500 text-white shadow-[0_0_16px_rgba(168,85,247,0.55)] transition-transform hover:scale-105 active:scale-95 disabled:opacity-40 disabled:hover:scale-100"
              >
                <ArrowUp className="h-5 w-5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Classroom Smartboard Interactive Whiteboard Tutor Modal (loaded on demand) */}
      {whiteboardState.open &&
        typeof document !== 'undefined' &&
        createPortal(
          <Suspense fallback={null}>
            <WhiteboardTutorModal
              isOpen={whiteboardState.open}
              onClose={() =>
                setWhiteboardState((prev) => ({ ...prev, open: false, savedSolution: null }))
              }
              initialPrompt={whiteboardState.prompt}
              initialImages={whiteboardState.images}
              triggerReason={whiteboardState.reason}
              savedSolution={whiteboardState.savedSolution}
              onSolutionSaved={() => {
                setSavedSolutions(listSavedWhiteboardSolutions());
              }}
              studentContext={{
                studentName: userName || undefined,
                classLabel: chapterContext?.classLabel || undefined,
                boardLabel: chapterContext?.boardName || undefined,
                subject: chapterContext?.subjectName || undefined,
                chapter: chapterContext?.chapterName || undefined,
              }}
            />
          </Suspense>,
          document.body
        )}

      {jeetState.open &&
        typeof document !== 'undefined' &&
        createPortal(
          <Suspense fallback={null}>
            <JeetInteractiveTutorModal
              isOpen={jeetState.open}
              onClose={() => setJeetState((prev) => ({ ...prev, open: false }))}
              topic={jeetState.topic}
              classLevel={chapterContext?.classLabel || 'Class 10 / JEE Foundation'}
              language="Hinglish"
              imageBase64={jeetState.imageBase64}
              imageMimeType={jeetState.imageMimeType}
            />
          </Suspense>,
          document.body
        )}
    </div>
  );
}
