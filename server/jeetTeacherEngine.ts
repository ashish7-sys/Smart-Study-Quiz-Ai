import { GoogleGenAI, Type } from '@google/genai';
import { createGeminiClientForRequest } from './aiClientFactory.ts';
import { getRequestUserGeminiKey } from './requestGeminiContext.ts';

export const TEACHER_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
] as const;

export interface LectureScene {
  sceneNumber: number;
  title: string;
  speechText: string;
  boardSteps: string[];
  highlightTerms: string[];
  simulationSvg?: string;
  comprehensionCheck?: {
    question: string;
    options: string[];
    correctIndex: number;
    explanation: string;
  };
}

export interface InteractiveLecturePayload {
  topicTitle: string;
  subject: string;
  level: string;
  scenes: LectureScene[];
}

export interface JeetClientLike {
  models: {
    generateContent: (params: {
      model: string;
      contents: unknown;
      config?: Record<string, unknown>;
    }) => Promise<{ text?: string }>;
  };
}

const MAX_CACHE_ENTRIES = 200;
const lectureCache = new Map<string, InteractiveLecturePayload>();

function setCachedLecture(key: string, payload: InteractiveLecturePayload): void {
  if (lectureCache.has(key)) {
    lectureCache.delete(key);
  } else if (lectureCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = lectureCache.keys().next().value;
    if (oldestKey !== undefined) {
      lectureCache.delete(oldestKey);
    }
  }
  lectureCache.set(key, payload);
}

export function clearLectureCache(): void {
  lectureCache.clear();
}

function getClient(userApiKey?: string): GoogleGenAI {
  const resolvedUserKey = (userApiKey || '').trim() || getRequestUserGeminiKey();
  return createGeminiClientForRequest(resolvedUserKey, { apiVersion: 'v1beta' }).ai;
}

function stripDangerousSvgContent(rawSvg: string): string {
  return rawSvg
    // Strip executable or embedded-HTML containers
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<script[\s\S]*?\/?>/gi, '')
    .replace(/<foreignObject[\s\S]*?>[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<iframe[\s\S]*?>[\s\S]*?<\/iframe>/gi, '')
    .replace(/<object[\s\S]*?>[\s\S]*?<\/object>/gi, '')
    .replace(/<embed[\s\S]*?\/?>/gi, '')
    .replace(/<style[\s\S]*?>[\s\S]*?<\/style>/gi, '')
    // Strip inline event handlers (double-quoted, single-quoted, or unquoted)
    .replace(/\son[a-z]+\s*=\s*"[^"]*"/gi, '')
    .replace(/\son[a-z]+\s*=\s*'[^']*'/gi, '')
    .replace(/\son[a-z]+\s*=\s*[^\s>]+/gi, '')
    // Strip dangerous URL schemes in href/xlink:href/src
    .replace(
      /\s(?:xlink:)?(?:href|src)\s*=\s*(?:"\s*(?:javascript|vbscript|data):[^"]*"|'\s*(?:javascript|vbscript|data):[^']*')/gi,
      ''
    );
}

export function sanitizeSvg(rawSvg?: string): string | undefined {
  if (!rawSvg || typeof rawSvg !== 'string') return undefined;
  let trimmed = rawSvg.trim();
  // Strip outer markdown code fences if a model wrapped the SVG
  const fenceMatch = trimmed.match(/```(?:svg|xml|html)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    trimmed = fenceMatch[1].trim();
  }
  const svgStart = trimmed.search(/<svg[\s>]/i);
  const svgEnd = trimmed.toLowerCase().lastIndexOf('</svg>');
  if (svgStart === -1 || svgEnd === -1 || svgEnd <= svgStart) return undefined;
  trimmed = trimmed.slice(svgStart, svgEnd + '</svg>'.length).trim();

  const cleaned = stripDangerousSvgContent(trimmed);
  if (!/^<svg[\s>]/i.test(cleaned) || !/<\/svg>$/i.test(cleaned)) {
    return undefined;
  }

  // Ensure XML namespace, responsive viewBox scaling, and dark cosmic #070518 background
  // so isolated <img> data-URI diagrams never crop or show white boxes on any WebView.
  let normalized = cleaned;
  const openTagEnd = normalized.indexOf('>');
  if (openTagEnd !== -1) {
    let openTag = normalized.slice(0, openTagEnd + 1);
    let body = normalized.slice(openTagEnd + 1);

    if (!/xmlns\s*=/i.test(openTag)) {
      openTag = openTag.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
    }
    if (!/\bviewBox\s*=/i.test(openTag)) {
      openTag = openTag.replace(/>$/, ' viewBox="0 0 360 180">');
    }
    if (!/\bpreserveAspectRatio\s*=/i.test(openTag)) {
      openTag = openTag.replace(/>$/, ' preserveAspectRatio="xMidYMid meet">');
    }
    if (/\bwidth\s*=/i.test(openTag)) {
      openTag = openTag.replace(/\bwidth\s*=\s*(?:"[^"]*"|'[^']*')/i, 'width="100%"');
    } else {
      openTag = openTag.replace(/>$/, ' width="100%">');
    }
    if (/\bheight\s*=/i.test(openTag)) {
      openTag = openTag.replace(/\bheight\s*=\s*(?:"[^"]*"|'[^']*')/i, 'height="auto"');
    } else {
      openTag = openTag.replace(/>$/, ' height="auto">');
    }
    // Replace bright white canvas fills on background rects with dark cosmic #070518
    body = body.replace(
      /(<rect\b[^>]*\bfill\s*=\s*)(["'])(?:#fff|#ffffff|white|rgb\(\s*255\s*,\s*255\s*,\s*255\s*\))\2/gi,
      '$1"#070518"'
    );
    if (!/<rect\b[^>]*\bfill\s*=\s*["']#070518["']/i.test(body.slice(0, 220))) {
      body = `<rect x="0" y="0" width="100%" height="100%" fill="#070518"/>${body}`;
    }
    normalized = openTag + body;
  }
  return normalized;
}

function parseJsonResponse<T>(rawText: string): T {
  const trimmed = String(rawText || '').trim();
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenceMatch && fenceMatch[1] ? fenceMatch[1] : trimmed).trim();
  try {
    return JSON.parse(candidate) as T;
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1)) as T;
    }
    throw new Error('Invalid JSON returned by teacher model');
  }
}

export async function generateInteractiveLecture(params: {
  topic: string;
  classLevel?: string;
  language?: string;
  imageBase64?: string;
  imageMimeType?: string;
  userApiKey?: string;
  aiClient?: JeetClientLike;
}): Promise<InteractiveLecturePayload> {
  const topicClean = (params.topic || '').trim();
  const hasImage = Boolean(params.imageBase64 && params.imageBase64.trim());
  if (!topicClean && !hasImage) {
    throw new Error('Topic or question image is required');
  }

  const level = (params.classLevel || 'Class 10 / JEE Foundation').trim();
  const lang = (params.language || 'Hinglish').trim();
  const cacheKey = `${level.toLowerCase()}::${lang.toLowerCase()}::${topicClean.toLowerCase()}`;

  if (!hasImage && lectureCache.has(cacheKey)) {
    return lectureCache.get(cacheKey)!;
  }

  const systemInstruction = `You are a JEET-style Personal AI Teacher for Indian Class 10 Board & JEE students.
Language: ${lang}. Target Level: ${level}.
Teach like a real classroom teacher sitting next to the student:
1. Break the lesson into 4 to 6 progressive scenes (\`scenes\`).
2. In each scene, write warm, natural spoken teacher narration in \`speechText\` using pointer phrases ("Yahan board par dekho...", "Is formula par dhyan do...").
3. Put crisp, step-by-step equations/points in \`boardSteps\` (2-4 short lines per scene) and key terms to circle/underline in \`highlightTerms\`.
4. Whenever a diagram helps (triangle, motion, circuit, graph, ray diagram, molecular structure), generate a clean, self-contained dark-theme inline \`<svg viewBox="0 0 360 180" xmlns="http://www.w3.org/2000/svg">...</svg>\` in \`simulationSvg\` using bright neon strokes (#38bdf8, #fbbf24, #f472b6, #34d399) and white labels (#ffffff).
5. On Scene 2 and the final Scene, include a \`comprehensionCheck\` MCQ so the teacher pauses and verifies if the student understood before moving ahead.
6. Double-check all math & science calculations so there is ZERO error.`;

  const ai: JeetClientLike = params.aiClient ?? (getClient(params.userApiKey) as unknown as JeetClientLike);
  let lastError: unknown = null;

  for (const model of TEACHER_MODELS) {
    try {
      const parts: Array<Record<string, unknown>> = [
        {
          text: `Teach this topic/question step-by-step in ${lang} for ${level}: ${topicClean || 'Explain the attached image question.'}`,
        },
      ];

      if (hasImage && params.imageBase64) {
        const mime = params.imageMimeType && /^image\/[\w+.-]+$/i.test(params.imageMimeType)
          ? params.imageMimeType
          : 'image/jpeg';
        parts.push({
          inlineData: {
            mimeType: mime,
            data: params.imageBase64.replace(/^data:image\/[\w+.-]+;base64,/i, '').trim(),
          },
        });
      }

      const response = await ai.models.generateContent({
        model,
        contents: [{ role: 'user', parts }],
        config: {
          systemInstruction,
          thinkingConfig: { thinkingBudget: 0 },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              topicTitle: { type: Type.STRING },
              subject: { type: Type.STRING },
              level: { type: Type.STRING },
              scenes: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    sceneNumber: { type: Type.NUMBER },
                    title: { type: Type.STRING },
                    speechText: { type: Type.STRING },
                    boardSteps: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    highlightTerms: {
                      type: Type.ARRAY,
                      items: { type: Type.STRING },
                    },
                    simulationSvg: { type: Type.STRING },
                    comprehensionCheck: {
                      type: Type.OBJECT,
                      properties: {
                        question: { type: Type.STRING },
                        options: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                        correctIndex: { type: Type.NUMBER },
                        explanation: { type: Type.STRING },
                      },
                      required: ['question', 'options', 'correctIndex', 'explanation'],
                    },
                  },
                  required: ['sceneNumber', 'title', 'speechText', 'boardSteps', 'highlightTerms'],
                },
              },
            },
            required: ['topicTitle', 'subject', 'level', 'scenes'],
          },
        },
      });

      const parsed = parseJsonResponse<InteractiveLecturePayload>(response.text || '{}');
      if (Array.isArray(parsed.scenes) && parsed.scenes.length > 0) {
        const normalized: InteractiveLecturePayload = {
          topicTitle: String(parsed.topicTitle || topicClean || 'Interactive Lesson').trim(),
          subject: String(parsed.subject || 'General').trim(),
          level: String(parsed.level || level).trim(),
          scenes: parsed.scenes.map((sc, idx) => ({
            sceneNumber: idx + 1,
            title: String(sc.title || `Step ${idx + 1}`).trim(),
            speechText: String(sc.speechText || '').trim(),
            boardSteps: Array.isArray(sc.boardSteps)
              ? sc.boardSteps.map((s) => String(s || '').trim()).filter(Boolean)
              : [],
            highlightTerms: Array.isArray(sc.highlightTerms)
              ? sc.highlightTerms.map((t) => String(t || '').trim()).filter(Boolean)
              : [],
            simulationSvg: sanitizeSvg(sc.simulationSvg),
            comprehensionCheck:
              sc.comprehensionCheck &&
              typeof sc.comprehensionCheck.question === 'string' &&
              Array.isArray(sc.comprehensionCheck.options) &&
              sc.comprehensionCheck.options.length >= 2
                ? {
                    question: sc.comprehensionCheck.question.trim(),
                    options: sc.comprehensionCheck.options.slice(0, 4).map((o) => String(o || '').trim()),
                    correctIndex: Math.min(
                      Math.max(0, Number(sc.comprehensionCheck.correctIndex) || 0),
                      Math.min(4, sc.comprehensionCheck.options.length) - 1
                    ),
                    explanation: String(sc.comprehensionCheck.explanation || '').trim(),
                  }
                : undefined,
          })),
        };

        if (!hasImage) {
          setCachedLecture(cacheKey, normalized);
        }
        return normalized;
      }
    } catch (err) {
      lastError = err;
      console.warn(
        `[JeetTeacherEngine] Model ${model} failed for lecture:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error('Could not generate interactive lecture');
}

export async function answerLectureBargeInDoubt(params: {
  topicTitle: string;
  currentSceneTitle: string;
  currentBoardSteps: string[];
  doubtQuestion: string;
  language?: string;
  userApiKey?: string;
  aiClient?: JeetClientLike;
}): Promise<{
  speechReply: string;
  addedBoardNote: string;
  highlightTerm: string;
}> {
  const ai: JeetClientLike = params.aiClient ?? (getClient(params.userApiKey) as unknown as JeetClientLike);
  const lang = (params.language || 'Hinglish').trim();
  const doubtClean = (params.doubtQuestion || '').trim();
  if (!doubtClean) {
    throw new Error('Doubt question is required');
  }

  for (const model of TEACHER_MODELS) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: `Topic: ${params.topicTitle}
Current Board Step (${params.currentSceneTitle}):
${(params.currentBoardSteps || []).join('\n')}
Student interrupted with doubt: "${doubtClean}"
Reply clearly in ${lang} like a supportive teacher, give a short board note to pin on the board, and name the exact term on the board to circle.`,
              },
            ],
          },
        ],
        config: {
          thinkingConfig: { thinkingBudget: 0 },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              speechReply: { type: Type.STRING },
              addedBoardNote: { type: Type.STRING },
              highlightTerm: { type: Type.STRING },
            },
            required: ['speechReply', 'addedBoardNote', 'highlightTerm'],
          },
        },
      });

      const parsed = parseJsonResponse<{
        speechReply?: string;
        addedBoardNote?: string;
        highlightTerm?: string;
      }>(response.text || '{}');
      if (parsed.speechReply && String(parsed.speechReply).trim()) {
        return {
          speechReply: String(parsed.speechReply).trim(),
          addedBoardNote:
            String(parsed.addedBoardNote || '').trim() || `Doubt Clarified: ${doubtClean}`,
          highlightTerm:
            String(parsed.highlightTerm || '').trim() || params.currentBoardSteps?.[0] || '',
        };
      }
    } catch {
      // Fall through to next model
    }
  }

  return {
    speechReply: 'Chalo is step ko phir se aasan tareeke se samajhte hain.',
    addedBoardNote: `Doubt Clarified: ${doubtClean}`,
    highlightTerm: params.currentBoardSteps?.[0] || '',
  };
}
