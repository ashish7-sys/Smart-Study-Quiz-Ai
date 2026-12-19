const SUBSCRIPT_MAP: Record<string, string> = {
  '0': '₀',
  '1': '₁',
  '2': '₂',
  '3': '₃',
  '4': '₄',
  '5': '₅',
  '6': '₆',
  '7': '₇',
  '8': '₈',
  '9': '₉',
  '+': '₊',
  '-': '₋',
};

const SUPERSCRIPT_MAP: Record<string, string> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '+': '⁺',
  '-': '⁻',
};

/**
 * Cleans raw LaTeX tokens (e.g. $O_2$ -> O₂, $CO_2$ -> CO₂, $x^2$ -> x², \times -> ×)
 * into crisp readable Unicode text for Jeet mode titles, steps, MCQs, and narration.
 */
export function formatCleanMathText(input: string): string {
  if (!input) return '';
  return input
    // Strip $$...$$ and $...$ wrappers
    .replace(/\$\$([\s\S]*?)\$\$/g, '$1')
    .replace(/\$([^$\n]+?)\$/g, '$1')
    // Degree symbols
    .replace(/\^\{\s*\\circ\s*\}|\^\\circ/g, '°')
    // Convert _{12} or _2 to Unicode subscripts (e.g. O_2 -> O₂, CO_2 -> CO₂)
    .replace(/_\{([0-9+-]+)\}/g, (_, grp: string) =>
      grp
        .split('')
        .map((c) => SUBSCRIPT_MAP[c] || c)
        .join('')
    )
    .replace(/_([0-9+-])/g, (_, ch: string) => SUBSCRIPT_MAP[ch] || ch)
    // Convert ^{2} or ^2 to Unicode superscripts (e.g. x^2 -> x²)
    .replace(/\^\{([0-9+-]+)\}/g, (_, grp: string) =>
      grp
        .split('')
        .map((c) => SUPERSCRIPT_MAP[c] || c)
        .join('')
    )
    .replace(/\^([0-9+-])/g, (_, ch: string) => SUPERSCRIPT_MAP[ch] || ch)
    // Common math symbols
    .replace(/\\times/g, '×')
    .replace(/\\div/g, '÷')
    .replace(/\\rightarrow|\\to/g, '→')
    .replace(/\\leftarrow/g, '←')
    .replace(/\\pm/g, '±')
    .replace(/\\leq|\\le/g, '≤')
    .replace(/\\geq|\\ge/g, '≥')
    .replace(/\\neq|\\ne/g, '≠')
    .replace(/\\approx/g, '≈')
    .trim();
}
