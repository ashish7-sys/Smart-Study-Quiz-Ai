import { GoogleGenAI, Type } from '@google/genai';
import { getRequestUserGeminiKey } from './requestGeminiContext.ts';

function getLessonClient(): GoogleGenAI {
  const userKey = getRequestUserGeminiKey();
  const apiKey = userKey || (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export const FAST_LESSON_MODELS = [
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
] as const;

export interface BoardAction {
  type:
    | 'highlight_question_part'
    | 'draw_triangle'
    | 'draw_shape'
    | 'write_formula_step'
    | 'highlight_element'
    | 'draw_arrow';
  payload: Record<string, any>;
}

export interface TeachingBeat {
  speechText: string;
  boardActions: BoardAction[];
}

export async function generateVoiceSyncedBoardLesson(params: {
  question: string;
  imageBase64?: string;
  imageMimeType?: string;
  language?: string;
  depthMode?: 'FOUNDATION_BEGINNER' | 'BOARD_STANDARD' | 'ADVANCED_PRO';
}): Promise<{ subject: string; extractedQuestion: string; beats: TeachingBeat[] }> {
  const ai = getLessonClient();
  const depth = params.depthMode || 'BOARD_STANDARD';
  const lang = params.language || 'Hinglish';

  const systemInstruction = `You are an expert Indian Board Exam teacher (CBSE/Bihar Board) teaching on a digital Smartboard.
Teaching Depth: ${depth}. Language: ${lang}.
RULES:
1. Never use hardcoded demo questions. Extract the real question from the photo/text first.
2. Break the explanation into 4 to 8 small sequential "beats". NEVER dump the entire solution in one beat.
3. In each beat, write natural spoken Hinglish/Hindi teacher cues like "Upar question mein dekho...", "Yahan dhyan do...", "Is step se aage..." in \`speechText\`, paired with matching \`boardActions\` (\`highlight_question_part\`, \`draw_triangle\`, \`draw_shape\`, \`write_formula_step\`, \`highlight_element\` with style \`circle\` or \`underline\`, \`draw_arrow\`).
4. Double-check all math & science logic so there is zero error.`;

  let lastError: unknown = null;

  for (const model of FAST_LESSON_MODELS) {
    try {
      const parts: any[] = [
        {
          text: `Question/Instruction: ${params.question}\nGenerate synchronized teaching beats in ${lang}.`,
        },
      ];
      if (params.imageBase64) {
        parts.push({
          inlineData: {
            mimeType: params.imageMimeType || 'image/jpeg',
            data: params.imageBase64.replace(/^data:image\/\w+;base64,/, ''),
          },
        });
      }

      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          subject: { type: Type.STRING },
          extractedQuestion: { type: Type.STRING },
          beats: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                speechText: { type: Type.STRING },
                boardActions: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      type: {
                        type: Type.STRING,
                        enum: [
                          'highlight_question_part',
                          'draw_triangle',
                          'draw_shape',
                          'write_formula_step',
                          'highlight_element',
                          'draw_arrow',
                        ],
                      },
                      payload: {
                        type: Type.OBJECT,
                        properties: {
                          targetText: { type: Type.STRING },
                          text: { type: Type.STRING },
                          formula: { type: Type.STRING },
                          label: { type: Type.STRING },
                          style: { type: Type.STRING },
                          color: { type: Type.STRING },
                          fromLabel: { type: Type.STRING },
                          toLabel: { type: Type.STRING },
                        },
                      },
                    },
                    required: ['type', 'payload'],
                  },
                },
              },
              required: ['speechText', 'boardActions'],
            },
          },
        },
        required: ['subject', 'extractedQuestion', 'beats'],
      };

      let response;
      try {
        response = await ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts }],
          config: {
            systemInstruction,
            thinkingConfig: { thinkingBudget: 0 },
            responseMimeType: 'application/json',
            responseSchema,
          },
        });
      } catch (cfgErr) {
        const msg = cfgErr instanceof Error ? cfgErr.message : String(cfgErr);
        if (/thinking|thinkingBudget|INVALID_ARGUMENT|\b400\b/i.test(msg)) {
          response = await ai.models.generateContent({
            model,
            contents: [{ role: 'user', parts }],
            config: {
              systemInstruction,
              responseMimeType: 'application/json',
              responseSchema,
            },
          });
        } else {
          throw cfgErr;
        }
      }

      const parsed = JSON.parse(response.text || '{}');
      if (Array.isArray(parsed.beats) && parsed.beats.length > 0) {
        return parsed;
      }
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError ?? new Error('Failed to generate voice-synced board lesson');
}
