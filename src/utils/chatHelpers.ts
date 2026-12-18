export function generateInstantChatTitle(firstMessage: string): string {
  const cleaned = firstMessage
    .replace(/```[\s\S]*?```/g, '')
    .replace(/[^\p{L}\p{M}\p{N}\s+\-=^()/.?]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Study Doubt Session';
  const words = cleaned.split(' ').slice(0, 5).join(' ');
  return words.length > 36 ? `${words.slice(0, 35)}…` : words;
}
