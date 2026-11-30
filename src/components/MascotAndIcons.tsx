import React from 'react';

export function StudyQuizLogoMark({ className = 'h-8 w-8' }: { className?: string }) {
  return (
    <img
      src="/logo.png"
      alt="StudyQuiz AI"
      draggable={false}
      className={`rounded-xl object-cover select-none ${className}`}
    />
  );
}

export function AiStudentRobotMascot({ className = 'h-40 w-40' }: { className?: string }) {
  return (
    <div className={`relative select-none ${className}`} aria-hidden="true">
      {/* Ambient Cosmic Neon Glow behind mascot */}
      <div className="pointer-events-none absolute inset-2 rounded-full bg-gradient-to-tr from-purple-600/45 via-blue-500/35 to-cyan-400/35 blur-2xl" />

      <svg
        viewBox="0 0 240 240"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="animate-mascot-float relative z-10 h-full w-full drop-shadow-[0_12px_28px_rgba(99,102,241,0.45)]"
      >
        <defs>
          <linearGradient id="rb-helmet" x1="65" y1="60" x2="180" y2="165" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#F8FAFC" />
            <stop offset="55%" stopColor="#E0E7FF" />
            <stop offset="100%" stopColor="#A5B4FC" />
          </linearGradient>
          <linearGradient id="rb-visor" x1="75" y1="88" x2="165" y2="145" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#090D24" />
            <stop offset="100%" stopColor="#1E1B4B" />
          </linearGradient>
          <linearGradient id="rb-cap" x1="70" y1="22" x2="185" y2="78" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#4C1D95" />
            <stop offset="50%" stopColor="#2E1065" />
            <stop offset="100%" stopColor="#1E1B4B" />
          </linearGradient>
          <linearGradient id="rb-book-l" x1="60" y1="152" x2="120" y2="215" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#9333EA" />
            <stop offset="100%" stopColor="#4338CA" />
          </linearGradient>
          <linearGradient id="rb-book-r" x1="120" y1="152" x2="184" y2="215" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#6D28D9" />
            <stop offset="100%" stopColor="#312E81" />
          </linearGradient>
          <linearGradient id="rb-cyan-glow" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#67E8F9" />
            <stop offset="100%" stopColor="#38BDF8" />
          </linearGradient>
          <linearGradient id="rb-gold" x1="160" y1="45" x2="195" y2="105" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FDE047" />
            <stop offset="100%" stopColor="#F59E0B" />
          </linearGradient>
        </defs>

        {/* Floating Neon Lightbulb Doodle (Top Left) */}
        <g transform="translate(22 50) rotate(-14)">
          <path
            d="M16 4C9.4 4 4 9.2 4 15.6C4 19.8 6.3 23.4 9.7 25.4V29C9.7 30.1 10.6 31 11.7 31H20.3C21.4 31 22.3 30.1 22.3 29V25.4C25.7 23.4 28 19.8 28 15.6C28 9.2 22.6 4 16 4Z"
            stroke="#67E8F9"
            strokeWidth="2.4"
            fill="rgba(56, 189, 248, 0.16)"
          />
          <path d="M12 34.5H20" stroke="#A5F3FC" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M16 0V-4M4 4L1 1M28 4L31 1M0 16H-4M32 16H36" stroke="#67E8F9" strokeWidth="1.8" strokeLinecap="round" />
        </g>

        {/* Floating Cyan Star (Bottom Right) */}
        <path
          d="M214 165L217.2 172.8L225.5 173.4L219.1 178.9L221.1 187L214 182.6L206.9 187L208.9 178.9L202.5 173.4L210.8 172.8L214 165Z"
          fill="#38BDF8"
          stroke="#BAE6FD"
          strokeWidth="1.4"
        />
        <circle cx="204" cy="144" r="3" fill="#C084FC" />
        <circle cx="46" cy="146" r="2.5" fill="#67E8F9" />

        {/* Robot Body & Shoulders */}
        <rect
          x="84"
          y="148"
          width="72"
          height="54"
          rx="26"
          fill="url(#rb-helmet)"
          stroke="#818CF8"
          strokeWidth="2"
        />
        {/* Left & Right Mechanical Arms */}
        <path
          d="M84 168C64 170 57 182 64 196C68 203 78 202 86 196"
          fill="url(#rb-helmet)"
          stroke="#818CF8"
          strokeWidth="2"
        />
        <path
          d="M156 168C176 170 183 182 176 196C172 203 162 202 154 196"
          fill="url(#rb-helmet)"
          stroke="#818CF8"
          strokeWidth="2"
        />

        {/* Head Ear Pods with Neon Glow */}
        <rect x="52" y="96" width="16" height="36" rx="8" fill="#312E81" stroke="#38BDF8" strokeWidth="2.2" />
        <rect x="172" y="96" width="16" height="36" rx="8" fill="#312E81" stroke="#38BDF8" strokeWidth="2.2" />

        {/* Robot Head Helmet */}
        <rect
          x="64"
          y="68"
          width="112"
          height="84"
          rx="40"
          fill="url(#rb-helmet)"
          stroke="#C7D2FE"
          strokeWidth="2.2"
        />

        {/* Dark Visor Screen */}
        <rect
          x="76"
          y="82"
          width="88"
          height="58"
          rx="26"
          fill="url(#rb-visor)"
          stroke="#38BDF8"
          strokeWidth="2.4"
        />

        {/* Glowing Happy Cyan Eyes & Smile */}
        <path
          d="M93 108C96 99 108 99 111 108"
          stroke="url(#rb-cyan-glow)"
          strokeWidth="5.5"
          strokeLinecap="round"
        />
        <path
          d="M129 108C132 99 144 99 147 108"
          stroke="url(#rb-cyan-glow)"
          strokeWidth="5.5"
          strokeLinecap="round"
        />
        <path
          d="M111 122C115 128 125 128 129 122"
          stroke="#67E8F9"
          strokeWidth="4.2"
          strokeLinecap="round"
        />

        {/* Graduation Cap */}
        <path
          d="M78 65C82 54 100 47 120 47C140 47 158 54 162 65L160 76C146 69 133 67 120 67C107 67 94 69 80 76L78 65Z"
          fill="#2E1065"
          stroke="#A855F7"
          strokeWidth="1.8"
        />
        <path
          d="M122 25L56 48L122 69L192 48L122 25Z"
          fill="url(#rb-cap)"
          stroke="#C084FC"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        {/* Golden Tassel */}
        <path
          d="M125 46C150 48 175 56 184 74L184 94"
          stroke="url(#rb-gold)"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <path d="M179 94H189L191 109H177L179 94Z" fill="url(#rb-gold)" />

        {/* Glowing Open Study Book */}
        <path
          d="M62 162L120 178L120 222L69 207C64 205 61 201 61 196L62 162Z"
          fill="url(#rb-book-l)"
          stroke="#C084FC"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M178 162L120 178L120 222L171 207C176 205 179 201 179 196L178 162Z"
          fill="url(#rb-book-r)"
          stroke="#818CF8"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        {/* Luminous Open Pages Glow */}
        <path
          d="M66 156L120 172L174 156L170 163L120 178L70 163L66 156Z"
          fill="#E0F2FE"
          opacity="0.92"
        />
        {/* Mini Cap Emblem on Book Cover */}
        <path d="M148 186L137 191L148 196L159 191L148 186Z" fill="#C4B5FD" />
        <path d="M142 194V199C144 201 152 201 154 199V194" stroke="#C4B5FD" strokeWidth="1.6" />

        {/* Robot Hands Gripping Book */}
        <circle cx="71" cy="191" r="9" fill="#E0E7FF" stroke="#818CF8" strokeWidth="2" />
        <circle cx="169" cy="191" r="9" fill="#E0E7FF" stroke="#818CF8" strokeWidth="2" />
      </svg>
    </div>
  );
}

export function GoldenTrophyGraphic({ className = 'h-16 w-16' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 88 88"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="tr-gold" x1="22" y1="14" x2="66" y2="70" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FEF08A" />
          <stop offset="45%" stopColor="#FACC15" />
          <stop offset="100%" stopColor="#D97706" />
        </linearGradient>
        <linearGradient id="tr-base" x1="28" y1="62" x2="60" y2="76" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#F59E0B" />
          <stop offset="100%" stopColor="#92400E" />
        </linearGradient>
      </defs>
      {/* Laurel Wreath Left & Right */}
      <path
        d="M24 62C12 52 10 34 18 22M16 46C11 45 8 41 9 36M19 56C14 57 10 54 10 50"
        stroke="#FACC15"
        strokeWidth="2.8"
        strokeLinecap="round"
      />
      <path
        d="M64 62C76 52 78 34 70 22M72 46C77 45 80 41 79 36M69 56C74 57 78 54 78 50"
        stroke="#FACC15"
        strokeWidth="2.8"
        strokeLinecap="round"
      />
      {/* Cup Handles */}
      <path
        d="M27 24H19C19 36 24 44 31 45"
        stroke="#F59E0B"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <path
        d="M61 24H69C69 36 64 44 57 45"
        stroke="#F59E0B"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      {/* Main Trophy Cup */}
      <path
        d="M26 18H62V35C62 46 54 54 44 54C34 54 26 46 26 35V18Z"
        fill="url(#tr-gold)"
        stroke="#FEF9C3"
        strokeWidth="1.6"
      />
      {/* Center Star */}
      <path
        d="M44 25L46.7 30.8L53 31.6L48.3 36L49.5 42.2L44 39.1L38.5 42.2L39.7 36L35 31.6L41.3 30.8L44 25Z"
        fill="#FEF9C3"
      />
      {/* Stem & Pedestal */}
      <rect x="40" y="54" width="8" height="10" fill="url(#tr-gold)" />
      <rect x="30" y="64" width="28" height="6" rx="2" fill="url(#tr-base)" />
      <rect x="25" y="70" width="38" height="6" rx="3" fill="#78350F" stroke="#F59E0B" strokeWidth="1.2" />
    </svg>
  );
}

export function CrimsonStudyRobotMascot({ className = 'h-32 w-32' }: { className?: string }) {
  return (
    <div className={`relative select-none ${className}`} aria-hidden="true">
      <div className="pointer-events-none absolute inset-1 rounded-full bg-gradient-to-tr from-rose-600/55 via-red-500/40 to-amber-400/25 blur-2xl" />
      <svg
        viewBox="0 0 240 240"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="animate-mascot-float relative z-10 h-full w-full drop-shadow-[0_10px_24px_rgba(225,29,72,0.55)]"
      >
        <defs>
          <linearGradient id="cr-helmet" x1="65" y1="60" x2="180" y2="165" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FFFFFF" />
            <stop offset="60%" stopColor="#FFE4E6" />
            <stop offset="100%" stopColor="#FDA4AF" />
          </linearGradient>
          <linearGradient id="cr-visor" x1="75" y1="88" x2="165" y2="145" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#090D1F" />
            <stop offset="100%" stopColor="#1B1235" />
          </linearGradient>
          <linearGradient id="cr-cap" x1="65" y1="22" x2="190" y2="78" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FF1E56" />
            <stop offset="52%" stopColor="#BE123C" />
            <stop offset="100%" stopColor="#881337" />
          </linearGradient>
          <linearGradient id="cr-book-l" x1="65" y1="154" x2="128" y2="218" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#F43F5E" />
            <stop offset="100%" stopColor="#9F1239" />
          </linearGradient>
          <linearGradient id="cr-book-r" x1="128" y1="154" x2="192" y2="218" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#E11D48" />
            <stop offset="100%" stopColor="#7F1D1D" />
          </linearGradient>
          <linearGradient id="cr-cyan" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#67E8F9" />
            <stop offset="100%" stopColor="#22D3EE" />
          </linearGradient>
          <linearGradient id="cr-gold" x1="160" y1="45" x2="195" y2="108" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#FEF08A" />
            <stop offset="100%" stopColor="#F59E0B" />
          </linearGradient>
        </defs>

        {/* Golden Lightbulb Doodle (Top Left) */}
        <g transform="translate(18 46) rotate(-14)">
          <path
            d="M15 4C9 4 4 8.8 4 14.8C4 18.6 6.1 22 9.2 23.8V27.2C9.2 28.2 10 29 11 29H19C20 29 20.8 28.2 20.8 27.2V23.8C23.9 22 26 18.6 26 14.8C26 8.8 21 4 15 4Z"
            stroke="#FDE047"
            strokeWidth="2.3"
            fill="rgba(250, 204, 21, 0.16)"
          />
          <path d="M11 32.5H19" stroke="#FEF08A" strokeWidth="2.1" strokeLinecap="round" />
          <path d="M15 0V-4M4 4L1 1M26 4L29 1M0 15H-4M30 15H34" stroke="#FACC15" strokeWidth="1.8" strokeLinecap="round" />
        </g>

        {/* Crimson Sparkles */}
        <path
          d="M214 140L216.6 146.5L223 147.2L218 151.6L219.6 158L214 154.5L208.4 158L210 151.6L205 147.2L211.4 146.5L214 140Z"
          fill="#FF2A6D"
        />
        <circle cx="48" cy="138" r="2.8" fill="#FB7185" />

        {/* Body */}
        <rect x="86" y="148" width="72" height="54" rx="26" fill="url(#cr-helmet)" stroke="#FB7185" strokeWidth="2" />

        {/* Left Thumbs-Up Hand */}
        <g transform="translate(36 122)">
          <rect x="14" y="24" width="24" height="32" rx="11" fill="url(#cr-helmet)" stroke="#FB7185" strokeWidth="2" />
          <path
            d="M22 26V12C22 8 28 8 28 12V24"
            fill="url(#cr-helmet)"
            stroke="#FB7185"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </g>

        {/* Head Ear Pods */}
        <rect x="54" y="96" width="16" height="36" rx="8" fill="#881337" stroke="#FF2A6D" strokeWidth="2.2" />
        <rect x="174" y="96" width="16" height="36" rx="8" fill="#881337" stroke="#FF2A6D" strokeWidth="2.2" />

        {/* Head Helmet */}
        <rect x="66" y="68" width="112" height="84" rx="40" fill="url(#cr-helmet)" stroke="#FECDD3" strokeWidth="2.2" />

        {/* Dark Visor */}
        <rect x="78" y="82" width="88" height="58" rx="26" fill="url(#cr-visor)" stroke="#38BDF8" strokeWidth="2.4" />

        {/* Glowing Happy Cyan Eyes & Smile */}
        <path d="M95 108C98 99 110 99 113 108" stroke="url(#cr-cyan)" strokeWidth="5.5" strokeLinecap="round" />
        <path d="M131 108C134 99 146 99 149 108" stroke="url(#cr-cyan)" strokeWidth="5.5" strokeLinecap="round" />
        <path d="M113 122C117 128 127 128 131 122" stroke="#67E8F9" strokeWidth="4.2" strokeLinecap="round" />

        {/* Crimson Graduation Cap */}
        <path
          d="M80 65C84 54 102 47 122 47C142 47 160 54 164 65L162 76C148 69 135 67 122 67C109 67 96 69 82 76L80 65Z"
          fill="#881337"
          stroke="#FB7185"
          strokeWidth="1.8"
        />
        <path
          d="M124 23L56 47L124 68L196 47L124 23Z"
          fill="url(#cr-cap)"
          stroke="#FDA4AF"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        {/* Golden Tassel */}
        <path d="M128 45C154 47 178 56 186 74L186 95" stroke="url(#cr-gold)" strokeWidth="3.2" strokeLinecap="round" />
        <path d="M181 95H191L193 111H179L181 95Z" fill="url(#cr-gold)" />

        {/* Open Crimson Study Book */}
        <path
          d="M74 162L130 178L130 222L81 207C76 205 73 201 73 196L74 162Z"
          fill="url(#cr-book-l)"
          stroke="#FDA4AF"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path
          d="M188 162L130 178L130 222L181 207C186 205 189 201 189 196L188 162Z"
          fill="url(#cr-book-r)"
          stroke="#FB7185"
          strokeWidth="2"
          strokeLinejoin="round"
        />
        <path d="M78 156L130 172L184 156L180 163L130 178L82 163L78 156Z" fill="#FFF1F2" opacity="0.94" />
        {/* White Cap Emblem on Book Cover */}
        <path d="M158 186L146 191.5L158 197L170 191.5L158 186Z" fill="#FFFFFF" />
        <path d="M152 195V200C154 202 162 202 164 200V195" stroke="#FFFFFF" strokeWidth="1.6" />
      </svg>
    </div>
  );
}

export function CrimsonTargetGraphic({ className = 'h-16 w-16' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 88 88"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <circle cx="42" cy="48" r="28" stroke="#FF2A6D" strokeWidth="4" opacity="0.88" />
      <circle cx="42" cy="48" r="19" stroke="#FB7185" strokeWidth="3.5" opacity="0.92" />
      <circle cx="42" cy="48" r="10" stroke="#FF1E56" strokeWidth="3.5" />
      <circle cx="42" cy="48" r="4.5" fill="#FF2A6D" />
      {/* Dart Arrow */}
      <path d="M44 46L73 17" stroke="#FDA4AF" strokeWidth="3.5" strokeLinecap="round" />
      <path d="M64 15L75 15L75 26" stroke="#FF2A6D" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M68 22L78 12" stroke="#FFE4E6" strokeWidth="2.4" strokeLinecap="round" />
    </svg>
  );
}
