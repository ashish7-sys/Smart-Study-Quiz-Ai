import React from 'react';

const FOCUS_COLOR_MAP: Record<string, string> = {
  gold: '#fbbf24',
  yellow: '#fde047',
  amber: '#fbbf24',
  cyan: '#38bdf8',
  blue: '#60a5fa',
  pink: '#f472b6',
  rose: '#fb7185',
  green: '#34d399',
  emerald: '#34d399',
  purple: '#c084fc',
  violet: '#c084fc',
  orange: '#fb923c',
  red: '#f87171',
  white: '#ffffff',
};

/**
 * Normalizes raw math symbols & strips LaTeX wrapper tokens so NO ugly `\times`, `\Delta`,
 * `$$`, or raw `*` ever leaks onto the classroom whiteboard.
 */
export function normalizeMathSymbols(raw: string): string {
  let s = String(raw || '');
  // Strip outer LaTeX math delimiters (paired and stray unmatched $ next to math)
  s = s.replace(/\$\$([\s\S]*?)\$\$/g, '$1');
  s = s.replace(/\$([^$]+)\$/g, '$1');
  s = s.replace(/\$(?=[A-Za-z\\(\[])|(?<=[A-Za-z0-9)\]}|])\$/g, '');
  s = s.replace(/\\\[|\\\]|\\\(|\\\)/g, '');
  s = s.replace(/\\(?:overrightarrow|vec)\{([^}]*)\}/g, '$1\u20D7');
  s = s.replace(/\\vec\s+([A-Za-z])/g, '$1\u20D7');
  s = s.replace(/\\hat\{([^}]*)\}/g, '$1\u0302');
  s = s.replace(/\\hat\s+([A-Za-z])/g, '$1\u0302');
  s = s.replace(/\\(?:overline|bar)\{([^}]*)\}/g, '$1\u0304');
  s = s.replace(/\\bar\s+([A-Za-z])/g, '$1\u0304');
  s = s.replace(/\\dot\{([^}]*)\}/g, '$1\u0307');
  s = s.replace(/\\ddot\{([^}]*)\}/g, '$1\u0308');
  s = s.replace(/\\left|\\right|\\text\{([^}]*)\}|\\textbf\{([^}]*)\}|\\textit\{([^}]*)\}|\\mathrm\{([^}]*)\}|\\mathbf\{([^}]*)\}|\\operatorname\{([^}]*)\}/g, (_m, a, b, c, d, e, f) => a || b || c || d || e || f || '');
  s = s.replace(/\\mathbb\{([A-Za-z])\}/g, '$1');
  s = s.replace(/\\(?:d|t)?frac(?![A-Za-z])/g, '\\frac');
  s = s.replace(/\\times(?![A-Za-z])/g, '×');
  s = s.replace(/\\cdot(?![A-Za-z])/g, '·');
  s = s.replace(/\\div(?![A-Za-z])/g, '÷');
  s = s.replace(/\\pm(?![A-Za-z])/g, '±');
  s = s.replace(/\\mp(?![A-Za-z])/g, '∓');
  s = s.replace(/\\leq?(?![A-Za-z])|\\le(?![A-Za-z])/g, '≤');
  s = s.replace(/\\geq?(?![A-Za-z])|\\ge(?![A-Za-z])/g, '≥');
  s = s.replace(/\\neq(?![A-Za-z])|\\ne(?![A-Za-z])/g, '≠');
  s = s.replace(/\\approx(?![A-Za-z])/g, '≈');
  s = s.replace(/\\equiv(?![A-Za-z])/g, '≡');
  s = s.replace(/\\Rightarrow(?![A-Za-z])|\\implies(?![A-Za-z])|=>/g, '⇒');
  s = s.replace(/\\Leftrightarrow(?![A-Za-z])|\\iff(?![A-Za-z])|<=>/g, '⇔');
  s = s.replace(/\\rightarrow(?![A-Za-z])|\\to(?![A-Za-z])|->/g, '→');
  s = s.replace(/\\therefore(?![A-Za-z])/g, '∴');
  s = s.replace(/\\because(?![A-Za-z])/g, '∵');
  s = s.replace(/\\Delta(?![A-Za-z])/g, 'Δ');
  s = s.replace(/\\delta(?![A-Za-z])/g, 'δ');
  s = s.replace(/\\theta(?![A-Za-z])/g, 'θ');
  s = s.replace(/\\Theta(?![A-Za-z])/g, 'Θ');
  s = s.replace(/\\pi(?![A-Za-z])/g, 'π');
  s = s.replace(/\\alpha(?![A-Za-z])/g, 'α');
  s = s.replace(/\\beta(?![A-Za-z])/g, 'β');
  s = s.replace(/\\gamma(?![A-Za-z])/g, 'γ');
  s = s.replace(/\\lambda(?![A-Za-z])/g, 'λ');
  s = s.replace(/\\mu(?![A-Za-z])/g, 'μ');
  s = s.replace(/\\sigma(?![A-Za-z])/g, 'σ');
  s = s.replace(/\\omega(?![A-Za-z])/g, 'ω');
  s = s.replace(/\\Omega(?![A-Za-z])/g, 'Ω');
  s = s.replace(/\\phi(?![A-Za-z])|\\varphi(?![A-Za-z])/g, 'φ');
  s = s.replace(/\\tau(?![A-Za-z])/g, 'τ');
  s = s.replace(/\\rho(?![A-Za-z])/g, 'ρ');
  s = s.replace(/\\epsilon(?![A-Za-z])|\\varepsilon(?![A-Za-z])/g, 'ε');
  s = s.replace(/\\infty(?![A-Za-z])/g, '∞');
  s = s.replace(/\\angle(?![A-Za-z])/g, '∠');
  s = s.replace(/\\triangle(?![A-Za-z])/g, '△');
  s = s.replace(/\\degree(?![A-Za-z])|\^\\circ|\^\{\\circ\}/g, '°');
  s = s.replace(/\\int(?![A-Za-z])/g, '∫');
  s = s.replace(/\\sum(?![A-Za-z])/g, '∑');
  s = s.replace(/\\prod(?![A-Za-z])/g, '∏');
  s = s.replace(/\\perp(?![A-Za-z])/g, '⊥');
  s = s.replace(/\\parallel(?![A-Za-z])/g, '∥');
  s = s.replace(/\\notin(?![A-Za-z])|\\not\s*\\in(?![A-Za-z])/g, '∉');
  s = s.replace(/\\in(?![A-Za-z])/g, '∈');
  s = s.replace(/\\subset(?![A-Za-z])/g, '⊂');
  s = s.replace(/\\cup(?![A-Za-z])/g, '∪');
  s = s.replace(/\\cap(?![A-Za-z])/g, '∩');
  s = s.replace(/\\forall(?![A-Za-z])/g, '∀');
  s = s.replace(/\\exists(?![A-Za-z])/g, '∃');
  s = s.replace(/\\gcd(?![A-Za-z])/g, 'gcd');
  s = s.replace(/\\lcm(?![A-Za-z])/g, 'lcm');
  s = s.replace(/\\max(?![A-Za-z])/g, 'max');
  s = s.replace(/\\min(?![A-Za-z])/g, 'min');
  s = s.replace(/\\det(?![A-Za-z])/g, 'det');
  s = s.replace(/\\bmod(?![A-Za-z])|\\pmod(?![A-Za-z])|\\mod(?![A-Za-z])/g, 'mod');
  s = s.replace(/\\sin(?![A-Za-z])/g, 'sin');
  s = s.replace(/\\cos(?![A-Za-z])/g, 'cos');
  s = s.replace(/\\tan(?![A-Za-z])/g, 'tan');
  s = s.replace(/\\cot(?![A-Za-z])/g, 'cot');
  s = s.replace(/\\sec(?![A-Za-z])/g, 'sec');
  s = s.replace(/\\csc(?![A-Za-z])/g, 'cosec');
  s = s.replace(/\\log(?![A-Za-z])/g, 'log');
  s = s.replace(/\\ln(?![A-Za-z])/g, 'ln');
  s = s.replace(/\\lim(?![A-Za-z])/g, 'lim');
  s = s.replace(/\\quad|\\qquad|\\;|\\,|\\:|\\ /g, ' ');
  s = s.replace(/!=/g, '≠');
  s = s.replace(/<=/g, '≤');
  s = s.replace(/>=/g, '≥');
  // Replace math multiplication `*` between operands with proper `×`
  s = s.replace(/(?<=[\d\w)\].°πθ])\s*\*\s*(?=[\d\w(\[.{√πθ])/g, ' × ');
  return s;
}

/**
 * Automatically highlights key focus parts of a student question in distinct bright classroom colors
 * when the question does not already contain explicit `{{color:...}}` tags.
 */
export function autoHighlightQuestionForBoard(question: string): string {
  const trimmed = String(question || '').trim();
  if (!trimmed) return '';
  if (/\{\{(?:glow-)?[a-z]+:/i.test(trimmed)) return trimmed;

  const palette = ['gold', 'cyan', 'pink', 'green'];
  let idx = 0;

  // Highlight equations, parenthesized powers, fractions, numbers+units, key math/science verbs & target words
  // Never wrap standalone exponent/subscript digits immediately following `^` or `_` (which would break `^{{color:2}}`)
  return trimmed.replace(
    /(\b(?:find|prove|show|solve|calculate|evaluate|simplify|determine|derive|draw|explain|value\s+of|prove\s+that|सिद्ध\s*करें|ज्ञात\s*करें|मान\s*निकालें|हल\s*करें|बताओ|समझाओ)\b|\([^()]{1,24}\)\^\d+|[a-zA-Z]\^\d+|(?<![\^_])\b\d+(?:\.\d+)?\s*(?:cm|m|km|kg|g|s|ms|m\/s|m\/s\^?2|N|J|W|V|A|Ω|Hz|°|deg|mol|L|ml|%|rad)?\b(?:\s*\/\s*\d+(?:\.\d+)?)?|\b(?:sin|cos|tan|sec|cosec|cot|log|lim|det|matrix|determinant|pythagoras|theorem|triangle|circle|lens|mirror|ohm|newton|kirchhoff|gauss)\b)/gi,
    (match) => {
      const color = palette[idx % palette.length];
      idx += 1;
      return `{{${color}:${match}}}`;
    }
  );
}

/** Reads a balanced `{...}` group starting at `startIdx` (pointing at `{`). */
function readBracedGroup(str: string, startIdx: number): { content: string; nextIdx: number } | null {
  if (str[startIdx] !== '{') return null;
  let depth = 0;
  for (let i = startIdx; i < str.length; i += 1) {
    if (str[i] === '{') depth += 1;
    else if (str[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        return { content: str.slice(startIdx + 1, i), nextIdx: i + 1 };
      }
    }
  }
  return null;
}

/** Reads a balanced `(...)` group starting at `startIdx` (pointing at `(`). */
function readParenGroup(str: string, startIdx: number): { content: string; nextIdx: number } | null {
  if (str[startIdx] !== '(') return null;
  let depth = 0;
  for (let i = startIdx; i < str.length; i += 1) {
    if (str[i] === '(') depth += 1;
    else if (str[i] === ')') {
      depth -= 1;
      if (depth === 0) {
        return { content: str.slice(startIdx + 1, i), nextIdx: i + 1 };
      }
    }
  }
  return null;
}

const FRACTION_ATOM_RE =
  /^(?:\.\.\.+|[+-]?(?:\d+(?:\.\d+)?(?:\^[+-]?\d+)?|[a-zA-Z][a-zA-Z0-9_]*(?:\^[+-]?\d+)?|\([^{}()]{1,42}\)|√\(?[a-zA-Z0-9+−\- ]+\)?))$/;

function renderMathNodes(input: string, keyPrefix: string, depth = 0): React.ReactNode[] {
  if (!input || depth > 5) return [input];
  const s = depth === 0 ? normalizeMathSymbols(input) : input;
  const nodes: React.ReactNode[] = [];
  let buf = '';
  let i = 0;
  let k = 0;

  const flushBuf = () => {
    if (buf) {
      nodes.push(buf);
      buf = '';
    }
  };

  while (i < s.length) {
    // 1. Color focus tag: {{gold:...}} or {{glow-cyan:...}}
    if (s[i] === '{' && s[i + 1] === '{') {
      const closeIdx = s.indexOf('}}', i + 2);
      if (closeIdx > i + 2) {
        const inner = s.slice(i + 2, closeIdx);
        const colonIdx = inner.indexOf(':');
        if (colonIdx > 0) {
          const rawColor = inner.slice(0, colonIdx).trim().toLowerCase().replace(/^glow-/, '');
          const textPart = inner.slice(colonIdx + 1);
          const hex = FOCUS_COLOR_MAP[rawColor];
          if (hex) {
            flushBuf();
            nodes.push(
              <span
                key={`${keyPrefix}-c-${k++}`}
                className="px-0.5 font-extrabold"
                style={{
                  color: hex,
                  textShadow: `0 0 12px ${hex}4d`,
                }}
              >
                {renderMathNodes(textPart, `${keyPrefix}-c-${k}`, depth + 1)}
              </span>
            );
            i = closeIdx + 2;
            continue;
          }
        }
      }
    }

    // 2. LaTeX Matrix / Determinant: \begin{vmatrix}...\end{vmatrix} or bmatrix/pmatrix
    if (s.startsWith('\\begin{', i)) {
      const m = /^\\begin\{(vmatrix|bmatrix|pmatrix|matrix)\}([\s\S]*?)\\end\{\1\}/.exec(s.slice(i));
      if (m) {
        flushBuf();
        const kind = m[1];
        const rows = m[2]
          .trim()
          .split(/\\\\/)
          .map((r) => r.split('&').map((c) => c.trim()))
          .filter((r) => r.some(Boolean));
        const colCount = Math.max(1, ...rows.map((r) => r.length));
        const isDet = kind === 'vmatrix';
        const isBracket = kind === 'bmatrix';
        nodes.push(
          <span
            key={`${keyPrefix}-mat-${k++}`}
            className={`mx-1.5 inline-grid items-center gap-x-3 gap-y-1 px-2.5 py-1 align-middle text-[0.95em] ${
              isDet
                ? 'border-x-2 border-cyan-300/85'
                : isBracket
                  ? 'rounded-sm border-x-2 border-fuchsia-300/85'
                  : 'rounded-xl border-x-2 border-purple-300/80'
            }`}
            style={{ gridTemplateColumns: `repeat(${colCount}, minmax(1.25rem, auto))` }}
          >
            {rows.flatMap((row, rIdx) =>
              Array.from({ length: colCount }, (_, cIdx) => (
                <span key={`${rIdx}-${cIdx}`} className="text-center font-semibold">
                  {renderMathNodes(row[cIdx] || '', `${keyPrefix}-mc-${k}-${rIdx}-${cIdx}`, depth + 1)}
                </span>
              ))
            )}
          </span>
        );
        i += m[0].length;
        continue;
      }
    }

    // 3. LaTeX \frac{num}{den}
    if (s.startsWith('\\frac', i)) {
      let cur = i + 5;
      while (s[cur] === ' ') cur += 1;
      const g1 = readBracedGroup(s, cur);
      if (g1) {
        let cur2 = g1.nextIdx;
        while (s[cur2] === ' ') cur2 += 1;
        const g2 = readBracedGroup(s, cur2);
        if (g2) {
          flushBuf();
          nodes.push(
            <span
              key={`${keyPrefix}-fr-${k++}`}
              className="mx-1 inline-flex flex-col items-center justify-center align-middle leading-none"
              data-math-fraction="true"
            >
              <span className="px-1 pb-0.5 text-[0.88em] leading-tight">
                {renderMathNodes(g1.content, `${keyPrefix}-fn-${k}`, depth + 1)}
              </span>
              <span className="h-[1.5px] w-full min-w-[1.25em] rounded-full bg-current opacity-90" />
              <span className="px-1 pt-0.5 text-[0.88em] leading-tight">
                {renderMathNodes(g2.content, `${keyPrefix}-fd-${k}`, depth + 1)}
              </span>
            </span>
          );
          i = g2.nextIdx;
          continue;
        }
      }
    }

    // 4. Square root: \sqrt{...} or sqrt(...)
    if (s.startsWith('\\sqrt', i)) {
      let cur = i + 5;
      while (s[cur] === ' ') cur += 1;
      const g = readBracedGroup(s, cur);
      if (g) {
        flushBuf();
        nodes.push(
          <span key={`${keyPrefix}-sq-${k++}`} className="mx-0.5 inline-flex items-baseline align-baseline">
            <span className="font-bold text-cyan-300">√</span>
            <span className="border-t-[1.5px] border-current px-0.5 leading-tight">
              {renderMathNodes(g.content, `${keyPrefix}-sqi-${k}`, depth + 1)}
            </span>
          </span>
        );
        i = g.nextIdx;
        continue;
      }
    }
    if (s.slice(i).toLowerCase().startsWith('sqrt(')) {
      const g = readParenGroup(s, i + 4);
      if (g) {
        flushBuf();
        nodes.push(
          <span key={`${keyPrefix}-sqp-${k++}`} className="mx-0.5 inline-flex items-baseline align-baseline">
            <span className="font-bold text-cyan-300">√</span>
            <span className="border-t-[1.5px] border-current px-0.5 leading-tight">
              {renderMathNodes(g.content, `${keyPrefix}-sqpi-${k}`, depth + 1)}
            </span>
          </span>
        );
        i = g.nextIdx;
        continue;
      }
    }

    // 5. Stacked inline math fraction: (expr)/(expr) OR num/den OR ..../....
    // Check parenthesized numerator: (a + b)/(c + d) or (a+b)/4
    if (s[i] === '(') {
      const pNum = readParenGroup(s, i);
      if (pNum) {
        let cur = pNum.nextIdx;
        while (s[cur] === ' ') cur += 1;
        if (s[cur] === '/' && s[cur + 1] !== '/') {
          let cur2 = cur + 1;
          while (s[cur2] === ' ') cur2 += 1;
          if (s[cur2] === '(') {
            const pDen = readParenGroup(s, cur2);
            if (pDen) {
              flushBuf();
              nodes.push(
                <span
                  key={`${keyPrefix}-pfr-${k++}`}
                  className="mx-1 inline-flex flex-col items-center justify-center align-middle leading-none"
                  data-math-fraction="true"
                >
                  <span className="px-1 pb-0.5 text-[0.88em] leading-tight">
                    {renderMathNodes(pNum.content, `${keyPrefix}-pfn-${k}`, depth + 1)}
                  </span>
                  <span className="h-[1.5px] w-full min-w-[1.25em] rounded-full bg-current opacity-90" />
                  <span className="px-1 pt-0.5 text-[0.88em] leading-tight">
                    {renderMathNodes(pDen.content, `${keyPrefix}-pfd-${k}`, depth + 1)}
                  </span>
                </span>
              );
              i = pDen.nextIdx;
              continue;
            }
          } else {
            const denMatch = /^(\.\.\.+|\d+(?:\.\d+)?(?:\^[+-]?\d+)?|[a-zA-Z][a-zA-Z0-9_]*(?:\^[+-]?\d+)?)/.exec(
              s.slice(cur2)
            );
            if (denMatch) {
              flushBuf();
              nodes.push(
                <span
                  key={`${keyPrefix}-pfr2-${k++}`}
                  className="mx-1 inline-flex flex-col items-center justify-center align-middle leading-none"
                  data-math-fraction="true"
                >
                  <span className="px-1 pb-0.5 text-[0.88em] leading-tight">
                    {renderMathNodes(pNum.content, `${keyPrefix}-pfn2-${k}`, depth + 1)}
                  </span>
                  <span className="h-[1.5px] w-full min-w-[1.25em] rounded-full bg-current opacity-90" />
                  <span className="px-1 pt-0.5 text-[0.88em] leading-tight">
                    {renderMathNodes(denMatch[1], `${keyPrefix}-pfd2-${k}`, depth + 1)}
                  </span>
                </span>
              );
              i = cur2 + denMatch[1].length;
              continue;
            }
          }
        }
      }
    }

    // Slash fraction with non-parenthesized numerator (e.g. 3/4, x/2, AB/BC, ..../...., dy/dx)
    if (s[i] === '/' && s[i + 1] !== '/' && buf.length > 0 && !/https?:$/i.test(buf)) {
      const prevMatch = /((?:\.\.\.+|\d+(?:\.\d+)?(?:\^[+-]?\d+)?|[a-zA-Z]{1,4}(?:_[0-9a-zA-Z]+)?(?:\^[+-]?\d+)?))\s*$/.exec(
        buf
      );
      if (prevMatch) {
        const numText = prevMatch[1];
        const beforeNum = buf.slice(0, prevMatch.index);
        let cur2 = i + 1;
        while (s[cur2] === ' ') cur2 += 1;

        let denText = '';
        let nextPos = cur2;
        if (s[cur2] === '(') {
          const pDen = readParenGroup(s, cur2);
          if (pDen) {
            denText = pDen.content;
            nextPos = pDen.nextIdx;
          }
        } else {
          const denMatch = /^(\.\.\.+|\d+(?:\.\d+)?(?:\^[+-]?\d+)?|[a-zA-Z]{1,4}(?:_[0-9a-zA-Z]+)?(?:\^[+-]?\d+)?)/.exec(
            s.slice(cur2)
          );
          if (denMatch) {
            denText = denMatch[1];
            nextPos = cur2 + denMatch[1].length;
          }
        }

        // Guard against English word pairs like "Hindi/English" or "step/solution" — only stack true math tokens
        const looksLikeWordPair =
          /^[a-zA-Z]{3,}$/.test(numText) &&
          /^[a-zA-Z]{3,}$/.test(denText) &&
          !/^(?:sin|cos|tan|cot|sec|csc|log|dx|dy|dt|dv|ds|dp|AB|BC|AC|PQ|QR|PR|sinx|cosx)$/i.test(numText);

        if (denText && !looksLikeWordPair && FRACTION_ATOM_RE.test(numText)) {
          buf = beforeNum;
          flushBuf();
          nodes.push(
            <span
              key={`${keyPrefix}-sfr-${k++}`}
              className="mx-1 inline-flex flex-col items-center justify-center align-middle leading-none"
              data-math-fraction="true"
            >
              <span className="px-1 pb-0.5 text-[0.88em] leading-tight">
                {renderMathNodes(numText, `${keyPrefix}-sfn-${k}`, depth + 1)}
              </span>
              <span className="h-[1.5px] w-full min-w-[1.2em] rounded-full bg-current opacity-90" />
              <span className="px-1 pt-0.5 text-[0.88em] leading-tight">
                {renderMathNodes(denText, `${keyPrefix}-sfd-${k}`, depth + 1)}
              </span>
            </span>
          );
          i = nextPos;
          continue;
        }
      }
    }

    // 6. Raised Power / Superscript: `^{...}` or `^2`, `^{-1}`, `^n`, `^(x+1)`
    if (s[i] === '^' && i + 1 < s.length) {
      let expContent = '';
      let nextPos = i + 1;
      if (s[i + 1] === '{') {
        const g = readBracedGroup(s, i + 1);
        if (g) {
          expContent = g.content;
          nextPos = g.nextIdx;
        }
      } else if (s[i + 1] === '(') {
        const g = readParenGroup(s, i + 1);
        if (g) {
          expContent = g.content;
          nextPos = g.nextIdx;
        }
      } else {
        const m = /^([+-]?(?:\d+|[a-zA-Z]))/.exec(s.slice(i + 1));
        if (m) {
          expContent = m[1];
          nextPos = i + 1 + m[1].length;
        }
      }
      if (expContent) {
        flushBuf();
        nodes.push(
          <sup
            key={`${keyPrefix}-sup-${k++}`}
            className="ml-[0.5px] align-super text-[0.72em] font-extrabold leading-none"
            data-math-power="true"
          >
            {renderMathNodes(expContent, `${keyPrefix}-supi-${k}`, depth + 1)}
          </sup>
        );
        i = nextPos;
        continue;
      }
    }

    // 7. Subscript: `_{...}` or `_1`, `_n` (only after a variable/letter/closing paren)
    if (s[i] === '_' && i + 1 < s.length && /[a-zA-Z0-9)\]]/.test(buf.slice(-1))) {
      let subContent = '';
      let nextPos = i + 1;
      if (s[i + 1] === '{') {
        const g = readBracedGroup(s, i + 1);
        if (g) {
          subContent = g.content;
          nextPos = g.nextIdx;
        }
      } else {
        const m = /^([0-9]+|[a-zA-Z]{1,2})/.exec(s.slice(i + 1));
        if (m) {
          subContent = m[1];
          nextPos = i + 1 + m[1].length;
        }
      }
      if (subContent) {
        flushBuf();
        nodes.push(
          <sub
            key={`${keyPrefix}-sub-${k++}`}
            className="ml-[0.5px] align-sub text-[0.72em] font-bold leading-none"
          >
            {renderMathNodes(subContent, `${keyPrefix}-subi-${k}`, depth + 1)}
          </sub>
        );
        i = nextPos;
        continue;
      }
    }

    // 8. Inline Determinant shorthand: `|0 a -b; -a 0 c; b -c 0|`
    if (s[i] === '|') {
      const closePipe = s.indexOf('|', i + 1);
      if (closePipe > i + 3) {
        const candidate = s.slice(i + 1, closePipe);
        if (candidate.includes(';')) {
          const rows = candidate
            .split(';')
            .map((r) => r.trim().split(/[\s,]+/).filter(Boolean))
            .filter((r) => r.length > 0);
          if (rows.length >= 2) {
            const colCount = Math.max(...rows.map((r) => r.length));
            flushBuf();
            nodes.push(
              <span
                key={`${keyPrefix}-det-${k++}`}
                className="mx-1.5 inline-grid items-center gap-x-3 gap-y-1 border-x-2 border-cyan-300/85 px-2.5 py-1 align-middle text-[0.95em]"
                style={{ gridTemplateColumns: `repeat(${colCount}, minmax(1.2rem, auto))` }}
              >
                {rows.flatMap((row, rIdx) =>
                  Array.from({ length: colCount }, (_, cIdx) => (
                    <span key={`${rIdx}-${cIdx}`} className="text-center font-semibold">
                      {renderMathNodes(row[cIdx] || '', `${keyPrefix}-dc-${k}-${rIdx}-${cIdx}`, depth + 1)}
                    </span>
                  ))
                )}
              </span>
            );
            i = closePipe + 1;
            continue;
          }
        }
      }
    }

    buf += s[i];
    i += 1;
  }

  flushBuf();
  return nodes;
}

export interface WhiteboardMathTextProps {
  text: string;
  className?: string;
}

/**
 * Renders classroom-grade mathematical expressions with real stacked fractions (numerator over
 * horizontal bar over denominator), real raised powers (3²), real roots (√), determinants/matrices,
 * and vibrant multi-color focus highlights.
 */
export const WhiteboardMathText: React.FC<WhiteboardMathTextProps> = ({ text, className = '' }) => {
  const lines = String(text || '').split('\n');
  return (
    <span className={`inline leading-[1.85] ${className}`}>
      {lines.map((line, idx) => (
        <React.Fragment key={idx}>
          {idx > 0 && <br />}
          {renderMathNodes(line, `line-${idx}`, 0)}
        </React.Fragment>
      ))}
    </span>
  );
};
