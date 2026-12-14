export type StudentDepthMode = 'FOUNDATION_BEGINNER' | 'BOARD_STANDARD' | 'ADVANCED_PRO';

export function detectStudentDepthMode(
  questionText: string,
  userMessage?: string,
  repeatDoubtCount = 0
): StudentDepthMode {
  const combined = `${questionText} ${userMessage || ''}`.toLowerCase();

  // Explicit request for simple/basic explanation OR repeated doubt -> always switch to Foundation mode
  if (
    repeatDoubtCount > 0 ||
    /(bilkul\s*(basic|simple|asan|aasan)|ek\s*ek\s*(step|cheez)|bachche\s*ki\s*tarah|samajh\s*nahi|zero\s*level|slowly)/i.test(
      combined
    )
  ) {
    return 'FOUNDATION_BEGINNER';
  }

  // Very fundamental algebraic/arithmetic identities (e.g., (a+b)^2, basic fractions, simple linear eq)
  if (
    /(\(a\s*[\+\-]\s*b\)\s*(\^2|²)|lcm|hcf|percentage|basic|fraction|bodmas)/i.test(combined) &&
    combined.length < 140
  ) {
    return 'FOUNDATION_BEGINNER';
  }

  // Advanced JEE / Calculus / Higher-order problems
  if (
    /(jee|advanced|integration|differentiation|derivative|limit|matrix|determinant|vector\s*3d|conic|electrostatics|rotational)/i.test(
      combined
    )
  ) {
    return 'ADVANCED_PRO';
  }

  return 'BOARD_STANDARD';
}

export function isRepeatConfusionSignal(message?: string): boolean {
  const text = String(message || '').trim().toLowerCase();
  if (!text) return false;
  return /(samajh\s*nahi|samajh\s*nhi|nahi\s*samjha|phir\s*se|fir\s*se|dobara|again|confused|not\s*clear|repeat|ek\s*baar\s*aur|slowly|zero\s*level|bilkul\s*(basic|simple|asan|aasan))/i.test(
    text
  );
}

export function buildAdaptivePedagogyInstruction(mode: StudentDepthMode): string {
  if (mode === 'FOUNDATION_BEGINNER') {
    return `TEACHING MODE: FOUNDATION_BEGINNER (Student asked a fundamental concept or needs extra clarity).
- Break down EVERY micro-step clearly like teaching a beginner. Never skip basic algebra/arithmetic (for example, explicitly explain that square means multiplying the bracket twice, show how each term multiplies each term using arrows/circles, and combine like terms step-by-step).
- Use warm, encouraging Hinglish pointer phrases: "Bilkul aasan tareeke se dekho...", "Yahan dhyan do...", "Isse isko multiply karenge...".
- Circle ('circle') or underline every term in the top question ('highlight_question_part') and solution steps ('highlight_element') right as you speak about it.`;
  }

  if (mode === 'ADVANCED_PRO') {
    return `TEACHING MODE: ADVANCED_PRO (Student is solving an advanced/competitive problem).
- Do NOT waste time explaining elementary arithmetic or basic algebra expansions.
- Focus sharply on core concepts, key substitutions, boundary conditions, and tricky turning points.
- Use crisp Hinglish cues ("Yahan key trick dekho...", "Is condition par dhyan do...") and highlight only critical pivots.`;
  }

  return `TEACHING MODE: BOARD_STANDARD (Class 9-12 Board Exam level).
- Explain every formula, theorem, sign change, and substitution clearly without over-explaining trivial arithmetic.
- Always point out numbers/terms from the top question using 'highlight_question_part' and circle key terms with 'highlight_element' while saying "Yahan dekho" or "Is jagah dhyan do".`;
}
