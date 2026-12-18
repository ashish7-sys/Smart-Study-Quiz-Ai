export const FAST_CHAT_MODELS = [
  'gemini-3.5-flash-lite', // 15 RPM, 250K TPM - fastest first token
  'gemini-3.1-flash-lite', // 15 RPM, 250K TPM - instant backup
  'gemini-3.8-flash',      // 5 RPM, 250K TPM - deeper reasoning backup
] as const;

export const HEAVY_GENERATION_MODELS = [
  'gemini-3.8-flash',
  'gemini-4-hydrogen',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
] as const;

export function trimChatHistory<T extends { role: string; text?: string }>(
  messages: T[],
  maxTurns = 8
): T[] {
  if (!Array.isArray(messages) || messages.length <= maxTurns) return messages;
  return messages.slice(-maxTurns);
}
