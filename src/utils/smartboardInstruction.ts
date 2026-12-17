export interface SeparatedImagePrompt {
  /** Short language/style directive such as "hindi me explain karo" or "solve karo" */
  userInstruction: string;
  /** Empty string when prompt is a short directive so the QUESTION card waits for Vision OCR */
  questionCardFallback: string;
  /** True when typed text is purely a user directive/language preference rather than a question */
  isPureInstruction: boolean;
}

const GENERIC_PLACEHOLDER_RE =
  /^(analyze this photo|solve the question shown|please carefully inspect the attached|analyze selected image|analyze \d+ attached images|explain this clearly step by step on the ai smartboard\.?)$/i;

const LANGUAGE_OR_STYLE_COMMAND_RE =
  /^(?:please\s+)?(?:(?:in\s+)?(?:hindi|hinglish|english|simple|easy|basic|short|detailed|step\s*by\s*step)\s*(?:me|mein|m|main)?\s*)?(?:explain|solve|samjhao|samjha\s*do|batao|bata\s*do|hal\s*karo|kro|karo|dikhao|padhao|teach|answer|solution|solve\s*it|explain\s*it|explain\s*this|solve\s*this)(?:\s*(?:karo|kro|do|de|plz|please|in\s+hindi|in\s+english|hindi\s+me|hindi\s+mein|english\s+me|step\s+by\s+step|clearly|bilkul\s+basic\s+se|basic\s+se))*[.?!\s]*$/i;

const PURE_LANGUAGE_ONLY_RE =
  /^(?:in\s+)?(?:hindi|hinglish|english)(?:\s+(?:me|mein|please|plz))?[.?!\s]*$/i;

/**
 * Keeps user language/style directives (e.g. "hindi me explain karo", "solve karo") strictly
 * separated as `userInstruction` when an image is attached, preventing them from hijacking the
 * top QUESTION card or causing AI models to confuse the command for the actual problem text.
 */
export function separateImagePromptInstruction(
  rawPrompt: string | undefined | null,
  hasImages: boolean
): SeparatedImagePrompt {
  const cleaned = String(rawPrompt || '').trim();
  if (!cleaned) {
    return {
      userInstruction: '',
      questionCardFallback: '',
      isPureInstruction: true,
    };
  }

  if (GENERIC_PLACEHOLDER_RE.test(cleaned)) {
    return {
      userInstruction: cleaned,
      questionCardFallback: '',
      isPureInstruction: true,
    };
  }

  if (!hasImages) {
    return {
      userInstruction: '',
      questionCardFallback: cleaned,
      isPureInstruction: false,
    };
  }

  const normalized = cleaned.replace(/\s+/g, ' ').trim();
  const hasMathOperatorsOrDigits = /[=+\-*/^√²³πθ]|\d{2,}/.test(normalized);
  const looksLikeDirective =
    !hasMathOperatorsOrDigits &&
    (LANGUAGE_OR_STYLE_COMMAND_RE.test(normalized) ||
      PURE_LANGUAGE_ONLY_RE.test(normalized) ||
      (normalized.length <= 52 &&
        /(hindi|hinglish|english|samjhao|explain|solve|batao|hal\s*karo|karo|step\s*by\s*step|basic\s*se)/i.test(
          normalized
        ) &&
        !/\b(what|which|find|prove|calculate|show\s+that|derive|sidh|siddh|gyat|maan)\b/i.test(
          normalized
        )));

  if (looksLikeDirective) {
    return {
      userInstruction: normalized,
      questionCardFallback: '',
      isPureInstruction: true,
    };
  }

  return {
    userInstruction: normalized,
    questionCardFallback: normalized,
    isPureInstruction: false,
  };
}
