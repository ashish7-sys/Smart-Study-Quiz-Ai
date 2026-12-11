import type {
  BoardDefinition,
  BoardId,
  ClassDefinition,
  LearningSectionMeta,
  LearningSectionType,
  SubjectDefinition,
  SubjectPartDefinition,
  SyllabusChapterDefinition,
} from '../types';

export const LEARNING_SECTIONS_ORDER: LearningSectionType[] = [
  'full_explanation',
  'key_points',
  'main_topic',
  'important_questions',
  'predicted_questions',
  'less_important_recognisable',
  'short_notes_quick_revision',
];

export const LEARNING_SECTION_META: Record<LearningSectionType, LearningSectionMeta> = {
  full_explanation: {
    type: 'full_explanation',
    order: 1,
    title: 'Full Explanation',
    shortTitle: 'Full Explanation',
    subtitle: 'Complete step-by-step concept mastery, derivations & textbook examples',
    pdfFileName: 'Full_Explanation.pdf',
    modelTaskRole: 'MODEL_B_EDUCATIONAL_CONTENT',
    accent: 'blue',
  },
  key_points: {
    type: 'key_points',
    order: 2,
    title: 'Key Points',
    shortTitle: 'Key Points',
    subtitle: 'Exhaustive topic-wise definitions, formulas, rules & exam facts',
    pdfFileName: 'Key_Points.pdf',
    modelTaskRole: 'MODEL_C_STRUCTURED_EXTRACTION',
    accent: 'amber',
  },
  main_topic: {
    type: 'main_topic',
    order: 3,
    title: 'Main Topic',
    shortTitle: 'Main Topics',
    subtitle: 'Structured syllabus map of every major topic & subtopic',
    pdfFileName: 'Main_Topics.pdf',
    modelTaskRole: 'MODEL_C_STRUCTURED_EXTRACTION',
    accent: 'purple',
  },
  important_questions: {
    type: 'important_questions',
    order: 4,
    title: 'Important Questions',
    shortTitle: 'Important Questions',
    subtitle: 'Very short, short, long, conceptual, numerical & diagram Q&A',
    pdfFileName: 'Important_Questions.pdf',
    modelTaskRole: 'MODEL_D_QUESTION_GENERATION',
    accent: 'rose',
  },
  predicted_questions: {
    type: 'predicted_questions',
    order: 5,
    title: 'Predicted Questions',
    shortTitle: 'Predicted Questions',
    subtitle: 'AI practice predictions based on syllabus weightage & exam formats',
    pdfFileName: 'Predicted_Questions.pdf',
    modelTaskRole: 'MODEL_D_QUESTION_GENERATION',
    accent: 'cyan',
  },
  less_important_recognisable: {
    type: 'less_important_recognisable',
    order: 6,
    title: 'Less Important But Recognisable',
    shortTitle: 'Less Important Topics',
    subtitle: 'Secondary concepts, minor terms & supporting textbook facts',
    pdfFileName: 'Less_Important_Topics.pdf',
    modelTaskRole: 'MODEL_B_EDUCATIONAL_CONTENT',
    accent: 'violet',
  },
  short_notes_quick_revision: {
    type: 'short_notes_quick_revision',
    order: 7,
    title: 'Short Notes & Quick Revision',
    shortTitle: 'Short Notes & Revision',
    subtitle: 'Formula sheet, key differences, quick tables & memory aids',
    pdfFileName: 'Short_Notes_Quick_Revision.pdf',
    modelTaskRole: 'MODEL_C_STRUCTURED_EXTRACTION',
    accent: 'emerald',
  },
};

// Bihar Board (BSEB) is featured FIRST as the primary default board, alongside CBSE, ICSE & State Boards
export const EDUCATION_BOARDS: BoardDefinition[] = [
  {
    id: 'bseb',
    name: 'BSEB (Bihar Board)',
    shortName: 'Bihar Board',
    description: 'Bihar School Examination Board · Official BSTBPC / SCERT Matric Syllabus',
    defaultLanguage: 'Hindi',
    officialSources: [
      'BSEB Matric Official Syllabus & Model Papers (biharboardonline.bihar.gov.in)',
      'Bihar State Textbook Publishing Corporation (BSTBPC / SCERT) Official Textbooks',
    ],
  },
  {
    id: 'cbse',
    name: 'CBSE (NCERT)',
    shortName: 'CBSE',
    description: 'Central Board of Secondary Education · Official NCERT Curriculum',
    defaultLanguage: 'English',
    officialSources: [
      'CBSE Academic Secondary Curriculum (cbseacademic.nic.in)',
      'Official NCERT Textbooks (ncert.nic.in)',
      'CBSE Official Sample Question Papers & Marking Schemes',
    ],
  },
  {
    id: 'icse',
    name: 'ICSE (CISCE)',
    shortName: 'ICSE',
    description: 'Council for the Indian School Certificate Examinations',
    defaultLanguage: 'English',
    officialSources: [
      'CISCE ICSE Regulations & Syllabuses (cisce.org)',
      'CISCE Specimen Question Papers & Concise Reference Curriculum',
    ],
  },
  {
    id: 'other',
    name: 'State Board / NCERT',
    shortName: 'Other Board',
    description: 'NCERT-aligned syllabus for State Boards (UP, MP, RBSE, HBSE, JAC, etc.)',
    defaultLanguage: 'English',
    officialSources: [
      'Official NCERT Core Curriculum & Textbooks (ncert.nic.in)',
      'State Board Secondary Syllabus Standards',
    ],
  },
];

export const CLASS_DEFINITIONS: ClassDefinition[] = [
  { id: 'class-10', label: 'Class 10th BSEB', shortLabel: '10th BSEB', phase: 'A', fullSupport: true },
  { id: 'class-11-jee', label: 'CLASS 11 JEE', shortLabel: '11th JEE', phase: 'A', fullSupport: true },
  { id: 'class-11-jee-adv', label: 'CLASS 11 JEE ADVANCE', shortLabel: '11th JEE Adv', phase: 'A', fullSupport: true },
  { id: 'class-12-jee', label: 'CLASS 12TH JEE', shortLabel: '12th JEE', phase: 'A', fullSupport: true },
  { id: 'class-12-jee-adv', label: 'CLASS 12TH JEE ADVANCE', shortLabel: '12th JEE Adv', phase: 'A', fullSupport: true },
  { id: 'class-11', label: 'Class 11', shortLabel: '11th', phase: 'B', fullSupport: false },
  { id: 'class-12', label: 'Class 12', shortLabel: '12th', phase: 'B', fullSupport: false },
  { id: 'class-9', label: 'Class 9', shortLabel: '9th', phase: 'B', fullSupport: false },
  { id: 'class-8', label: 'Class 8', shortLabel: '8th', phase: 'C', fullSupport: false },
  { id: 'class-7', label: 'Class 7', shortLabel: '7th', phase: 'C', fullSupport: false },
  { id: 'class-6', label: 'Class 6', shortLabel: '6th', phase: 'C', fullSupport: false },
];

export const PRIORITY_GENERATION_SEQUENCE = [
  {
    step: 1,
    classId: 'class-10',
    classLabel: 'Class 10th BSEB',
    boardId: 'bseb' as BoardId,
    languageMode: 'hindi_with_english_terms' as const,
  },
  {
    step: 2,
    classId: 'class-11-jee',
    classLabel: 'CLASS 11 JEE',
    boardId: 'bseb' as BoardId,
    languageMode: 'bilingual_hindi_english_bridge' as const,
  },
  {
    step: 3,
    classId: 'class-11-jee-adv',
    classLabel: 'CLASS 11 JEE ADVANCE',
    boardId: 'bseb' as BoardId,
    languageMode: 'bilingual_hindi_english_bridge' as const,
  },
  {
    step: 4,
    classId: 'class-12-jee',
    classLabel: 'CLASS 12TH JEE',
    boardId: 'bseb' as BoardId,
    languageMode: 'bilingual_hindi_english_bridge' as const,
  },
  {
    step: 5,
    classId: 'class-12-jee-adv',
    classLabel: 'CLASS 12TH JEE ADVANCE',
    boardId: 'bseb' as BoardId,
    languageMode: 'bilingual_hindi_english_bridge' as const,
  },
] as const;

export function isJeeBilingualTrack(classId: string, classLabel?: string | null): boolean {
  const combined = `${classId || ''} ${classLabel || ''}`.toLowerCase();
  return /\b(jee|iit|advance|adv)\b/.test(combined);
}

export function isJeeAdvancedTrack(classId: string, classLabel?: string | null): boolean {
  const combined = `${classId || ''} ${classLabel || ''}`.toLowerCase();
  return /\b(adv|advance|advanced|iit)\b/.test(combined);
}

/**
 * Returns false for national competitive tracks (JEE Main, JEE Advance, IIT, NEET)
 * where asking for a school/state board is unnecessary, and true for school classes (6th–12th).
 */
export function doesClassRequireBoard(
  classIdOrLabel: string | null | undefined,
  extraLabel?: string | null
): boolean {
  const combined = `${classIdOrLabel || ''} ${extraLabel || ''}`.toLowerCase();
  if (!combined.trim()) return true;
  if (/\b(jee|iit|neet|advance|adv|competitive)\b/.test(combined)) {
    return false;
  }
  return true;
}

export const PROFILE_BOARD_PRESETS: Array<{
  key: string;
  boardId: BoardId;
  label: string;
  shortLabel: string;
}> = [
  { key: 'bseb', boardId: 'bseb', label: 'Bihar Board (BSEB)', shortLabel: 'Bihar Board' },
  { key: 'cbse', boardId: 'cbse', label: 'CBSE (NCERT)', shortLabel: 'CBSE' },
  { key: 'icse', boardId: 'icse', label: 'ICSE (CISCE)', shortLabel: 'ICSE' },
  { key: 'up', boardId: 'other', label: 'UP Board', shortLabel: 'UP Board' },
  { key: 'other', boardId: 'other', label: 'Other Board', shortLabel: 'Other' },
];

export function parseProfileClassAndBoard(rawStudentClass: string | null | undefined): {
  classId: string;
  classLabel: string;
  customClassInput: string;
  boardKey: string;
  boardId: BoardId;
  customBoardInput: string;
  requiresBoard: boolean;
} {
  const raw = (rawStudentClass || '').trim();
  if (!raw) {
    return {
      classId: 'class-10',
      classLabel: 'Class 10th BSEB',
      customClassInput: '',
      boardKey: 'bseb',
      boardId: 'bseb',
      customBoardInput: '',
      requiresBoard: true,
    };
  }

  // Extract optional parenthetical board e.g. "Class 10th (Bihar Board)"
  const parenMatch = raw.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  const classPart = (parenMatch ? parenMatch[1] : raw).trim();
  const boardPart = (parenMatch ? parenMatch[2] : '').trim();

  const lowerClass = classPart.toLowerCase();
  const lowerFull = raw.toLowerCase();

  let classId = 'class-10';
  let classLabel = 'Class 10th BSEB';
  let customClassInput = '';

  const isJee = /\b(jee|iit)\b/.test(lowerFull);
  const isAdv = /\b(adv|advance|advanced|iit)\b/.test(lowerFull);

  if (isJee && /\b11(?:th)?\b/.test(lowerFull)) {
    classId = isAdv ? 'class-11-jee-adv' : 'class-11-jee';
    classLabel = isAdv ? 'CLASS 11 JEE ADVANCE' : 'CLASS 11 JEE';
  } else if (isJee && /\b12(?:th)?\b/.test(lowerFull)) {
    classId = isAdv ? 'class-12-jee-adv' : 'class-12-jee';
    classLabel = isAdv ? 'CLASS 12TH JEE ADVANCE' : 'CLASS 12TH JEE';
  } else if (/\b10(?:th)?\b/.test(lowerClass)) {
    classId = 'class-10';
    classLabel = 'Class 10th';
  } else if (/\b11(?:th)?\b/.test(lowerClass)) {
    classId = 'class-11';
    classLabel = 'Class 11';
  } else if (/\b12(?:th)?\b/.test(lowerClass)) {
    classId = 'class-12';
    classLabel = 'Class 12';
  } else if (/\b9(?:th)?\b/.test(lowerClass)) {
    classId = 'class-9';
    classLabel = 'Class 9';
  } else if (/\b8(?:th)?\b/.test(lowerClass) || /6\s*[–-]\s*8/.test(lowerClass)) {
    classId = 'class-8';
    classLabel = 'Class 8';
  } else if (/\b7(?:th)?\b/.test(lowerClass)) {
    classId = 'class-7';
    classLabel = 'Class 7';
  } else if (/\b6(?:th)?\b/.test(lowerClass)) {
    classId = 'class-6';
    classLabel = 'Class 6';
  } else {
    classId = 'other';
    classLabel = classPart || 'Custom Class';
    customClassInput = classPart;
  }

  const requiresBoard = doesClassRequireBoard(classId, classPart);

  let boardKey = 'bseb';
  let boardId: BoardId = 'bseb';
  let customBoardInput = '';

  const boardProbe = `${boardPart} ${raw}`.toLowerCase();
  if (/\b(bseb|bihar\s*board)\b/.test(boardProbe)) {
    boardKey = 'bseb';
    boardId = 'bseb';
  } else if (/\b(cbse|ncert)\b/.test(boardProbe)) {
    boardKey = 'cbse';
    boardId = 'cbse';
  } else if (/\b(icse|cisce|isc)\b/.test(boardProbe)) {
    boardKey = 'icse';
    boardId = 'icse';
  } else if (/\b(up\s*board|upmsp)\b/.test(boardProbe)) {
    boardKey = 'up';
    boardId = 'other';
  } else if (boardPart && !/board\s*exam/i.test(boardPart)) {
    boardKey = 'other';
    boardId = 'other';
    customBoardInput = boardPart;
  }

  return {
    classId,
    classLabel,
    customClassInput,
    boardKey,
    boardId,
    customBoardInput,
    requiresBoard,
  };
}

export function formatProfileClassAndBoard(params: {
  classId: string;
  customClassInput?: string;
  boardKey: string;
  customBoardInput?: string;
}): {
  formattedStudentClass: string;
  resolvedClassId: string;
  resolvedClassLabel: string;
  resolvedBoardId: BoardId;
} {
  let resolvedClassId = params.classId;
  let resolvedClassLabel = 'Class 10th';

  if (params.classId === 'other') {
    const cleaned = (params.customClassInput || '').trim() || 'Custom Class';
    const slug = cleaned
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36);
    resolvedClassId = `custom-${slug || 'other'}`;
    resolvedClassLabel = cleaned.slice(0, 48);
  } else {
    const found = CLASS_DEFINITIONS.find((c) => c.id === params.classId);
    if (found) {
      resolvedClassId = found.id;
      resolvedClassLabel = found.id === 'class-10' ? 'Class 10th' : found.label;
    }
  }

  const requiresBoard = doesClassRequireBoard(resolvedClassId, resolvedClassLabel);
  if (!requiresBoard) {
    return {
      formattedStudentClass: resolvedClassLabel,
      resolvedClassId,
      resolvedClassLabel,
      resolvedBoardId: 'bseb',
    };
  }

  const preset =
    PROFILE_BOARD_PRESETS.find((b) => b.key === params.boardKey) ?? PROFILE_BOARD_PRESETS[0];
  const resolvedBoardId: BoardId = preset.boardId;
  const boardDisplay =
    params.boardKey === 'other'
      ? (params.customBoardInput || '').trim() || 'State Board'
      : preset.shortLabel;

  const formattedStudentClass =
    resolvedClassId === 'class-10' && resolvedBoardId === 'bseb'
      ? 'Class 10th BSEB (Bihar Board)'
      : `${resolvedClassLabel} (${boardDisplay})`;

  return {
    formattedStudentClass,
    resolvedClassId,
    resolvedClassLabel:
      resolvedClassId === 'class-10' && resolvedBoardId === 'bseb'
        ? 'Class 10th BSEB'
        : resolvedClassLabel,
    resolvedBoardId,
  };
}

function slugifyId(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/[^a-z0-9-]/g, '')
    .slice(0, 48);
}

export function sanitizePathSegment(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 52);
  return cleaned || fallback;
}

function makeChapters(
  prefix: string,
  textbook: string,
  items: Array<{ number: number; name: string; hindiName?: string; section?: string; topics: string[] }>
): SyllabusChapterDefinition[] {
  return items.map((item) => {
    const slug = slugifyId(item.name) || `ch-${item.number}`;
    return {
      id: `${prefix}_ch${String(item.number).padStart(2, '0')}_${slug}`.slice(0, 72),
      chapterNumber: item.number,
      name: item.name,
      hindiName: item.hindiName,
      sectionLabel: item.section,
      textbookReference: textbook,
      syllabusTopics: item.topics,
    };
  });
}

// ============================================================================
// PHASE A — VERIFIED CLASS 10 COMPLETE SYLLABUS
// PRIORITY 1: BSEB (BIHAR BOARD — BSTBPC / SCERT)
// ============================================================================

const CLASS_10_BSEB_SUBJECTS: SubjectDefinition[] = [
  {
    id: 'science',
    name: 'SCIENCE',
    displayName: 'Science (विज्ञान)',
    icon: 'flask',
    accent: 'cyan',
    description: 'भौतिकी, रसायनशास्त्र एवं जीवविज्ञान — BSEB मैट्रिक (BSTBPC / SCERT)',
    hasParts: true,
    parts: [
      {
        id: 'physics',
        name: 'PHYSICS',
        displayName: 'Physics (भौतिकी)',
        icon: 'atom',
        accent: 'blue',
        description: 'प्रकाश, मानव नेत्र, विद्युत, चुंबकीय प्रभाव एवं ऊर्जा के स्रोत',
        chapters: makeChapters('c10_bseb_phy', 'BSTBPC / SCERT विज्ञान कक्षा 10 (भौतिकी)', [
          {
            number: 1,
            name: 'Light – Reflection and Refraction (प्रकाश-परावर्तन तथा अपवर्तन)',
            topics: [
              'प्रकाश के परावर्तन के नियम व गोलीय दर्पण (अवतल एवं उत्तल)',
              'दर्पण सूत्र (1/v + 1/u = 1/f), आवर्धन एवं चिह्न परिपाटी',
              'प्रकाश का अपवर्तन, स्नेल का नियम एवं अपवर्तनांक',
              'गोलीय लेंस (उत्तल व अवतल), लेंस सूत्र, आवर्धन एवं लेंस की क्षमता (डायोप्टर)',
            ],
          },
          {
            number: 2,
            name: 'The Human Eye and the Colourful World (मानव नेत्र तथा रंगबिरंगा संसार)',
            topics: [
              'मानव नेत्र की संरचना, कार्यप्रणाली व समंजन क्षमता',
              'दृष्टि दोष (निकट, दूर, जरा-दूरदृष्टिता व अबिंदुकता) एवं निवारण',
              'प्रिज्म से प्रकाश का अपवर्तन एवं वर्ण-विक्षेपण (स्पेक्ट्रम)',
              'वायुमंडलीय अपवर्तन (तारों का टिमटिमाना) एवं प्रकाश का प्रकीर्णन (टिंडल प्रभाव)',
            ],
          },
          {
            number: 3,
            name: 'Electricity (विद्युत)',
            topics: [
              'विद्युत धारा, विद्युत परिपथ, विद्युत विभव एवं विभवांतर',
              'ओम का नियम (V = IR), प्रतिरोध एवं प्रतिरोधकता के कारक',
              'प्रतिरोधकों का श्रेणीक्रम एवं समांतरक्रम संयोजन',
              'विद्युत धारा का ऊष्मीय प्रभाव (जूल का नियम H = I²Rt) एवं व्यावहारिक उपयोग',
              'विद्युत शक्ति (P = VI = I²R = V²/R) एवं ऊर्जा का व्यावसायिक मात्रक (kWh)',
            ],
          },
          {
            number: 4,
            name: 'Magnetic Effects of Electric Current (विद्युत धारा के चुंबकीय प्रभाव)',
            topics: [
              'चुंबकीय क्षेत्र और क्षेत्र रेखाएँ, सीधी धारावाही चालक व परिनालिका',
              'मैक्सवेल का दक्षिण-हस्त अंगुष्ठ नियम एवं फ्लेमिंग का वामहस्त नियम',
              'विद्युत मोटर, विद्युत चुंबकीय प्रेरण एवं फ्लेमिंग का दक्षिण-हस्त नियम',
              'विद्युत जनित्र (AC/DC), प्रत्यावर्ती व दिष्ट धारा तथा घरेलू विद्युत परिपथ (फ्यूज, भू-संपर्क)',
            ],
          },
          {
            number: 5,
            name: 'Sources of Energy (ऊर्जा के स्रोत)',
            topics: [
              'उत्तम ईंधन के गुण एवं ऊर्जा के पारंपरिक स्रोत (जीवाश्म ईंधन, तापीय व जल विद्युत)',
              'बायोमास व बायोगैस संयंत्र तथा पवन ऊर्जा',
              'ऊर्जा के गैर-पारंपरिक स्रोत (सौर ऊर्जा, ज्वारीय, भूतापीय व नाभिकीय ऊर्जा)',
              'पर्यावरणीय प्रभाव एवं ऊर्जा संरक्षण',
            ],
          },
        ]),
      },
      {
        id: 'chemistry',
        name: 'CHEMISTRY',
        displayName: 'Chemistry (रसायनशास्त्र)',
        icon: 'beaker',
        accent: 'purple',
        description: 'रासायनिक अभिक्रियाएँ, अम्ल-क्षारक-लवण, धातु-अधातु, कार्बन एवं आवर्त वर्गीकरण',
        chapters: makeChapters('c10_bseb_chem', 'BSTBPC / SCERT विज्ञान कक्षा 10 (रसायनशास्त्र)', [
          {
            number: 1,
            name: 'Chemical Reactions and Equations (रासायनिक अभिक्रियाएँ एवं समीकरण)',
            topics: [
              'रासायनिक समीकरण लिखना एवं संतुलित करना',
              'संयोजन, वियोजन, विस्थापन, द्विविस्थापन एवं ऊष्माक्षेपी/ऊष्माशोषी अभिक्रियाएँ',
              'उपचयन (ऑक्सीकरण), अपचयन (अवकरण) एवं रेडॉक्स अभिक्रिया',
              'संक्षारण एवं विकृतगंधिता (Rancidity)',
            ],
          },
          {
            number: 2,
            name: 'Acids, Bases and Salts (अम्ल, क्षारक एवं लवण)',
            topics: [
              'अम्ल एवं क्षारक के रासायनिक गुणधर्म व सूचक (लिटमस, मेथिल ऑरेंज, फिनॉल्फथेलीन)',
              'pH स्केल एवं दैनिक जीवन में pH का महत्व',
              'महत्वपूर्ण लवण: विरंजक चूर्ण, बेकिंग सोडा, धोने का सोडा एवं प्लास्टर ऑफ पेरिस',
            ],
          },
          {
            number: 3,
            name: 'Metals and Non-metals (धातु एवं अधातु)',
            topics: [
              'धातुओं और अधातुओं के भौतिक एवं रासायनिक गुणधर्म, सक्रियता श्रेणी',
              'आयनिक यौगिकों का निर्माण एवं गुणधर्म',
              'धातुकर्म: अयस्क का सांद्रण, भर्जन, निस्तापन, शोधन एवं संक्षारण से सुरक्षा',
            ],
          },
          {
            number: 4,
            name: 'Carbon and its Compounds (कार्बन एवं उसके यौगिक)',
            topics: [
              'कार्बन में सहसंयोजी आबंधन, शृंखलन व चतुःसंयोजकता',
              'संतृप्त एवं असंतृप्त हाइड्रोकार्बन, समजातीय श्रेणी, प्रकार्यात्मक समूह एवं IUPAC नामकरण',
              'दहन, ऑक्सीकरण, संकलन व प्रतिस्थापन अभिक्रियाएँ',
              'एथेनॉल, एथेनॉइक अम्ल, साबुन एवं अपमार्जक की स्वच्छीकरण क्रिया',
            ],
          },
          {
            number: 5,
            name: 'Periodic Classification of Elements (तत्वों का आवर्त वर्गीकरण)',
            topics: [
              'डॉबेराइनर के त्रिक व न्यूलैंड्स का अष्टक सिद्धांत',
              'मेंडेलीफ की आवर्त सारणी — उपलब्धियाँ एवं सीमाएँ',
              'आधुनिक आवर्त सारणी (मोसले) एवं आवर्ती गुण (संयोजकता, परमाणु आकार, धात्विक गुण)',
            ],
          },
        ]),
      },
      {
        id: 'biology',
        name: 'BIOLOGY',
        displayName: 'Biology (जीवविज्ञान)',
        icon: 'leaf',
        accent: 'emerald',
        description: 'जैव प्रक्रम, नियंत्रण-समन्वय, जनन, आनुवंशिकता, पर्यावरण एवं संसाधन प्रबंधन',
        chapters: makeChapters('c10_bseb_bio', 'BSTBPC / SCERT विज्ञान कक्षा 10 (जीवविज्ञान)', [
          {
            number: 1,
            name: 'Life Processes (जैव प्रक्रम)',
            topics: [
              'पोषण: स्वपोषी (प्रकाश संश्लेषण) व विषमपोषी (अमीबा व मानव पाचन तंत्र)',
              'श्वसन: वायवीय व अवायवीय श्वसन एवं मानव श्वसन तंत्र',
              'वहन: मानव हृदय, दोहरा परिसंचरण, रक्त व लसीका तथा पौधों में जाइलम-फ्लोएम',
              'उत्सर्जन: मानव वृक्क (नेफ्रॉन की संरचना व कार्य) एवं पौधों में उत्सर्जन',
            ],
          },
          {
            number: 2,
            name: 'Control and Coordination (नियंत्रण एवं समन्वय)',
            topics: [
              'तंत्रिका तंत्र: न्यूरॉन की संरचना, प्रतिवर्ती क्रिया व मानव मस्तिष्क के भाग',
              'पौधों में समन्वय: अनुवर्तन गतियाँ एवं पादप हार्मोन (ऑक्सिन, जिबरेलिन, साइटोकाइनिन, एब्सिसिक अम्ल, एथिलीन)',
              'जंतुओं में अंतःस्रावी ग्रंथियाँ एवं हार्मोन (थायरॉक्सिन, इंसुलिन, एड्रीनलीन, वृद्धि हार्मोन)',
            ],
          },
          {
            number: 3,
            name: 'How do Organisms Reproduce? (जीव जनन कैसे करते हैं?)',
            topics: [
              'अलैंगिक जनन: विखंडन, मुकुलन, खंडन, पुनरुद्भवन, बीजाणु समासंघ एवं कायिक प्रवर्धन',
              'पुष्पी पौधों में लैंगिक जनन: परागण, निषेचन एवं बीज/फल निर्माण',
              'मानव में लैंगिक जनन: नर व मादा जनन तंत्र, ऋतुस्राव एवं जनन स्वास्थ्य',
            ],
          },
          {
            number: 4,
            name: 'Heredity and Evolution (आनुवंशिकता एवं जैव विकास)',
            topics: [
              'मेंडल के वंशागति के नियम (प्रभाविता, पृथक्करण, स्वतंत्र अपव्यूहन)',
              'मानव में लिंग निर्धारण (XX / XY)',
              'जैव विकास: उपार्जित व आनुवंशिक लक्षण, समजात व समरूप अंग, जीवाश्म एवं डार्विनवाद',
            ],
          },
          {
            number: 5,
            name: 'Our Environment (हमारा पर्यावरण)',
            topics: [
              'पारितंत्र के जैव व अजैव घटक, आहार शृंखला, आहार जाल एवं 10% ऊर्जा नियम',
              'जैव आवर्धन (Biomagnification), ओजोन परत अपक्षय एवं कचरा प्रबंधन',
            ],
          },
          {
            number: 6,
            name: 'Management of Natural Resources (प्राकृतिक संसाधनों का संपोषित प्रबंधन)',
            topics: [
              '3R/5R सिद्धांत एवं संपोषित विकास',
              'वन एवं वन्यजीव संरक्षण (चिपको आंदोलन, अमृता देवी बिश्नोई)',
              'जल संग्रहण (बाँध, आहार-पाइन), कोयला एवं पेट्रोलियम संरक्षण',
            ],
          },
        ]),
      },
    ],
  },
  {
    id: 'social-science',
    name: 'SOCIAL SCIENCE',
    displayName: 'Social Science (सामाजिक विज्ञान)',
    icon: 'globe',
    accent: 'blue',
    description: 'इतिहास, भूगोल एवं आपदा प्रबंधन, लोकतांत्रिक राजनीति और अर्थशास्त्र — BSEB मैट्रिक',
    hasParts: true,
    parts: [
      {
        id: 'history',
        name: 'HISTORY',
        displayName: 'History (इतिहास की दुनिया)',
        icon: 'landmark',
        accent: 'amber',
        description: 'BSTBPC इतिहास की दुनिया भाग-2 (कक्षा 10)',
        chapters: makeChapters('c10_bseb_hist', 'BSTBPC इतिहास की दुनिया भाग-2 (BSEB कक्षा 10)', [
          { number: 1, name: 'यूरोप में राष्ट्रवाद (Nationalism in Europe)', topics: ['मेजिनी, कावूर व गैरीबाल्डी का योगदान', 'इटली व जर्मनी का एकीकरण', '1830 एवं 1848 की क्रांतियाँ'] },
          { number: 2, name: 'समाजवाद एवं साम्यवाद (Socialism and Communism)', topics: ['कार्ल मार्क्स का सिद्धांत', '1917 की रूसी (बोल्शेविक) क्रांति', 'लेनिन की नई आर्थिक नीति (NEP)'] },
          { number: 3, name: 'हिंद-चीन में राष्ट्रवादी आंदोलन (Nationalist Movement in Indo-China)', topics: ['फ्रांसीसी उपनिवेशवाद', 'हो ची मिन्ह एवं वियतनाम का एकीकरण', 'जिनेवा समझौता'] },
          { number: 4, name: 'भारत में राष्ट्रवाद (Nationalism in India)', topics: ['चंपारण सत्याग्रह, असहयोग, सविनय अवज्ञा व भारत छोड़ो आंदोलन', 'जलियाँवाला बाग हत्याकांड व साइमन कमीशन', 'बिहार में किसान व मजदूर आंदोलन'] },
          { number: 5, name: 'अर्थव्यवस्था और आजीविका (Economy and Livelihood)', topics: ['औद्योगीकरण के कारण व प्रभाव', 'भारत में फैक्ट्री प्रणाली का विकास', 'मजदूर आंदोलन व कुटीर उद्योग'] },
          { number: 6, name: 'शहरीकरण एवं शहरी जीवन (Urbanisation and Urban Life)', topics: ['लंदन, बंबई एवं पटना का शहरी विकास', 'मध्यम वर्ग का उदय एवं शहरी चुनौतियाँ'] },
          { number: 7, name: 'व्यापार और भूमंडलीकरण (Trade and Globalisation)', topics: ['रेशम मार्ग, गिरमिटिया मजदूर व 1929 की आर्थिक महामंदी', 'ब्रेटन वुड्स सम्मेलन एवं विश्व बाजार'] },
          { number: 8, name: 'प्रेस-संस्कृति एवं राष्ट्रवाद (Print Culture and Nationalism)', topics: ['गुटेनबर्ग का छापाखाना', 'भारतीय प्रेस का विकास एवं वर्नाकुलर प्रेस एक्ट'] },
        ]),
      },
      {
        id: 'geography',
        name: 'GEOGRAPHY',
        displayName: 'Geography & Disaster Mgmt (भूगोल)',
        icon: 'globe',
        accent: 'emerald',
        description: 'BSTBPC भारत: संसाधन एवं उपयोग + आपदा प्रबंधन (BSEB कक्षा 10)',
        chapters: makeChapters('c10_bseb_geo', 'BSTBPC भारत: संसाधन एवं उपयोग (BSEB कक्षा 10)', [
          { number: 1, name: 'भारत: संसाधन एवं उपयोग (Resources and Utilisation)', topics: ['संसाधनों के प्रकार व संरक्षण', 'मृदा, जल, वन एवं वन्य प्राणी संसाधन', 'खनिज एवं शक्ति (ऊर्जा) संसाधन'] },
          { number: 2, name: 'कृषि (Agriculture)', topics: ['कृषि के प्रकार (खरीफ, रबी, जायद)', 'प्रमुख फसलें (धान, गेहूँ, चाय, कपास, गन्ना)', 'हरित क्रांति एवं भारतीय कृषि की समस्याएँ'] },
          { number: 3, name: 'निर्माण उद्योग (Manufacturing Industries)', topics: ['उद्योगों का वर्गीकरण व स्थानीयकरण', 'लौह-इस्पात, सूती वस्त्र, चीनी व सूचना प्रौद्योगिकी उद्योग', 'औद्योगिक प्रदूषण नियंत्रण'] },
          { number: 4, name: 'परिवहन, संचार एवं व्यापार (Transport, Communication & Trade)', topics: ['सड़क, रेल, जल एवं वायु परिवहन', 'स्वर्णिम चतुर्भुज व अंतर्राष्ट्रीय व्यापार'] },
          { number: 5, name: 'बिहार: कृषि, वन, खनिज एवं जनसंख्या (Bihar Geography)', topics: ['बिहार की प्रमुख फसलें व नदी घाटी परियोजनाएँ (कोसी, गंडक, सोन)', 'बिहार के खनिज, उद्योग एवं जनसंख्या वितरण'] },
          { number: 6, name: 'आपदा प्रबंधन (Disaster Management)', topics: ['प्राकृतिक आपदा: बाढ़, सुखाड़, भूकंप एवं सुनामी', 'जीवन रक्षक आकस्मिक प्रबंधन एवं वैकल्पिक संचार व्यवस्था'] },
        ]),
      },
      {
        id: 'civics',
        name: 'CIVICS',
        displayName: 'Civics / Political Science (लोकतांत्रिक राजनीति)',
        icon: 'scale',
        accent: 'purple',
        description: 'BSTBPC लोकतांत्रिक राजनीति भाग-2 (BSEB कक्षा 10)',
        chapters: makeChapters('c10_bseb_civ', 'BSTBPC लोकतांत्रिक राजनीति भाग-2 (BSEB कक्षा 10)', [
          { number: 1, name: 'लोकतंत्र में सत्ता की साझेदारी (Power Sharing in Democracy)', topics: ['सामाजिक भेदभाव, जाति, धर्म एवं लैंगिक मसले', 'सत्ता की साझेदारी के विभिन्न रूप'] },
          { number: 2, name: 'सत्ता में साझेदारी की कार्यप्रणाली (Working of Power Sharing)', topics: ['संघीय शासन व्यवस्था', 'बिहार में पंचायती राज व्यवस्था (ग्राम पंचायत, पंचायत समिति, जिला परिषद)', 'नगर निगम एवं नगर परिषद'] },
          { number: 3, name: 'लोकतंत्र में प्रतिस्पर्धा एवं संघर्ष (Competition & Struggles)', topics: ['जन-संघर्ष (बिहार में छात्र आंदोलन, चिपको आंदोलन, ताड़ी विरोधी आंदोलन)', 'राजनीतिक दलों के कार्य एवं राष्ट्रीय/क्षेत्रीय दल'] },
          { number: 4, name: 'लोकतंत्र की उपलब्धियाँ (Outcomes of Democracy)', topics: ['उत्तरदायी, जिम्मेदार एवं वैध शासन', 'आर्थिक संवृद्धि, असमानता एवं सामाजिक विविधता में सामंजस्य'] },
          { number: 5, name: 'लोकतंत्र की चुनौतियाँ (Challenges to Democracy)', topics: ['परिवारवाद, क्षेत्रवाद, भ्रष्टाचार व राजनीतिक सुधार'] },
        ]),
      },
      {
        id: 'economics',
        name: 'ECONOMICS',
        displayName: 'Economics (हमारी अर्थव्यवस्था)',
        icon: 'trending',
        accent: 'rose',
        description: 'BSTBPC हमारी अर्थव्यवस्था भाग-2 (BSEB कक्षा 10)',
        chapters: makeChapters('c10_bseb_eco', 'BSTBPC हमारी अर्थव्यवस्था भाग-2 (BSEB कक्षा 10)', [
          { number: 1, name: 'अर्थव्यवस्था एवं इसके विकास का इतिहास', topics: ['प्राथमिक, द्वितीयक एवं तृतीयक क्षेत्र', 'मिश्रित अर्थव्यवस्था, नीति आयोग/योजना आयोग व मानव विकास सूचकांक', 'बिहार के आर्थिक पिछड़ेपन के कारण व उपाय'] },
          { number: 2, name: 'राज्य एवं राष्ट्र की आय (State & National Income)', topics: ['GDP, GNP, NNP एवं प्रति व्यक्ति आय', 'राष्ट्रीय आय की गणना की विधियाँ'] },
          { number: 3, name: 'मुद्रा, बचत एवं साख (Money, Savings & Credit)', topics: ['वस्तु-विनिमय प्रणाली की कठिनाइयाँ', 'मुद्रा के कार्य, एटीएम, क्रेडिट कार्ड एवं साख'] },
          { number: 4, name: 'हमारी वित्तीय संस्थाएँ (Our Financial Institutions)', topics: ['केंद्रीय बैंक (RBI), व्यावसायिक बैंक, सहकारिता व स्वयं सहायता समूह (SHG)', 'सूक्ष्म वित्त एवं बिहार की वित्तीय संस्थाएँ'] },
          { number: 5, name: 'रोजगार एवं सेवाएँ (Employment and Services)', topics: ['आर्थिक विकास के मुख्य क्षेत्र', 'बाह्यस्रोती (Outsourcing) व मानव पूँजी के प्रमुख घटक'] },
          { number: 6, name: 'वैश्वीकरण (Globalisation)', topics: ['बहुराष्ट्रीय कंपनियाँ (MNCs), WTO, उदारीकरण एवं निजीकरण', 'बिहार व भारत पर वैश्वीकरण का प्रभाव'] },
          { number: 7, name: 'उपभोक्ता जागरण एवं संरक्षण (Consumer Awareness)', topics: ['उपभोक्ता के अधिकार व कर्तव्य', 'उपभोक्ता संरक्षण अधिनियम 1986, मानक चिह्न (ISI, Agmark, Hallmark)'] },
        ]),
      },
    ],
  },
  {
    id: 'hindi',
    name: 'HINDI',
    displayName: 'Hindi (गोधूलि · वर्णिका)',
    icon: 'languages',
    accent: 'violet',
    description: 'BSEB मैट्रिक हिंदी — गोधूलि भाग-2, वर्णिका भाग-2 एवं हिंदी व्याकरण',
    hasParts: false,
    chapters: makeChapters('c10_bseb_hin', 'BSTBPC गोधूलि भाग-2 एवं वर्णिका भाग-2 (BSEB कक्षा 10)', [
      { number: 1, name: 'श्रम विभाजन और जाति प्रथा (भीमराव आंबेडकर)', section: 'गोधूलि भाग-2 · गद्य', topics: ['जाति प्रथा की हानियाँ', 'लोकतंत्र और आदर्श समाज'] },
      { number: 2, name: 'विष के दाँत (नलिन विलोचन शर्मा)', section: 'गोधूलि भाग-2 · गद्य', topics: ['सेन साहब व मदन का प्रसंग', 'मध्यमवर्गीय अंतर्विरोध'] },
      { number: 3, name: 'भारत से हम क्या सीखें (मैक्स मूलर)', section: 'गोधूलि भाग-2 · गद्य', topics: ['भारत की प्राचीन संस्कृति, संस्कृत भाषा और दर्शन'] },
      { number: 4, name: 'नाखून क्यों बढ़ते हैं (हजारी प्रसाद द्विवेदी)', section: 'गोधूलि भाग-2 · गद्य', topics: ['पाशविक वृत्ति बनाम मानवता व अहिंसा'] },
      { number: 5, name: 'नागरी लिपि (गुणाकर मुले)', section: 'गोधूलि भाग-2 · गद्य', topics: ['देवनागरी लिपि का ऐतिहासिक विकास'] },
      { number: 6, name: 'बहादुर (अमरकांत)', section: 'गोधूलि भाग-2 · गद्य', topics: ['दिल बहादुर का चरित्र चित्रण', 'मध्यमवर्गीय संवेदनहीनता'] },
      { number: 7, name: 'परंपरा का मूल्यांकन एवं जित-जित मैं निरखत हूँ', section: 'गोधूलि भाग-2 · गद्य', topics: ['रामविलास शर्मा का साहित्य चिंतन', 'पंडित बिरजू महाराज का कथक जीवन'] },
      { number: 8, name: 'राम बिनु बिरथे जगि जनमा (गुरु नानक) व प्रेम अयनि श्री राधिका (रसखान)', section: 'गोधूलि भाग-2 · काव्य', topics: ['निर्गुण भक्ति व नाम स्मरण', 'कृष्ण-राधा भक्ति पद'] },
      { number: 9, name: 'स्वदेशी (प्रेमघन), भारतमाता (सुमित्रानंदन पंत) व जनतंत्र का जन्म (दिनकर)', section: 'गोधूलि भाग-2 · काव्य', topics: ['स्वदेशी भावना', 'ग्रामीण भारत', 'लोकतंत्र में जनता की शक्ति'] },
      { number: 10, name: 'दही वाली मंगम्मा, ढहते विश्वास, माँ, नगर एवं धरती कब तक घूमेगी', section: 'वर्णिका भाग-2', topics: ['पाँच प्रमुख क्षेत्रीय कहानियों का सारांश, पात्र-परिचय एवं प्रमुख प्रश्न'] },
      { number: 11, name: 'संपूर्ण हिंदी व्याकरण (संधि, समास, कारक, उपसर्ग-प्रत्यय, पर्यायवाची व मुहावरे)', section: 'व्याकरण', topics: ['स्वर-व्यंजन-विसर्ग संधि', 'समास भेद', 'कारक चिह्न', 'उपसर्ग, प्रत्यय एवं वाक्य शुद्धि'] },
    ]),
  },
  {
    id: 'maths',
    name: 'MATHS',
    displayName: 'Maths (गणित · BSEB)',
    icon: 'calculator',
    accent: 'emerald',
    description: 'BSTBPC / SCERT कक्षा 10 गणित — सभी 15 अध्याय (वस्तुनिष्ठ व दीर्घ उत्तरीय)',
    hasParts: false,
    chapters: makeChapters('c10_bseb_math', 'BSTBPC / SCERT गणित कक्षा 10 (BSEB)', [
      { number: 1, name: 'Real Numbers (वास्तविक संख्याएँ)', topics: ['यूक्लिड विभाजन प्रमेयिका व HCF/LCM', 'अंकगणित की आधारभूत प्रमेय', 'अपरिमेय संख्याओं की सिद्धि व दशमलव प्रसार'] },
      { number: 2, name: 'Polynomials (बहुपद)', topics: ['बहुपद के शून्यकों का ज्यामितीय अर्थ', 'शून्यकों एवं गुणांकों में संबंध', 'बहुपदों के लिए विभाजन एल्गोरिथ्म'] },
      { number: 3, name: 'Pair of Linear Equations in Two Variables (दो चर वाले रैखिक समीकरण युग्म)', topics: ['ग्राफीय विधि, प्रतिस्थापन, विलोपन एवं वज्र-गुणन विधि', 'संगत व असंगत समीकरण युग्म की शर्तें'] },
      { number: 4, name: 'Quadratic Equations (द्विघात समीकरण)', topics: ['गुणनखंडन, पूर्ण वर्ग एवं द्विघाती सूत्र (श्रीधराचार्य सूत्र)', 'विविक्तकर (D = b² - 4ac) एवं मूलों की प्रकृति'] },
      { number: 5, name: 'Arithmetic Progressions (समांतर श्रेढ़ियाँ)', topics: ['AP का nवाँ पद (an = a + (n-1)d)', 'प्रथम n पदों का योग (Sn)'] },
      { number: 6, name: 'Triangles (त्रिभुज)', topics: ['थेल्स प्रमेय (BPT) व इसका विलोम', 'त्रिभुजों की समरूपता कसौटियाँ (AAA, SSS, SAS)', 'पाइथागोरस प्रमेय एवं क्षेत्रफल अनुपात प्रमेय'] },
      { number: 7, name: 'Coordinate Geometry (निर्देशांक ज्यामिति)', topics: ['दूरी सूत्र, विभाजन सूत्र, मध्य-बिंदु सूत्र', 'त्रिभुज का क्षेत्रफल एवं संरेखता शर्त'] },
      { number: 8, name: 'Introduction to Trigonometry (त्रिकोणमिति का परिचय)', topics: ['त्रिकोणमितीय अनुपात, विशिष्ट कोणों (0°–90°) के मान', 'पूरक कोणों के अनुपात व त्रिकोणमितीय सर्वसमिकाएँ'] },
      { number: 9, name: 'Some Applications of Trigonometry (त्रिकोणमिति के कुछ अनुप्रयोग)', topics: ['उन्नयन कोण एवं अवनमन कोण', 'ऊँचाई और दूरी पर आधारित बोर्ड प्रश्न'] },
      { number: 10, name: 'Circles (वृत्त)', topics: ['वृत्त की स्पर्श रेखा, प्रमेय 10.1 एवं 10.2', 'बाह्य बिंदु से खींची स्पर्श रेखाओं की लंबाई'] },
      { number: 11, name: 'Constructions (रचनाएँ)', topics: ['रेखाखंड का विभाजन, समरूप त्रिभुज की रचना', 'किसी वृत्त पर स्पर्श रेखाओं की रचना'] },
      { number: 12, name: 'Areas Related to Circles (वृत्तों से संबंधित क्षेत्रफल)', topics: ['वृत्त का परिमाप व क्षेत्रफल', 'त्रिज्यखंड एवं वृत्तखंड का क्षेत्रफल'] },
      { number: 13, name: 'Surface Areas and Volumes (पृष्ठीय क्षेत्रफल और आयतन)', topics: ['ठोसों के संयोजन का पृष्ठीय क्षेत्रफल व आयतन', 'शंकु का छिन्नक (Frustum of a Cone)'] },
      { number: 14, name: 'Statistics (सांख्यिकी)', topics: ['वर्गीकृत आँकड़ों का माध्य, बहुलक एवं माध्यक', 'संचयी बारंबारता वक्र (तोरण / Ogive)'] },
      { number: 15, name: 'Probability (प्रायिकता)', topics: ['प्रायिकता की सैद्धांतिक परिभाषा P(E)', 'सिक्का, पासा, ताश की गड्डी व पूरक घटनाएँ'] },
    ]),
  },
  {
    id: 'sanskrit',
    name: 'SANSKRIT',
    displayName: 'Sanskrit (पीयूषम् भाग-2)',
    icon: 'scroll',
    accent: 'amber',
    description: 'BSEB मैट्रिक संस्कृत — पीयूषम् भाग-2 एवं संस्कृत व्याकरण',
    hasParts: false,
    chapters: makeChapters('c10_bseb_san', 'BSTBPC पीयूषम् द्वितीयो भागः (BSEB कक्षा 10)', [
      { number: 1, name: 'मङ्गलम् (प्रथमः पाठः)', topics: ['उपनिषद् के पाँच मंत्र', 'सत्य और आत्मा का स्वरूप'] },
      { number: 2, name: 'पाटलिपुत्रवैभवम् (द्वितीयः पाठः)', topics: ['पटना का प्राचीन इतिहास', 'मेगास्थनीज, फाह्यान एवं प्रमुख दर्शनीय स्थल'] },
      { number: 3, name: 'अलसकथा (तृतीयः पाठः)', topics: ['विद्यापति रचित पुरुषपरीक्षा कथा', 'आलस्य का दुष्परिणाम'] },
      { number: 4, name: 'संस्कृतसाहित्ये लेखिकाः (चतुर्थः पाठः)', topics: ['वैदिक एवं आधुनिक संस्कृत कवयित्रियाँ (गार्गी, मैत्रेयी, विजयाङ्का, पण्डिता क्षमाराव)'] },
      { number: 5, name: 'भारतमहिमा (पञ्चमः पाठः)', topics: ['विष्णु पुराण व भागवत पुराण श्लोक', 'भारतभूमि की महिमा'] },
      { number: 6, name: 'भारतीयसंस्काराः एवं नीतिश्लोकाः', topics: ['षोडश संस्कार', 'विदुर नीति के प्रमुख श्लोक'] },
      { number: 7, name: 'कर्मवीरकथा एवं स्वामी दयानन्दः', topics: ['रामप्रवेश राम का संघर्ष', 'आर्य समाज व स्वामी दयानंद का योगदान'] },
      { number: 8, name: 'व्याघ्रपथिककथा, कर्णस्य दानवीरता एवं विश्वशान्तिः', topics: ['हितोपदेश कथा (लोभ का फल)', 'भास कृत कर्णभार नाटक', 'अशांति के कारण व निवारण'] },
      { number: 9, name: 'संस्कृत व्याकरण: संधि, समास, कारक सूत्र, प्रत्यय एवं अनुवाद', topics: ['संधि-विच्छेद', 'विभक्ति व कारक सूत्र', 'लकार व अनुवाद नियम'] },
    ]),
  },
  {
    id: 'english',
    name: 'ENGLISH',
    displayName: 'English (Panorama Part-2)',
    icon: 'book',
    accent: 'blue',
    description: 'BSEB Class 10 English — Panorama Part-II (Prose, Poetry) & Grammar',
    hasParts: false,
    chapters: makeChapters('c10_bseb_eng', 'BSTBPC Panorama Part-II (BSEB Class 10)', [
      { number: 1, name: 'The Pace for Living (R. C. Hutchinson)', section: 'Prose', topics: ['Fast modern life vs slow thinkers', 'Corn-merchant in Dublin'] },
      { number: 2, name: 'Me and the Ecology Bit (Joan Lexau)', section: 'Prose', topics: ['Environmental awareness in everyday neighbourhood habits'] },
      { number: 3, name: 'Gillu (Mahadevi Verma)', section: 'Prose', topics: ['Compassion for an injured baby squirrel', 'Bond between humans and animals'] },
      { number: 4, name: 'What is Wrong with Indian Films (Satyajit Ray)', section: 'Prose', topics: ['Realism and artistic storytelling in Indian cinema'] },
      { number: 5, name: 'Acceptance Speech (Aung San Suu Kyi) & Once Upon a Time (Toni Morrison)', section: 'Prose', topics: ['Nobel Peace Prize message', 'Power and responsibility of language'] },
      { number: 6, name: 'The Unity of Indian Culture & Little Girls Wiser Than Men', section: 'Prose', topics: ['Humayun Kabir on cultural synthesis', 'Leo Tolstoy’s story of forgiveness'] },
      { number: 7, name: 'Poetry: God Made the Country, Ode on Solitude, Polythene Bag & Thinner Than a Crescent', section: 'Poetry', topics: ['Themes, central ideas & literary devices across BSEB poems'] },
      { number: 8, name: 'Grammar & Composition (Tense, Voice, Narration, Prepositions & Letter/Essay)', section: 'Grammar', topics: ['Active-Passive Voice', 'Direct-Indirect Speech', 'Prepositions & Translation'] },
    ]),
  },
];

// ============================================================================
// CBSE (NCERT) CLASS 10 VERIFIED SYLLABUS
// ============================================================================

const CLASS_10_CBSE_SUBJECTS: SubjectDefinition[] = [
  {
    id: 'science',
    name: 'SCIENCE',
    displayName: 'Science',
    icon: 'flask',
    accent: 'cyan',
    description: 'Physics, Chemistry & Biology — Official NCERT Class 10 Science',
    hasParts: true,
    parts: [
      {
        id: 'physics',
        name: 'PHYSICS',
        displayName: 'Physics',
        icon: 'atom',
        accent: 'blue',
        description: 'Light, Human Eye, Electricity & Magnetic Effects',
        chapters: makeChapters('c10_cbse_phy', 'NCERT Science Class X (Official Textbook)', [
          {
            number: 1,
            name: 'Light – Reflection and Refraction',
            topics: [
              'Reflection of light by curved surfaces, spherical mirrors & mirror formula',
              'Refraction of light, laws of refraction, refractive index',
              'Spherical lenses, lens formula, magnification & power of a lens',
            ],
          },
          {
            number: 2,
            name: 'The Human Eye and the Colourful World',
            topics: [
              'Human eye structure & power of accommodation',
              'Defects of vision (myopia, hypermetropia, presbyopia) & corrections',
              'Prism dispersion, atmospheric refraction & Tyndall scattering',
            ],
          },
          {
            number: 3,
            name: 'Electricity',
            topics: [
              'Electric current, electric potential & potential difference',
              'Circuit diagrams & Ohm’s law',
              'Resistance, resistivity & factors affecting resistance',
              'Series and parallel combinations of resistors',
              'Heating effect of electric current (Joule’s law), electric power & kWh',
            ],
          },
          {
            number: 4,
            name: 'Magnetic Effects of Electric Current',
            topics: [
              'Magnetic field lines, straight conductor, circular loop & solenoid',
              'Right-hand thumb rule & Fleming’s left-hand rule',
              'AC vs DC & domestic electric circuits (fuse, earthing, short-circuit)',
            ],
          },
        ]),
      },
      {
        id: 'chemistry',
        name: 'CHEMISTRY',
        displayName: 'Chemistry',
        icon: 'beaker',
        accent: 'purple',
        description: 'Chemical Reactions, Acids-Bases-Salts, Metals & Carbon Compounds',
        chapters: makeChapters('c10_cbse_chem', 'NCERT Science Class X (Official Textbook)', [
          { number: 1, name: 'Chemical Reactions and Equations', topics: ['Balanced chemical equations', 'Combination, decomposition, displacement, double displacement & redox reactions', 'Corrosion & rancidity'] },
          { number: 2, name: 'Acids, Bases and Salts', topics: ['Chemical properties of acids & bases', 'pH scale & importance in daily life', 'Bleaching powder, baking soda, washing soda & Plaster of Paris'] },
          { number: 3, name: 'Metals and Non-metals', topics: ['Physical & chemical properties, reactivity series', 'Ionic compounds & metallurgy', 'Corrosion prevention & alloys'] },
          { number: 4, name: 'Carbon and its Compounds', topics: ['Covalent bonding, catenation & versatile nature of carbon', 'Homologous series, functional groups & IUPAC nomenclature', 'Ethanol, ethanoic acid, soaps & detergents'] },
        ]),
      },
      {
        id: 'biology',
        name: 'BIOLOGY',
        displayName: 'Biology',
        icon: 'leaf',
        accent: 'emerald',
        description: 'Life Processes, Control & Coordination, Reproduction, Heredity & Environment',
        chapters: makeChapters('c10_cbse_bio', 'NCERT Science Class X (Official Textbook)', [
          { number: 1, name: 'Life Processes', topics: ['Nutrition (photosynthesis & human digestion)', 'Respiration (aerobic & anaerobic)', 'Transportation (heart, double circulation, xylem & phloem)', 'Excretion (nephron & plant excretion)'] },
          { number: 2, name: 'Control and Coordination', topics: ['Neurons, reflex arc & human brain', 'Tropic movements & plant hormones', 'Endocrine glands & animal hormones'] },
          { number: 3, name: 'How do Organisms Reproduce?', topics: ['Asexual modes of reproduction', 'Sexual reproduction in flowering plants', 'Human reproductive system & reproductive health'] },
          { number: 4, name: 'Heredity', topics: ['Accumulation of variation', 'Mendel’s laws of inheritance (monohybrid & dihybrid cross)', 'Sex determination in humans'] },
          { number: 5, name: 'Our Environment', topics: ['Ecosystem, food chains, food webs & 10% energy law', 'Biological magnification, ozone depletion & waste management'] },
        ]),
      },
    ],
  },
  {
    id: 'social-science',
    name: 'SOCIAL SCIENCE',
    displayName: 'Social Science',
    icon: 'globe',
    accent: 'blue',
    description: 'History, Geography, Political Science (Civics) & Economics — NCERT Class 10',
    hasParts: true,
    parts: [
      {
        id: 'history',
        name: 'HISTORY',
        displayName: 'History',
        icon: 'landmark',
        accent: 'amber',
        description: 'India and the Contemporary World – II',
        chapters: makeChapters('c10_cbse_hist', 'NCERT History: India and the Contemporary World – II', [
          { number: 1, name: 'The Rise of Nationalism in Europe', topics: ['French Revolution, Liberal Nationalism, Unification of Germany & Italy, Balkans'] },
          { number: 2, name: 'Nationalism in India', topics: ['Satyagraha, Non-Cooperation, Civil Disobedience & Salt March', 'Sense of collective belonging'] },
          { number: 3, name: 'The Making of a Global World', topics: ['Silk routes, food travels, conquest, disease & trade'] },
          { number: 4, name: 'The Age of Industrialisation', topics: ['Proto-industrialisation, factories in Britain & colonial India'] },
          { number: 5, name: 'Print Culture and the Modern World', topics: ['Gutenberg press, print revolution in Europe & India, censorship'] },
        ]),
      },
      {
        id: 'geography',
        name: 'GEOGRAPHY',
        displayName: 'Geography',
        icon: 'globe',
        accent: 'emerald',
        description: 'Contemporary India – II',
        chapters: makeChapters('c10_cbse_geo', 'NCERT Geography: Contemporary India – II', [
          { number: 1, name: 'Resources and Development', topics: ['Resource planning, land utilisation & soil types of India'] },
          { number: 2, name: 'Forest and Wildlife Resources', topics: ['Biodiversity conservation, Project Tiger & community forests'] },
          { number: 3, name: 'Water Resources', topics: ['Water scarcity, multi-purpose river projects & rainwater harvesting'] },
          { number: 4, name: 'Agriculture', topics: ['Cropping seasons (Rabi, Kharif, Zaid), major crops & reforms'] },
          { number: 5, name: 'Minerals and Energy Resources', topics: ['Ferrous/non-ferrous minerals, conventional & non-conventional energy'] },
          { number: 6, name: 'Manufacturing Industries', topics: ['Agro-based & mineral-based industries, industrial pollution'] },
          { number: 7, name: 'Lifelines of National Economy', topics: ['Roadways, railways, pipelines, waterways, airways & trade'] },
        ]),
      },
      {
        id: 'civics',
        name: 'CIVICS',
        displayName: 'Civics / Political Science',
        icon: 'scale',
        accent: 'purple',
        description: 'Democratic Politics – II',
        chapters: makeChapters('c10_cbse_civ', 'NCERT Political Science: Democratic Politics – II', [
          { number: 1, name: 'Power-sharing', topics: ['Belgium & Sri Lanka case studies, horizontal & vertical power sharing'] },
          { number: 2, name: 'Federalism', topics: ['Union, State & Concurrent lists, decentralisation & Panchayati Raj'] },
          { number: 3, name: 'Gender, Religion and Caste', topics: ['Women’s representation, secularism & caste in politics'] },
          { number: 4, name: 'Political Parties', topics: ['Functions, national & state parties, challenges & reforms'] },
          { number: 5, name: 'Outcomes of Democracy', topics: ['Accountable government, economic growth, dignity & equality'] },
        ]),
      },
      {
        id: 'economics',
        name: 'ECONOMICS',
        displayName: 'Economics',
        icon: 'trending',
        accent: 'rose',
        description: 'Understanding Economic Development',
        chapters: makeChapters('c10_cbse_eco', 'NCERT Economics: Understanding Economic Development', [
          { number: 1, name: 'Development', topics: ['Per capita income, HDI, BMI & sustainable development'] },
          { number: 2, name: 'Sectors of the Indian Economy', topics: ['Primary, secondary & tertiary sectors, MGNREGA, organised vs unorganised'] },
          { number: 3, name: 'Money and Credit', topics: ['Double coincidence of wants, RBI, formal vs informal credit & SHGs'] },
          { number: 4, name: 'Globalisation and the Indian Economy', topics: ['MNCs, liberalisation, WTO & impact of globalisation'] },
        ]),
      },
    ],
  },
  {
    id: 'hindi',
    name: 'HINDI',
    displayName: 'Hindi (क्षितिज · कृतिका)',
    icon: 'languages',
    accent: 'violet',
    description: 'NCERT कक्षा 10 हिंदी — क्षितिज भाग-2, कृतिका भाग-2 एवं व्याकरण',
    hasParts: false,
    chapters: makeChapters('c10_cbse_hin', 'NCERT क्षितिज भाग-2 एवं कृतिका भाग-2 (कक्षा 10)', [
      { number: 1, name: 'सूरदास के पद (काव्य खंड)', section: 'क्षितिज भाग-2', topics: ['उद्धव-गोपी संवाद', 'भ्रमरगीत एवं सगुण भक्ति'] },
      { number: 2, name: 'राम-लक्ष्मण-परशुराम संवाद (तुलसीदास)', section: 'क्षितिज भाग-2', topics: ['रामचरितमानस बालकांड अंश', 'वीर व हास्य रस'] },
      { number: 3, name: 'आत्मकथ्य (जयशंकर प्रसाद) एवं उत्साह / अट नहीं रही है (निराला)', section: 'क्षितिज भाग-2', topics: ['छायावादी भावबोध', 'बादल का आह्वान व फागुन सौंदर्य'] },
      { number: 4, name: 'नेताजी का चश्मा (स्वयं प्रकाश) एवं बालगोबिन भगत (रामवृक्ष बेनीपुरी)', section: 'क्षितिज भाग-2', topics: ['देशभक्ति का सामान्य रूप', 'गृहस्थ संन्यासी बालगोबिन भगत'] },
      { number: 5, name: 'लखनवी अंदाज़ (यशपाल) एवं एक कहानी यह भी (मन्नू भंडारी)', section: 'क्षितिज भाग-2', topics: ['सामंती दिखावे पर व्यंग्य', 'लेखिका का आत्मसंघर्ष'] },
      { number: 6, name: 'नौबतखाने में इबादत (यतींद्र मिश्र) एवं संस्कृति (भदंत आनंद कौसल्यायन)', section: 'क्षितिज भाग-2', topics: ['उस्ताद बिस्मिल्लाह खाँ की शहनाई साधना', 'सभ्यता व संस्कृति में अंतर'] },
      { number: 7, name: 'कृतिका भाग-2: माता का अँचल, साना-साना हाथ जोड़ि एवं मैं क्यों लिखता हूँ', section: 'कृतिका भाग-2', topics: ['शैशव स्मृतियाँ, सिक्किम यात्रा वृत्तांत व रचना प्रक्रिया'] },
      { number: 8, name: 'हिंदी व्याकरण एवं रचना (वाक्य भेद, वाच्य, पद-परिचय, अलंकार व लेखन)', section: 'व्याकरण', topics: ['सरल-संयुक्त-मिश्र वाक्य', 'कर्तृ-कर्म-भाव वाच्य', 'पद परिचय व अनुच्छेद/पत्र लेखन'] },
    ]),
  },
  {
    id: 'maths',
    name: 'MATHS',
    displayName: 'Mathematics',
    icon: 'calculator',
    accent: 'emerald',
    description: 'Official NCERT Class 10 Mathematics — All 14 Chapters',
    hasParts: false,
    chapters: makeChapters('c10_cbse_math', 'NCERT Mathematics Class X (Official Textbook)', [
      { number: 1, name: 'Real Numbers', topics: ['Fundamental Theorem of Arithmetic, HCF/LCM & irrationality proofs'] },
      { number: 2, name: 'Polynomials', topics: ['Geometrical meaning of zeroes & relationship between zeroes and coefficients'] },
      { number: 3, name: 'Pair of Linear Equations in Two Variables', topics: ['Graphical, substitution & elimination methods, consistency conditions'] },
      { number: 4, name: 'Quadratic Equations', topics: ['Factorisation, quadratic formula & nature of roots (discriminant)'] },
      { number: 5, name: 'Arithmetic Progressions', topics: ['nth term & sum of first n terms of an AP'] },
      { number: 6, name: 'Triangles', topics: ['Basic Proportionality Theorem (Thales) & similarity criteria (AAA, SSS, SAS)'] },
      { number: 7, name: 'Coordinate Geometry', topics: ['Distance formula, section formula & mid-point formula'] },
      { number: 8, name: 'Introduction to Trigonometry', topics: ['Trigonometric ratios, standard angles & identities'] },
      { number: 9, name: 'Some Applications of Trigonometry', topics: ['Angles of elevation & depression, heights and distances'] },
      { number: 10, name: 'Circles', topics: ['Tangent to a circle & theorems on tangent lengths'] },
      { number: 11, name: 'Areas Related to Circles', topics: ['Area of sector and segment of a circle'] },
      { number: 12, name: 'Surface Areas and Volumes', topics: ['Combinations of cubes, cuboids, spheres, hemispheres, cylinders & cones'] },
      { number: 13, name: 'Statistics', topics: ['Mean, median and mode of grouped data'] },
      { number: 14, name: 'Probability', topics: ['Classical definition of probability & complementary events'] },
    ]),
  },
  {
    id: 'sanskrit',
    name: 'SANSKRIT',
    displayName: 'Sanskrit (शेमुषी)',
    icon: 'scroll',
    accent: 'amber',
    description: 'शेमुषी द्वितीयो भागः एवं संस्कृत व्याकरण (NCERT Class 10)',
    hasParts: false,
    chapters: makeChapters('c10_cbse_san', 'NCERT शेमुषी द्वितीयो भागः (कक्षा 10)', [
      { number: 1, name: 'शुचिपर्यावरणम् (प्रथमः पाठः)', topics: ['पर्यावरण संरक्षण संदेश', 'श्लोक अन्वय एवं भावार्थ'] },
      { number: 2, name: 'बुद्धिर्बलवती सदा (द्वितीयः पाठः)', topics: ['शुकसप्तति कथा', 'बुद्धिचातुर्य का महत्व'] },
      { number: 3, name: 'शिशुलालनम् एवं जननी तुल्यवत्सला', topics: ['कुन्दमाला नाटक अंश', 'महाभारत वनपर्व प्रसंग'] },
      { number: 4, name: 'सुभाषितानि एवं सौहार्दं प्रकृतेः शोभा', topics: ['अन्वय व भावबोधन', 'प्रकृति व प्राणिमात्र का सौहार्द'] },
      { number: 5, name: 'विचित्रः साक्षी, सूक्तयः एवं अन्योक्तयः', topics: ['विवेकपूर्ण न्याय', 'नैतिक मूल्य व शब्दार्थ'] },
      { number: 6, name: 'संस्कृत व्याकरण: संधि, समास, प्रत्यय, वाच्य एवं समय लेखन', topics: ['व्यञ्जन व विसर्ग संधि', 'समास, प्रत्यय व वाच्य परिवर्तन'] },
    ]),
  },
  {
    id: 'english',
    name: 'ENGLISH',
    displayName: 'English',
    icon: 'book',
    accent: 'blue',
    description: 'First Flight (Prose & Poetry), Footprints Without Feet & Grammar',
    hasParts: false,
    chapters: makeChapters('c10_cbse_eng', 'NCERT First Flight & Footprints Without Feet (Class X)', [
      { number: 1, name: 'A Letter to God (with Dust of Snow & Fire and Ice)', section: 'First Flight', topics: ['Lencho’s faith and irony', 'Poetic devices in Robert Frost’s poems'] },
      { number: 2, name: 'Nelson Mandela: Long Walk to Freedom (with A Tiger in the Zoo)', section: 'First Flight', topics: ['Apartheid & twin obligations', 'Freedom vs captivity'] },
      { number: 3, name: 'Two Stories about Flying (with The Ball Poem)', section: 'First Flight', topics: ['His First Flight & The Black Aeroplane', 'Loss & resilience'] },
      { number: 4, name: 'From the Diary of Anne Frank (with Amanda!)', section: 'First Flight', topics: ['Anne Frank’s diary entries', 'Adolescent longing for freedom'] },
      { number: 5, name: 'Glimpses of India & Mijbil the Otter', section: 'First Flight', topics: ['Goa, Coorg, Assam', 'Gavin Maxwell & Mijbil'] },
      { number: 6, name: 'Madam Rides the Bus, The Sermon at Benares & The Proposal', section: 'First Flight', topics: ['Valli’s maturity', 'Buddha’s teaching', 'Chekhov’s farce'] },
      { number: 7, name: 'Footprints Without Feet: Key Stories', section: 'Supplementary Reader', topics: ['A Triumph of Surgery, The Thief’s Story, The Necklace, Bholi & others'] },
      { number: 8, name: 'English Grammar & Writing Skills', section: 'Grammar & Writing', topics: ['Tenses, modals, subject-verb concord, reported speech & formal letters'] },
    ]),
  },
];

// ============================================================================
// ICSE (CISCE) CLASS 10 VERIFIED SYLLABUS
// ============================================================================

const CLASS_10_ICSE_SUBJECTS: SubjectDefinition[] = [
  {
    id: 'science',
    name: 'SCIENCE',
    displayName: 'Science (ICSE)',
    icon: 'flask',
    accent: 'cyan',
    description: 'ICSE Physics, Chemistry & Biology — Official CISCE Class 10 Syllabus',
    hasParts: true,
    parts: [
      {
        id: 'physics',
        name: 'PHYSICS',
        displayName: 'Physics',
        icon: 'atom',
        accent: 'blue',
        description: 'Force, Work, Light, Sound, Electricity, Electromagnetism & Radioactivity',
        chapters: makeChapters('c10_icse_phy', 'CISCE ICSE Class X Physics Syllabus', [
          { number: 1, name: 'Force, Work, Power and Energy', topics: ['Torque, equilibrium, work-energy theorem & conservation of energy'] },
          { number: 2, name: 'Machines', topics: ['Mechanical advantage, velocity ratio, levers & pulleys'] },
          { number: 3, name: 'Refraction of Light & Lenses', topics: ['Snell’s law, total internal reflection & lens ray diagrams'] },
          { number: 4, name: 'Spectrum & Sound', topics: ['Electromagnetic spectrum, echoes, resonance & pitch'] },
          { number: 5, name: 'Current Electricity & Household Circuits', topics: ['Ohm’s law, EMF, internal resistance, fuse & earthing'] },
          { number: 6, name: 'Electromagnetism, Calorimetry & Radioactivity', topics: ['DC motor, AC generator, specific heat & nuclear decay'] },
        ]),
      },
      {
        id: 'chemistry',
        name: 'CHEMISTRY',
        displayName: 'Chemistry',
        icon: 'beaker',
        accent: 'purple',
        description: 'Periodic Properties, Bonding, Mole Concept, Electrolysis & Organic',
        chapters: makeChapters('c10_icse_chem', 'CISCE ICSE Class X Chemistry Syllabus', [
          { number: 1, name: 'Periodic Properties & Chemical Bonding', topics: ['Periodic trends, electrovalent, covalent & coordinate bonds'] },
          { number: 2, name: 'Acids, Bases, Salts & Analytical Chemistry', topics: ['pH scale, salt preparation & cation identification'] },
          { number: 3, name: 'Mole Concept and Stoichiometry', topics: ['Gay-Lussac’s law, Avogadro’s law & empirical formula'] },
          { number: 4, name: 'Electrolysis & Metallurgy', topics: ['Selective discharge, electroplating & Hall-Héroult process'] },
          { number: 5, name: 'Study of Compounds & Organic Chemistry', topics: ['HCl, NH3, HNO3, H2SO4 & hydrocarbons, alcohols, acids'] },
        ]),
      },
      {
        id: 'biology',
        name: 'BIOLOGY',
        displayName: 'Biology',
        icon: 'leaf',
        accent: 'emerald',
        description: 'Cell Cycle, Genetics, Plant & Human Physiology',
        chapters: makeChapters('c10_icse_bio', 'CISCE ICSE Class X Biology Syllabus', [
          { number: 1, name: 'Cell Cycle, Cell Division & Genetics', topics: ['Mitosis, meiosis, DNA & Mendel’s laws'] },
          { number: 2, name: 'Plant Physiology', topics: ['Absorption by roots, transpiration & photosynthesis'] },
          { number: 3, name: 'Human Circulatory, Excretory & Nervous Systems', topics: ['Double circulation, nephron, brain & sense organs'] },
          { number: 4, name: 'Endocrine System, Reproduction & Population', topics: ['Hormones, human reproduction & pollution control'] },
        ]),
      },
    ],
  },
  CLASS_10_CBSE_SUBJECTS[1],
  CLASS_10_CBSE_SUBJECTS[2],
  {
    id: 'maths',
    name: 'MATHS',
    displayName: 'Mathematics (ICSE)',
    icon: 'calculator',
    accent: 'emerald',
    description: 'Commercial Maths, Algebra, Geometry, Mensuration, Trigonometry & Statistics',
    hasParts: false,
    chapters: makeChapters('c10_icse_math', 'CISCE ICSE Class X Mathematics Syllabus', [
      { number: 1, name: 'Goods and Services Tax (GST) & Banking', topics: ['Intra/inter-state GST & Recurring Deposit maturity value'] },
      { number: 2, name: 'Linear Inequations, Quadratic Equations & Factorisation', topics: ['Number line solutions, Remainder & Factor theorem'] },
      { number: 3, name: 'Matrices, Ratio-Proportion & AP/GP', topics: ['Matrix multiplication, AP & GP sums'] },
      { number: 4, name: 'Coordinate Geometry, Similarity & Circles', topics: ['Section formula, line equation & circle theorems'] },
      { number: 5, name: 'Mensuration, Trigonometry, Statistics & Probability', topics: ['Cylinders, cones, spheres, identities, ogive & probability'] },
    ]),
  },
  CLASS_10_CBSE_SUBJECTS[4],
  {
    id: 'english',
    name: 'ENGLISH',
    displayName: 'English (ICSE)',
    icon: 'book',
    accent: 'blue',
    description: 'English Language & Literature (Julius Caesar & Treasure Chest)',
    hasParts: false,
    chapters: makeChapters('c10_icse_eng', 'CISCE ICSE Class X English Syllabus', [
      { number: 1, name: 'Julius Caesar (Acts III, IV & V — William Shakespeare)', section: 'Drama', topics: ['Funeral speeches & Battle of Philippi'] },
      { number: 2, name: 'Treasure Chest – Prose & Poetry', section: 'Literature', topics: ['Themes, character sketches & poetic devices'] },
      { number: 3, name: 'ICSE English Language: Composition & Grammar', section: 'Language', topics: ['Letters, notice, email & functional grammar'] },
    ]),
  },
];

// ============================================================================
// EXTENSIBLE SYLLABUS FOR OTHER CLASSES (Classes 6–9, 11–12 & Custom)
// ============================================================================

function buildSecondarySubjectsForClass(
  classId: string,
  classLabel: string,
  boardId: BoardId
): SubjectDefinition[] {
  const prefix = `${classId.replace(/[^a-z0-9]/g, '')}_${boardId}`;
  const boardTag = boardId === 'bseb' ? 'BSEB / SCERT' : boardId === 'icse' ? 'CISCE' : 'NCERT';

  if (classId === 'class-9') {
    return [
      {
        id: 'science',
        name: 'SCIENCE',
        displayName: 'Science',
        icon: 'flask',
        accent: 'cyan',
        description: `${boardTag} ${classLabel} Science — Physics, Chemistry & Biology`,
        hasParts: true,
        parts: [
          {
            id: 'physics',
            name: 'PHYSICS',
            displayName: 'Physics',
            icon: 'atom',
            accent: 'blue',
            description: 'Motion, Force, Gravitation, Work & Sound',
            chapters: makeChapters(`${prefix}_phy`, `${boardTag} Science ${classLabel}`, [
              { number: 1, name: 'Motion (गति)', topics: ['Distance, displacement, velocity, acceleration & equations of motion'] },
              { number: 2, name: 'Force and Laws of Motion (बल तथा गति के नियम)', topics: ['Newton’s three laws, inertia & conservation of momentum'] },
              { number: 3, name: 'Gravitation (गुरुत्वाकर्षण)', topics: ['Universal law of gravitation, free fall & Archimedes’ principle'] },
              { number: 4, name: 'Work and Energy (कार्य तथा ऊर्जा)', topics: ['Work, kinetic/potential energy, conservation of energy & power'] },
              { number: 5, name: 'Sound (ध्वनि)', topics: ['Wave characteristics, reflection, echo & ultrasound'] },
            ]),
          },
          {
            id: 'chemistry',
            name: 'CHEMISTRY',
            displayName: 'Chemistry',
            icon: 'beaker',
            accent: 'purple',
            description: 'Matter, Mixtures, Atoms & Atomic Structure',
            chapters: makeChapters(`${prefix}_chem`, `${boardTag} Science ${classLabel}`, [
              { number: 1, name: 'Matter in Our Surroundings (हमारे आस-पास के पदार्थ)', topics: ['States of matter, latent heat & evaporation'] },
              { number: 2, name: 'Is Matter Around Us Pure? (क्या हमारे आस-पास के पदार्थ शुद्ध हैं)', topics: ['Elements, compounds, mixtures & solutions'] },
              { number: 3, name: 'Atoms and Molecules (परमाणु एवं अणु)', topics: ['Laws of chemical combination, Dalton’s theory & mole concept'] },
              { number: 4, name: 'Structure of the Atom (परमाणु की संरचना)', topics: ['Thomson, Rutherford & Bohr models, valency & isotopes'] },
            ]),
          },
          {
            id: 'biology',
            name: 'BIOLOGY',
            displayName: 'Biology',
            icon: 'leaf',
            accent: 'emerald',
            description: 'Cell, Tissues & Food Resources',
            chapters: makeChapters(`${prefix}_bio`, `${boardTag} Science ${classLabel}`, [
              { number: 1, name: 'The Fundamental Unit of Life (जीवन की मौलिक इकाई)', topics: ['Prokaryotic vs eukaryotic cells & cell organelles'] },
              { number: 2, name: 'Tissues (ऊतक)', topics: ['Plant tissues & animal tissues'] },
              { number: 3, name: 'Improvement in Food Resources (खाद्य संसाधनों में सुधार)', topics: ['Crop variety improvement & animal husbandry'] },
            ]),
          },
        ],
      },
      {
        id: 'maths',
        name: 'MATHS',
        displayName: 'Mathematics',
        icon: 'calculator',
        accent: 'emerald',
        description: `${boardTag} ${classLabel} Mathematics`,
        hasParts: false,
        chapters: makeChapters(`${prefix}_math`, `${boardTag} Mathematics ${classLabel}`, [
          { number: 1, name: 'Number Systems (संख्या पद्धति)', topics: ['Irrational numbers & laws of exponents'] },
          { number: 2, name: 'Polynomials (बहुपद)', topics: ['Zeroes, factorisation & algebraic identities'] },
          { number: 3, name: 'Coordinate Geometry & Linear Equations', topics: ['Cartesian plane & linear equations in two variables'] },
          { number: 4, name: 'Lines, Angles, Triangles & Quadrilaterals', topics: ['Parallel lines, congruence & parallelogram properties'] },
          { number: 5, name: 'Circles, Heron’s Formula, Surface Areas & Statistics', topics: ['Chords, area formulas, cones, spheres & histograms'] },
        ]),
      },
      {
        id: 'social-science',
        name: 'SOCIAL SCIENCE',
        displayName: 'Social Science',
        icon: 'globe',
        accent: 'blue',
        description: `${boardTag} ${classLabel} History, Geography & Civics`,
        hasParts: true,
        parts: [
          {
            id: 'history',
            name: 'HISTORY',
            displayName: 'History',
            icon: 'landmark',
            accent: 'amber',
            description: 'Modern World & Indian History',
            chapters: makeChapters(`${prefix}_hist`, `${boardTag} History ${classLabel}`, [
              { number: 1, name: 'The French Revolution (फ्रांसीसी क्रांति)', topics: ['Estates system, Bastille & abolition of monarchy'] },
              { number: 2, name: 'Socialism & Russian Revolution', topics: ['1917 Revolution & Bolsheviks'] },
              { number: 3, name: 'Nazism and the Rise of Hitler', topics: ['Weimar Republic & Nazi ideology'] },
            ]),
          },
          {
            id: 'geography',
            name: 'GEOGRAPHY',
            displayName: 'Geography',
            icon: 'globe',
            accent: 'emerald',
            description: 'India — Location, Physical Features, Drainage & Climate',
            chapters: makeChapters(`${prefix}_geo`, `${boardTag} Geography ${classLabel}`, [
              { number: 1, name: 'India – Size and Location', topics: ['Latitudes, longitudes, neighbours & IST'] },
              { number: 2, name: 'Physical Features & Drainage of India', topics: ['Himalayas, Plains, Plateau & major rivers'] },
              { number: 3, name: 'Climate & Natural Vegetation', topics: ['Monsoon mechanism & wildlife'] },
            ]),
          },
        ],
      },
      {
        id: 'english',
        name: 'ENGLISH',
        displayName: 'English',
        icon: 'book',
        accent: 'blue',
        description: `${boardTag} ${classLabel} English Reader & Grammar`,
        hasParts: false,
        chapters: makeChapters(`${prefix}_eng`, `${boardTag} English ${classLabel}`, [
          { number: 1, name: 'Prose & Comprehension', topics: ['Key textbook stories & unseen passages'] },
          { number: 2, name: 'Poetry & Literary Devices', topics: ['Central themes, imagery & figures of speech'] },
          { number: 3, name: 'English Grammar & Composition', topics: ['Tenses, voice, narration & letter writing'] },
        ]),
      },
    ];
  }

  if (classId === 'class-11' || classId === 'class-12') {
    const is12 = classId === 'class-12';
    return [
      {
        id: 'science',
        name: 'SCIENCE',
        displayName: 'Science (PCM / PCB)',
        icon: 'flask',
        accent: 'cyan',
        description: `${boardTag} ${classLabel} Physics, Chemistry & Biology`,
        hasParts: true,
        parts: [
          {
            id: 'physics',
            name: 'PHYSICS',
            displayName: 'Physics',
            icon: 'atom',
            accent: 'blue',
            description: `${boardTag} ${classLabel} Physics`,
            chapters: makeChapters(
              `${prefix}_phy`,
              `${boardTag} Physics ${classLabel}`,
              is12
                ? [
                    { number: 1, name: 'Electric Charges and Fields', topics: ['Coulomb’s law, electric field & Gauss’s law'] },
                    { number: 2, name: 'Electrostatic Potential and Capacitance', topics: ['Potential & parallel plate capacitor'] },
                    { number: 3, name: 'Current Electricity', topics: ['Drift velocity, Ohm’s law, Kirchhoff’s rules & Wheatstone bridge'] },
                    { number: 4, name: 'Moving Charges and Magnetism', topics: ['Biot-Savart law, Ampere’s law & galvanometer'] },
                    { number: 5, name: 'Ray Optics and Optical Instruments', topics: ['TIR, lens maker’s formula & optical instruments'] },
                  ]
                : [
                    { number: 1, name: 'Units and Measurements', topics: ['SI units, significant figures & dimensional analysis'] },
                    { number: 2, name: 'Motion in a Straight Line & Plane', topics: ['Kinematics, vectors & projectile motion'] },
                    { number: 3, name: 'Laws of Motion & Work, Energy, Power', topics: ['Newton’s laws, friction & work-energy theorem'] },
                    { number: 4, name: 'Thermodynamics', topics: ['Laws of thermodynamics & Carnot engine'] },
                  ]
            ),
          },
          {
            id: 'chemistry',
            name: 'CHEMISTRY',
            displayName: 'Chemistry',
            icon: 'beaker',
            accent: 'purple',
            description: `${boardTag} ${classLabel} Chemistry`,
            chapters: makeChapters(
              `${prefix}_chem`,
              `${boardTag} Chemistry ${classLabel}`,
              is12
                ? [
                    { number: 1, name: 'Solutions', topics: ['Raoult’s law, colligative properties & van’t Hoff factor'] },
                    { number: 2, name: 'Electrochemistry', topics: ['Nernst equation, conductance & Kohlrausch’s law'] },
                    { number: 3, name: 'Chemical Kinetics', topics: ['Rate law, order of reaction & Arrhenius equation'] },
                    { number: 4, name: 'Coordination Compounds', topics: ['Werner’s theory, IUPAC naming, VBT & CFT'] },
                  ]
                : [
                    { number: 1, name: 'Some Basic Concepts of Chemistry', topics: ['Mole concept, stoichiometry & limiting reagent'] },
                    { number: 2, name: 'Structure of Atom', topics: ['Quantum numbers & electronic configuration'] },
                    { number: 3, name: 'Chemical Bonding & Equilibrium', topics: ['VSEPR, hybridisation, Le Chatelier & pH'] },
                  ]
            ),
          },
          {
            id: 'biology',
            name: 'BIOLOGY',
            displayName: 'Biology',
            icon: 'leaf',
            accent: 'emerald',
            description: `${boardTag} ${classLabel} Biology`,
            chapters: makeChapters(
              `${prefix}_bio`,
              `${boardTag} Biology ${classLabel}`,
              is12
                ? [
                    { number: 1, name: 'Sexual Reproduction in Flowering Plants', topics: ['Microsporogenesis & double fertilisation'] },
                    { number: 2, name: 'Human Reproduction', topics: ['Gametogenesis, menstrual cycle & fertilisation'] },
                    { number: 3, name: 'Principles & Molecular Basis of Inheritance', topics: ['Mendelian genetics, DNA replication & transcription'] },
                  ]
                : [
                    { number: 1, name: 'Cell: The Unit of Life', topics: ['Cell theory & organelles'] },
                    { number: 2, name: 'Biomolecules & Photosynthesis', topics: ['Enzymes, light reaction & Calvin cycle'] },
                  ]
            ),
          },
        ],
      },
      {
        id: 'maths',
        name: 'MATHS',
        displayName: 'Mathematics',
        icon: 'calculator',
        accent: 'emerald',
        description: `${boardTag} ${classLabel} Mathematics`,
        hasParts: false,
        chapters: makeChapters(
          `${prefix}_math`,
          `${boardTag} Mathematics ${classLabel}`,
          is12
            ? [
                { number: 1, name: 'Relations, Functions & Inverse Trigonometry', topics: ['Equivalence relations & principal values'] },
                { number: 2, name: 'Matrices and Determinants', topics: ['Matrix algebra, inverse & linear systems'] },
                { number: 3, name: 'Continuity, Differentiability & Integrals', topics: ['Chain rule, derivatives & definite integrals'] },
                { number: 4, name: 'Probability', topics: ['Conditional probability & Bayes’ theorem'] },
              ]
            : [
                { number: 1, name: 'Sets & Trigonometric Functions', topics: ['Venn diagrams & compound angles'] },
                { number: 2, name: 'Permutations, Combinations & Limits', topics: ['nPr, nCr & first-principle derivatives'] },
              ]
        ),
      },
      {
        id: 'english',
        name: 'ENGLISH',
        displayName: 'English Core',
        icon: 'book',
        accent: 'blue',
        description: `${boardTag} ${classLabel} English`,
        hasParts: false,
        chapters: makeChapters(`${prefix}_eng`, `${boardTag} English ${classLabel}`, [
          { number: 1, name: is12 ? 'Prose Highlights (Indian Civilization & Culture / The Last Lesson)' : 'Prose & Essays', topics: ['Textual themes & critical questions'] },
          { number: 2, name: 'Poetry & Grammar Mastery', topics: ['Poetic devices, unseen passages & essay writing'] },
        ]),
      },
    ];
  }

  // Classes 6, 7, 8 & Custom classes
  const classNum = classId.replace('class-', '');
  return [
    {
      id: 'science',
      name: 'SCIENCE',
      displayName: 'Science',
      icon: 'flask',
      accent: 'cyan',
      description: `${boardTag} ${classLabel} Science`,
      hasParts: false,
      chapters: makeChapters(
        `${prefix}_sci`,
        `${boardTag} Science ${classLabel}`,
        classNum === '8'
          ? [
              { number: 1, name: 'Crop Production and Management', topics: ['Agricultural practices, irrigation & harvesting'] },
              { number: 2, name: 'Microorganisms: Friend and Foe', topics: ['Bacteria, fungi & food preservation'] },
              { number: 3, name: 'Force, Pressure & Light', topics: ['Forces, pressure, reflection & human eye'] },
              { number: 4, name: 'Chemical Effects of Electric Current', topics: ['Conductivity of liquids & electroplating'] },
            ]
          : classNum === '7'
            ? [
                { number: 1, name: 'Nutrition in Plants & Animals', topics: ['Photosynthesis & digestion'] },
                { number: 2, name: 'Heat & Acids, Bases and Salts', topics: ['Conduction, convection, radiation & indicators'] },
                { number: 3, name: 'Electric Current and its Effects', topics: ['Circuit symbols, heating & magnetic effect'] },
              ]
            : [
                { number: 1, name: 'Components of Food', topics: ['Nutrients, balanced diet & deficiency diseases'] },
                { number: 2, name: 'Motion, Light & Electricity', topics: ['SI units, shadows, mirrors & simple electric circuits'] },
              ]
      ),
    },
    {
      id: 'maths',
      name: 'MATHS',
      displayName: 'Mathematics',
      icon: 'calculator',
      accent: 'emerald',
      description: `${boardTag} ${classLabel} Mathematics`,
      hasParts: false,
      chapters: makeChapters(`${prefix}_math`, `${boardTag} Mathematics ${classLabel}`, [
        { number: 1, name: 'Number Systems & Fractions', topics: ['Properties of numbers & operations'] },
        { number: 2, name: 'Algebraic Expressions & Linear Equations', topics: ['Variables, identities & equations'] },
        { number: 3, name: 'Geometry & Mensuration', topics: ['Lines, triangles, perimeter, area & volume'] },
      ]),
    },
    {
      id: 'social-science',
      name: 'SOCIAL SCIENCE',
      displayName: 'Social Science',
      icon: 'globe',
      accent: 'blue',
      description: `${boardTag} ${classLabel} History, Geography & Civics`,
      hasParts: false,
      chapters: makeChapters(`${prefix}_sst`, `${boardTag} Social Science ${classLabel}`, [
        { number: 1, name: 'Our Past & Historical Milestones', topics: ['Civilisations, society & cultural heritage'] },
        { number: 2, name: 'Our Environment & Resources', topics: ['Landforms, natural resources & conservation'] },
        { number: 3, name: 'Social & Political Life', topics: ['Constitution, equality & democratic institutions'] },
      ]),
    },
    {
      id: 'english',
      name: 'ENGLISH',
      displayName: 'English',
      icon: 'book',
      accent: 'blue',
      description: `${boardTag} ${classLabel} English Reader & Grammar`,
      hasParts: false,
      chapters: makeChapters(`${prefix}_eng`, `${boardTag} English ${classLabel}`, [
        { number: 1, name: 'Prose & Comprehension', topics: ['Reading passages, vocabulary & inference'] },
        { number: 2, name: 'Grammar Foundations', topics: ['Parts of speech, tenses & sentence structure'] },
      ]),
    },
  ];
}

// ============================================================================
// PUBLIC CONFIGURABLE SYLLABUS QUERY HELPERS
// ============================================================================

export function normalizeClassId(rawClass: string | null | undefined): {
  classId: string;
  classLabel: string;
  extractedBoardId: BoardId | null;
} {
  const cleaned = (rawClass || '').trim();
  if (!cleaned || /^all\s+classes$/i.test(cleaned)) {
    return { classId: '', classLabel: '', extractedBoardId: null };
  }

  let extractedBoardId: BoardId | null = null;
  if (/\b(bseb|bihar\s*board)\b/i.test(cleaned)) extractedBoardId = 'bseb';
  else if (/\b(icse|cisce)\b/i.test(cleaned)) extractedBoardId = 'icse';
  else if (/\b(cbse|ncert)\b/i.test(cleaned)) extractedBoardId = 'cbse';
  else if (/\b(up\s*board|mp\s*board|rbse|jac|state\s*board)\b/i.test(cleaned)) {
    extractedBoardId = 'other';
  }

  // Check for JEE Main / JEE Advance tracks first (Class 11 JEE, Class 11 JEE Advance, Class 12th JEE, Class 12th JEE Advance)
  const isJee = /\b(jee|iit)\b/i.test(cleaned);
  const isAdv = /\b(adv|advance|advanced|iit)\b/i.test(cleaned);
  if (isJee && /\b11(?:th)?\b/i.test(cleaned)) {
    return {
      classId: isAdv ? 'class-11-jee-adv' : 'class-11-jee',
      classLabel: isAdv ? 'CLASS 11 JEE ADVANCE' : 'CLASS 11 JEE',
      extractedBoardId: extractedBoardId ?? 'bseb',
    };
  }
  if (isJee && /\b12(?:th)?\b/i.test(cleaned)) {
    return {
      classId: isAdv ? 'class-12-jee-adv' : 'class-12-jee',
      classLabel: isAdv ? 'CLASS 12TH JEE ADVANCE' : 'CLASS 12TH JEE',
      extractedBoardId: extractedBoardId ?? 'bseb',
    };
  }

  const numMatch = cleaned.match(/\b(6|7|8|9|10|11|12)(?:th)?\b/i);
  if (numMatch && !/6\s*[–-]\s*8/.test(cleaned)) {
    const n = numMatch[1];
    return {
      classId: `class-${n}`,
      classLabel: `Class ${n}`,
      extractedBoardId,
    };
  }

  const baseLabel = cleaned.replace(/\s*\([^)]*\)\s*$/, '').trim() || cleaned;
  const customSlug = slugifyId(baseLabel) || 'custom';
  return {
    classId: `custom-${customSlug}`,
    classLabel: baseLabel.slice(0, 48),
    extractedBoardId,
  };
}

export function normalizeBoardId(rawBoard: string | null | undefined): BoardId {
  const cleaned = (rawBoard || '').trim().toLowerCase();
  if (cleaned === 'cbse' || cleaned.includes('ncert')) return 'cbse';
  if (cleaned === 'icse' || cleaned.includes('cisce')) return 'icse';
  if (cleaned === 'other' || cleaned.includes('state') || cleaned.includes('up board')) return 'other';
  if (cleaned === 'bseb' || cleaned.includes('bihar')) return 'bseb';
  return 'bseb';
}

export function getBoardDefinition(boardId: BoardId): BoardDefinition {
  return EDUCATION_BOARDS.find((b) => b.id === boardId) ?? EDUCATION_BOARDS[0];
}

function buildJeeSubjectsForClass(classId: string, classLabel: string): SubjectDefinition[] {
  const is12 = classId.includes('12') || /\b12/i.test(classLabel);
  const isAdv = isJeeAdvancedTrack(classId, classLabel);
  const trackTag = isAdv ? 'JEE Advanced (IIT-JEE)' : 'JEE Main + Foundation';
  const prefix = `${classId.replace(/[^a-z0-9]/gi, '_')}`;
  const langTag = 'Hindi + English Bilingual Bridge (हिन्दी से अंग्रेजी IIT-JEE)';

  return [
    {
      id: 'physics',
      name: 'PHYSICS (भौतिकी — JEE)',
      displayName: `Physics (${isAdv ? 'JEE Advance' : 'JEE Main'})`,
      icon: 'atom',
      accent: 'amber',
      description: `${classLabel} · ${trackTag} · ${langTag}`,
      hasParts: false,
      chapters: makeChapters(
        `${prefix}_phy`,
        `NCERT + H.C. Verma + ${trackTag} Physics (${classLabel})`,
        is12
          ? [
              {
                number: 1,
                name: 'Electrostatics, Gauss Law & Electric Potential (स्थिरवैद्युतिकी एवं विद्युत विभव)',
                hindiName: 'स्थिरवैद्युतिकी, गाउस का नियम एवं विद्युत विभव',
                topics: [
                  'Coulomb Law in vector form, electric field intensity & superposition principle',
                  'Electric dipole in uniform & non-uniform fields, torque and potential energy',
                  'Gauss Law applications: conducting/non-conducting spheres, infinite sheet & cylinder',
                  'Electric potential, equipotential surfaces, self-energy & conducting shell problems (JEE Adv)',
                ],
              },
              {
                number: 2,
                name: 'Capacitors & Dielectrics (संधारित्र एवं परावैद्युत)',
                hindiName: 'संधारित्र एवं परावैद्युत',
                topics: [
                  'Parallel plate, spherical & cylindrical capacitors, energy density',
                  'Series/parallel networks, nodal analysis, charge redistribution & heat loss on switching',
                  'Dielectric insertion with battery connected vs disconnected, force on dielectric slab',
                ],
              },
              {
                number: 3,
                name: 'Current Electricity & RC Circuits (विद्युत धारा एवं RC परिपथ)',
                hindiName: 'विद्युत धारा एवं RC परिपथ',
                topics: [
                  'Drift velocity, Ohm law in microscopic form, temperature dependence of resistivity',
                  'Kirchhoff laws (KCL/KVL), symmetry circuits, Wheatstone bridge, meter bridge & potentiometer',
                  'Transient charging and discharging of RC circuits with multi-switch JEE Advanced cases',
                ],
              },
              {
                number: 4,
                name: 'Moving Charges & Magnetism (गतिमान आवेश एवं चुंबकत्व)',
                hindiName: 'गतिमान आवेश एवं चुंबकत्व',
                topics: [
                  'Biot-Savart Law & Ampere Circuital Law for straight wire, circular loop, solenoid & toroid',
                  'Lorentz force, helical path of charged particle in crossed E and B fields, cyclotron',
                  'Magnetic dipole moment, torque on current loop & moving coil galvanometer',
                ],
              },
              {
                number: 5,
                name: 'Electromagnetic Induction & Alternating Current (EMI एवं AC)',
                hindiName: 'विद्युत चुंबकीय प्रेरण एवं प्रत्यावर्ती धारा',
                topics: [
                  'Faraday & Lenz law, motional EMF in translating and rotating rods in magnetic field',
                  'Induced electric field (non-conservative), self & mutual inductance, LR circuit growth/decay',
                  'Series LCR phasor diagram, resonance, quality factor, average/RMS power & LC oscillations',
                ],
              },
              {
                number: 6,
                name: 'Ray Optics & Optical Instruments (किरण प्रकाशिकी)',
                hindiName: 'किरण प्रकाशिकी एवं प्रकाशिक यंत्र',
                topics: [
                  'Reflection by plane & spherical mirrors, velocity of image in moving mirrors',
                  'Refraction, Snell law, total internal reflection (TIR), prism dispersion & minimum deviation',
                  'Refraction at spherical surfaces, Lens Maker formula, silvered lenses & cutting of lenses',
                ],
              },
              {
                number: 7,
                name: 'Wave Optics (तरंग प्रकाशिकी — YDSE & Diffraction)',
                hindiName: 'तरंग प्रकाशिकी — व्यतिकरण एवं विवर्तन',
                topics: [
                  'Huygens principle, coherent sources, interference & path difference',
                  'Young Double Slit Experiment (YDSE), thin glass slab insertion, bichromatic light & oblique incidence',
                  'Single-slit diffraction, resolving power & Malus law of polarisation',
                ],
              },
              {
                number: 8,
                name: 'Modern Physics & Semiconductors (आधुनिक भौतिकी)',
                hindiName: 'आधुनिक भौतिकी — फोटोन, परमाणु एवं नाभिक',
                topics: [
                  'Photoelectric effect, Einstein equation, stopping potential, de Broglie matter waves & radiation pressure',
                  'Bohr atomic model, hydrogen spectrum, X-rays (Moseley law)',
                  'Nuclear binding energy, Q-value of nuclear reactions, radioactive decay kinetics & logic gates',
                ],
              },
            ]
          : [
              {
                number: 1,
                name: 'Units, Dimensions & Error Analysis (मात्रक, विमाएँ एवं त्रुटि विश्लेषण)',
                hindiName: 'मात्रक, विमाएँ एवं त्रुटि विश्लेषण',
                topics: [
                  'Fundamental & derived dimensions, principle of homogeneity & dimensional formula derivations',
                  'Significant figures, propagation of errors in products/powers',
                  'Vernier Callipers & Screw Gauge zero error and least count numericals',
                ],
              },
              {
                number: 2,
                name: 'Kinematics — 1D, Projectile & Relative Motion (शुद्धगतिकी एवं प्रक्षेप्य गति)',
                hindiName: 'शुद्धगतिकी — एकविमीय, प्रक्षेप्य एवं सापेक्ष गति',
                topics: [
                  'Calculus-based motion (v = dx/dt, a = v dv/dx), motion graphs (x-t, v-t, a-t)',
                  'Ground-to-ground & inclined-plane projectile motion, equation of trajectory',
                  'Relative velocity in 2D: river-swimmer, rain-man & closest approach problems',
                ],
              },
              {
                number: 3,
                name: 'Laws of Motion & Friction (गति के नियम एवं घर्षण)',
                hindiName: 'गति के नियम एवं घर्षण',
                topics: [
                  'Free Body Diagrams (FBD), pulley-wedge constraint relations, pseudo force in non-inertial frames',
                  'Static and kinetic friction, angle of repose, two-block friction problems',
                  'Dynamics of circular motion, banking of roads & conical pendulum',
                ],
              },
              {
                number: 4,
                name: 'Work, Energy, Power & Vertical Circular Motion (कार्य, ऊर्जा एवं शक्ति)',
                hindiName: 'कार्य, ऊर्जा, शक्ति एवं ऊर्ध्वाधर वृत्तीय गति',
                topics: [
                  'Work done by variable force, Work-Energy Theorem & spring potential energy',
                  'Conservative vs non-conservative forces (F = -dU/dx), stable/unstable equilibrium',
                  'Vertical circular motion critical velocities & instantaneous power (P = F·v)',
                ],
              },
              {
                number: 5,
                name: 'Centre of Mass, Impulse & Collisions (द्रव्यमान केंद्र एवं संघट्ट)',
                hindiName: 'द्रव्यमान केंद्र, आवेग एवं संघट्ट',
                topics: [
                  'COM of continuous bodies (rod, disc, cone, hemisphere) & cavity problems',
                  'Conservation of linear momentum, C-frame (centre of mass frame) analysis',
                  'Coefficient of restitution (e), head-on & oblique 2D collisions, variable mass (rocket propulsion)',
                ],
              },
              {
                number: 6,
                name: 'Rotational Mechanics (घूर्णन यांत्रिकी एवं लोटनिक गति)',
                hindiName: 'घूर्णन यांत्रिकी एवं जड़त्व आघूर्ण',
                topics: [
                  'Moment of inertia, Parallel & Perpendicular Axis Theorems',
                  'Torque (τ = Iα), angular momentum conservation (L = Iω + r × mv), toppling vs slipping',
                  'Pure rolling on horizontal and inclined planes, instantaneous axis of rotation (IAOR)',
                ],
              },
              {
                number: 7,
                name: 'Gravitation & Mechanical Properties of Matter (गुरुत्वाकर्षण एवं तरल यांत्रिकी)',
                hindiName: 'गुरुत्वाकर्षण, प्रत्यास्थता एवं तरल यांत्रिकी',
                topics: [
                  'Gravitational field & potential of shells/spheres, escape velocity, Kepler laws & satellite energy',
                  'Hydrostatics, Archimedes principle, Pascal law, continuity equation & Bernoulli theorem',
                  'Surface tension, excess pressure in drops/bubbles, capillarity, Stokes law & terminal velocity',
                ],
              },
              {
                number: 8,
                name: 'Thermodynamics, KTG, SHM & Waves (ऊष्मागतिकी, सरल आवर्त गति एवं तरंगें)',
                hindiName: 'ऊष्मागतिकी, अणुगति सिद्धांत, SHM एवं तरंगें',
                topics: [
                  'Kinetic Theory of Gases (RMS/average/most probable speeds), degrees of freedom & equipartition of energy',
                  'First Law of Thermodynamics, isothermal, adiabatic, polytropic processes & Carnot cycle efficiency',
                  'SHM phasor diagram, spring-block systems, superposition of waves, standing waves in strings/organ pipes & Doppler effect',
                ],
              },
            ]
      ),
    },
    {
      id: 'chemistry',
      name: 'CHEMISTRY (रसायन विज्ञान — JEE)',
      displayName: `Chemistry (${isAdv ? 'JEE Advance' : 'JEE Main'})`,
      icon: 'flask',
      accent: 'cyan',
      description: `${classLabel} · Physical, Organic & Inorganic Chemistry · ${langTag}`,
      hasParts: true,
      parts: [
        {
          id: 'physical-chemistry',
          name: 'PHYSICAL CHEMISTRY',
          displayName: 'Physical Chemistry (भौतिक रसायन)',
          icon: 'atom',
          accent: 'amber',
          description: `${classLabel} Physical Chemistry (${trackTag})`,
          chapters: makeChapters(
            `${prefix}_pchem`,
            `NCERT + JEE Physical Chemistry (${classLabel})`,
            is12
              ? [
                  {
                    number: 1,
                    name: 'Solutions & Colligative Properties (विलयन एवं अणुसंख्य गुणधर्म)',
                    hindiName: 'विलयन एवं अणुसंख्य गुणधर्म',
                    topics: [
                      'Raoult law, ideal & non-ideal solutions, azeotropes & Henry law',
                      'Relative lowering of vapour pressure, elevation in boiling point, depression in freezing point & osmotic pressure',
                      'Van’t Hoff factor (i) for association and dissociation of electrolytes',
                    ],
                  },
                  {
                    number: 2,
                    name: 'Electrochemistry (वैद्युत रसायन एवं नर्नस्ट समीकरण)',
                    hindiName: 'वैद्युत रसायन एवं नर्नस्ट समीकरण',
                    topics: [
                      'Galvanic cell, standard electrode potential, Nernst equation & Gibbs free energy',
                      'Molar conductivity, Kohlrausch law & conductometric titrations',
                      'Faraday laws of electrolysis, product of electrolysis & batteries',
                    ],
                  },
                  {
                    number: 3,
                    name: 'Chemical Kinetics (रासायनिक बलगतिकी)',
                    hindiName: 'रासायनिक बलगतिकी',
                    topics: [
                      'Order & molecularity, integrated rate laws for zero and first order reactions, half-life',
                      'Parallel, sequential & reversible first-order kinetics (JEE Advanced)',
                      'Arrhenius equation, activation energy & collision theory',
                    ],
                  },
                ]
              : [
                  {
                    number: 1,
                    name: 'Mole Concept, Stoichiometry & Redox (मोल अवधारणा एवं रेडॉक्स)',
                    hindiName: 'मोल अवधारणा, रससमीकरणमिति एवं रेडॉक्स',
                    topics: [
                      'Molarity, molality, mole fraction, limiting reagent & percentage yield',
                      'Equivalent concept, n-factor calculation in redox/disproportionation & back titration',
                    ],
                  },
                  {
                    number: 2,
                    name: 'Atomic Structure & Chemical Bonding (परमाणु संरचना एवं रासायनिक आबंधन)',
                    hindiName: 'परमाणु संरचना एवं रासायनिक आबंधन',
                    topics: [
                      'Bohr model, photoelectric effect, de Broglie wavelength, Heisenberg uncertainty & quantum numbers',
                      'VSEPR theory, hybridization, dipole moment, Fajan rules & Molecular Orbital Theory (MOT)',
                    ],
                  },
                  {
                    number: 3,
                    name: 'Chemical Thermodynamics & Equilibrium (ऊष्मागतिकी एवं साम्यावस्था)',
                    hindiName: 'रासायनिक ऊष्मागतिकी, रासायनिक एवं आयनिक साम्य',
                    topics: [
                      'Enthalpy, Hess law, entropy (ΔS), Gibbs free energy (ΔG = ΔH - TΔS) & spontaneity',
                      'Kp, Kc, Le Chatelier principle, degree of dissociation',
                      'Ostwald dilution law, pH of buffers, salt hydrolysis & solubility product (Ksp)',
                    ],
                  },
                ]
          ),
        },
        {
          id: 'organic-chemistry',
          name: 'ORGANIC CHEMISTRY',
          displayName: 'Organic Chemistry (कार्बनिक रसायन)',
          icon: 'flask',
          accent: 'rose',
          description: `${classLabel} Organic Chemistry Mechanisms (${trackTag})`,
          chapters: makeChapters(
            `${prefix}_ochem`,
            `NCERT + M.S. Chouhan JEE Organic Chemistry (${classLabel})`,
            is12
              ? [
                  {
                    number: 1,
                    name: 'Haloalkanes, Haloarenes, Alcohols, Phenols & Ethers (SN1, SN2, E1, E2)',
                    hindiName: 'हैलोऐल्केन, ऐल्कोहॉल, फीनॉल एवं ईथर',
                    topics: [
                      'Stereochemistry & mechanism of SN1, SN2, E1, E2 and E1cB reactions',
                      'Grignard reagent reactions, Lucas test, Reimer-Tiemann, Kolbe reaction & Williamson synthesis',
                    ],
                  },
                  {
                    number: 2,
                    name: 'Aldehydes, Ketones & Carboxylic Acids (कार्बोनिल यौगिक एवं नाम अभिक्रियाएँ)',
                    hindiName: 'ऐल्डिहाइड, कीटोन एवं कार्बोक्सिलिक अम्ल',
                    topics: [
                      'Nucleophilic addition, Aldol condensation (cross & intramolecular), Cannizzaro & Perkin reaction',
                      'Clemmensen vs Wolff-Kishner reduction, Haloform test, Tollens & Fehling tests',
                    ],
                  },
                  {
                    number: 3,
                    name: 'Amines, Diazonium Salts & Biomolecules (ऐमीन एवं जैव-अणु)',
                    hindiName: 'ऐमीन, डाइऐजोनियम लवण एवं जैव-अणु',
                    topics: [
                      'Basicity order of amines, Hoffmann bromamide degradation, Gabriel phthalimide synthesis & carbylamine test',
                      'Carbohydrates (glucose anomers, mutarotation), amino acids, peptides & nucleic acids',
                    ],
                  },
                ]
              : [
                  {
                    number: 1,
                    name: 'IUPAC Nomenclature & Structural/Stereo Isomerism (नामकरण एवं समावयवता)',
                    hindiName: 'IUPAC नामकरण एवं त्रिविम समावयवता',
                    topics: [
                      'IUPAC priority rules for polyfunctional compounds & bicyclic systems',
                      'Geometrical (E/Z, cis-trans), optical isomerism (R/S, chiral centers, meso compounds, enantiomers & diastereomers)',
                    ],
                  },
                  {
                    number: 2,
                    name: 'General Organic Chemistry — GOC (सामान्य कार्बनिक रसायन)',
                    hindiName: 'सामान्य कार्बनिक रसायन (GOC — इलेक्ट्रॉनिक प्रभाव)',
                    topics: [
                      'Inductive effect, resonance/mesomeric effect, hyperconjugation & aromaticity (Hückel rule)',
                      'Stability of carbocations, carbanions & free radicals; acidic & basic strength comparison',
                    ],
                  },
                  {
                    number: 3,
                    name: 'Hydrocarbons — Alkanes, Alkenes, Alkynes & Benzene (हाइड्रोकार्बन)',
                    hindiName: 'हाइड्रोकार्बन — ऐल्केन, ऐल्कीन, ऐल्काइन एवं बेंजीन',
                    topics: [
                      'Markovnikov & anti-Markovnikov (Kharasch) addition, ozonolysis, hydroboration-oxidation',
                      'Electrophilic aromatic substitution (nitration, Friedel-Crafts alkylation/acylation) & directing effects',
                    ],
                  },
                ]
          ),
        },
        {
          id: 'inorganic-chemistry',
          name: 'INORGANIC CHEMISTRY',
          displayName: 'Inorganic Chemistry (अकार्बनिक रसायन)',
          icon: 'leaf',
          accent: 'emerald',
          description: `${classLabel} Inorganic Chemistry (${trackTag})`,
          chapters: makeChapters(
            `${prefix}_ichem`,
            `NCERT + J.D. Lee JEE Inorganic Chemistry (${classLabel})`,
            is12
              ? [
                  {
                    number: 1,
                    name: 'Coordination Compounds (उपसहसंयोजन यौगिक)',
                    hindiName: 'उपसहसंयोजन यौगिक',
                    topics: [
                      'Werner theory, EAN rule, IUPAC naming of coordination complexes',
                      'Valence Bond Theory (VBT), Crystal Field Theory (CFT — octahedral & tetrahedral splitting), magnetic moment',
                      'Structural & stereoisomerism (geometrical & optical) in 4- and 6-coordinate complexes, metal carbonyl synergic bonding',
                    ],
                  },
                  {
                    number: 2,
                    name: 'd- and f-Block Elements & Qualitative Analysis (d एवं f-ब्लॉक तत्व)',
                    hindiName: 'd एवं f-ब्लॉक तत्व एवं गुणात्मक विश्लेषण',
                    topics: [
                      'Transition metal properties, lanthanoid contraction, preparation & oxidizing properties of KMnO4 and K2Cr2O7',
                      'Salt analysis: cation group reagents, flame test, borax bead test & brown ring test',
                    ],
                  },
                ]
              : [
                  {
                    number: 1,
                    name: 'Periodic Table & Periodicity (आवर्त सारणी एवं आवर्तिता)',
                    hindiName: 'आवर्त सारणी एवं आवर्त गुणधर्म',
                    topics: [
                      'Effective nuclear charge (Zeff), atomic & ionic radii exceptions, ionization energy',
                      'Electron gain enthalpy & electronegativity scales (Pauling, Mulliken)',
                    ],
                  },
                  {
                    number: 2,
                    name: 's-Block & p-Block Elements (s-ब्लॉक एवं p-ब्लॉक तत्व)',
                    hindiName: 's-ब्लॉक एवं p-ब्लॉक तत्व (बोरॉन एवं कार्बन परिवार)',
                    topics: [
                      'Anomalous behavior of Li & Be, diborane (B2H6) banana bonding, borax & boric acid',
                      'Allotropes of carbon, silicates & silicones',
                    ],
                  },
                ]
          ),
        },
      ],
    },
    {
      id: 'maths',
      name: 'MATHEMATICS (गणित — JEE)',
      displayName: `Mathematics (${isAdv ? 'JEE Advance' : 'JEE Main'})`,
      icon: 'calculator',
      accent: 'emerald',
      description: `${classLabel} · Calculus, Algebra, Coordinate Geometry & Vectors · ${langTag}`,
      hasParts: false,
      chapters: makeChapters(
        `${prefix}_math`,
        `NCERT + Cengage JEE Mathematics (${classLabel})`,
        is12
          ? [
              {
                number: 1,
                name: 'Relations, Functions & Inverse Trigonometric Functions (संबंध, फलन एवं ITF)',
                hindiName: 'संबंध, फलन एवं प्रतिलोम त्रिकोणमितीय फलन',
                topics: [
                  'Domain, range, one-one (injective), onto (surjective), composite, inverse & functional equations',
                  'Principal value branches, properties & graphs of Inverse Trigonometric Functions',
                ],
              },
              {
                number: 2,
                name: 'Matrices & Determinants (आव्यूह एवं सारणिक)',
                hindiName: 'आव्यूह एवं सारणिक',
                topics: [
                  'Matrix multiplication, symmetric/skew-symmetric, orthogonal & idempotent matrices',
                  'Adjoint & inverse properties (|adj A| = |A|^(n-1)), Cramer rule & consistency of linear equations',
                ],
              },
              {
                number: 3,
                name: 'Continuity, Differentiability & Application of Derivatives (कलन एवं AOD)',
                hindiName: 'सांतत्य, अवकलनीयता एवं अवकलज के अनुप्रयोग',
                topics: [
                  'LHL/RHL continuity, differentiability at sharp corners, Rolle & Lagrange Mean Value Theorems',
                  'Tangents & normals, monotonicity, maxima & minima optimization problems',
                ],
              },
              {
                number: 4,
                name: 'Indefinite & Definite Integration & Area Under Curves (समाकलन एवं क्षेत्रफल)',
                hindiName: 'अनिश्चित एवं निश्चित समाकलन एवं वक्रों का क्षेत्रफल',
                topics: [
                  'Integration by substitution, parts, partial fractions & reduction formulas',
                  'King property, Queen property, Leibniz rule, limit of a sum & bounded area between curves',
                ],
              },
              {
                number: 5,
                name: 'Differential Equations (अवकल समीकरण)',
                hindiName: 'अवकल समीकरण',
                topics: [
                  'Order & degree, variable separable, homogeneous & linear differential equations (Integrating Factor)',
                  'Exact differential forms & orthogonal trajectories',
                ],
              },
              {
                number: 6,
                name: 'Vector Algebra & 3D Coordinate Geometry (सदिश एवं त्रिविमीय ज्यामिति)',
                hindiName: 'सदिश बीजगणित एवं त्रिविमीय ज्यामिति (3D)',
                topics: [
                  'Scalar (dot) & vector (cross) products, scalar & vector triple products',
                  'Direction cosines, skew lines shortest distance, equations of lines & planes in 3D',
                ],
              },
              {
                number: 7,
                name: 'Probability & Bayes Theorem (प्रायिकता एवं बेज प्रमेय)',
                hindiName: 'प्रायिकता एवं बेज प्रमेय',
                topics: [
                  'Conditional probability, multiplication theorem, independent events',
                  'Total probability theorem, Bayes theorem & binomial probability distribution',
                ],
              },
            ]
          : [
              {
                number: 1,
                name: 'Quadratic Equations & Complex Numbers (द्विघात समीकरण एवं सम्मिश्र संख्याएँ)',
                hindiName: 'द्विघात समीकरण एवं सम्मिश्र संख्याएँ',
                topics: [
                  'Nature of roots, location of roots on number line, common roots & transformation of equations',
                  'Argand plane, Euler form, De Moivre theorem, nth roots of unity & rotation theorem in complex plane',
                ],
              },
              {
                number: 2,
                name: 'Sequences & Series, Permutations & Binomial Theorem (श्रेणी, क्रमचय-संचय एवं द्विपद प्रमेय)',
                hindiName: 'अनुक्रम एवं श्रेणी, क्रमचय-संचय एवं द्विपद प्रमेय',
                topics: [
                  'AP, GP, AGP, telescoping series & AM-GM-HM inequalities',
                  'Circular permutations, distribution of objects (beggar method), Principle of Inclusion-Exclusion & derangements',
                  'Binomial general term, greatest term & combinatorial series identities',
                ],
              },
              {
                number: 3,
                name: 'Trigonometric Functions & Equations (त्रिकोणमितीय फलन एवं समीकरण)',
                hindiName: 'त्रिकोणमितीय फलन एवं समीकरण',
                topics: [
                  'Compound, multiple & sub-multiple angles, conditional identities, max/min of a cos θ + b sin θ',
                  'General solutions of trigonometric equations & inequalities',
                ],
              },
              {
                number: 4,
                name: 'Coordinate Geometry — Straight Lines & Circles (सरल रेखा एवं वृत्त)',
                hindiName: 'निर्देशांक ज्यामिति — सरल रेखा एवं वृत्त',
                topics: [
                  'Slope forms, family of lines (L1 + λL2 = 0), angle bisectors & pair of straight lines',
                  'Equation of circle, tangent, normal, chord of contact, radical axis & orthogonal circles',
                ],
              },
              {
                number: 5,
                name: 'Conic Sections — Parabola, Ellipse & Hyperbola (शंकु परिच्छेद)',
                hindiName: 'शंकु परिच्छेद — परवलय, दीर्घवृत्त एवं अतिपरवलय',
                topics: [
                  'Standard forms, parametric coordinates, focal chords, tangents & normals of parabola (y² = 4ax)',
                  'Eccentricity, director circle, auxiliary circle & reflection properties of ellipse and hyperbola',
                ],
              },
              {
                number: 6,
                name: 'Limits, Derivatives & Statistics (सीमा, अवकलज एवं सांख्यिकी)',
                hindiName: 'सीमा, अवकलज एवं सांख्यिकी',
                topics: [
                  'Indeterminate forms (0/0, ∞/∞, 1^∞), L’Hôpital rule, series expansion limits & sandwich theorem',
                  'First principle derivative, variance & standard deviation',
                ],
              },
            ]
      ),
    },
  ];
}

export function getSubjectsForClassAndBoard(
  classId: string,
  boardId: BoardId,
  customClassLabel?: string
): SubjectDefinition[] {
  if (classId === 'class-10') {
    if (boardId === 'bseb') return CLASS_10_BSEB_SUBJECTS;
    if (boardId === 'icse') return CLASS_10_ICSE_SUBJECTS;
    return CLASS_10_CBSE_SUBJECTS;
  }
  const classDef = CLASS_DEFINITIONS.find((c) => c.id === classId);
  const label = classDef?.label || customClassLabel?.trim() || 'Custom Class';
  if (isJeeBilingualTrack(classId, label)) {
    return buildJeeSubjectsForClass(classId, label);
  }
  return buildSecondarySubjectsForClass(classId, label, boardId);
}

export function getSubjectChaptersCount(subject: SubjectDefinition): number {
  if (subject.hasParts && subject.parts) {
    return subject.parts.reduce((acc, part) => acc + part.chapters.length, 0);
  }
  return subject.chapters?.length ?? 0;
}

export function findChapterInSyllabus(params: {
  classId: string;
  boardId: BoardId;
  subjectId: string;
  partId?: string | null;
  chapterId: string;
  customClassLabel?: string;
}): {
  board: BoardDefinition;
  subject: SubjectDefinition;
  part: SubjectPartDefinition | null;
  chapter: SyllabusChapterDefinition;
} | null {
  const board = getBoardDefinition(params.boardId);
  const subjects = getSubjectsForClassAndBoard(params.classId, params.boardId, params.customClassLabel);
  const subject = subjects.find((s) => s.id === params.subjectId);
  if (!subject) return null;

  if (subject.hasParts && subject.parts) {
    const part = params.partId
      ? subject.parts.find((p) => p.id === params.partId) ?? null
      : subject.parts.find((p) => p.chapters.some((c) => c.id === params.chapterId)) ?? null;
    if (!part) return null;
    const chapter = part.chapters.find((c) => c.id === params.chapterId);
    if (!chapter) return null;
    return { board, subject, part, chapter };
  }

  const chapter = (subject.chapters ?? []).find((c) => c.id === params.chapterId);
  if (!chapter) return null;
  return { board, subject, part: null, chapter };
}

/**
 * Deterministic, Firestore-safe section document ID matching ^[a-zA-Z0-9_-]{1,128}$
 */
export function buildSectionRecordId(params: {
  classId: string;
  boardId: BoardId;
  subjectId: string;
  partId?: string | null;
  chapterId: string;
  sectionType: LearningSectionType;
}): string {
  const segs = [
    params.classId,
    params.boardId,
    params.subjectId,
    params.partId || 'core',
    params.chapterId,
    params.sectionType,
  ].map((s) => String(s || '').replace(/[^a-zA-Z0-9_-]/g, '_'));
  const raw = `v3__${segs.join('__')}`;
  if (raw.length <= 120) return raw;

  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const hashHex = (h >>> 0).toString(16).padStart(8, '0');
  return `${raw.slice(0, 108)}_${hashHex}`;
}

export function buildChapterRecordKey(params: {
  classId: string;
  boardId: BoardId;
  subjectId: string;
  partId?: string | null;
  chapterId: string;
}): string {
  return [
    params.classId,
    params.boardId,
    params.subjectId,
    params.partId || 'core',
    params.chapterId,
  ]
    .map((s) => String(s || '').replace(/[^a-zA-Z0-9_-]/g, '_'))
    .join('__')
    .slice(0, 120);
}

/**
 * Builds clean, sanitized ZIP folder path:
 * e.g. Class_10/Science/Physics/Chapter_03_Electricity
 */
export function buildChapterExportFolderPath(params: {
  classLabel: string;
  subjectName: string;
  partName?: string | null;
  chapterNumber: number;
  chapterName: string;
}): string {
  const classDir = sanitizePathSegment(params.classLabel, 'Class_10');
  const subjectDir = sanitizePathSegment(params.subjectName, 'Subject');
  const partDir = params.partName ? sanitizePathSegment(params.partName, '') : '';
  const chNum = String(Math.max(1, params.chapterNumber)).padStart(2, '0');
  const chNameClean = sanitizePathSegment(
    params.chapterName.replace(/\([^)]*\)/g, '').trim(),
    'Chapter'
  );
  const chapterDir = `Chapter_${chNum}_${chNameClean}`;
  return partDir
    ? `${classDir}/${subjectDir}/${partDir}/${chapterDir}`
    : `${classDir}/${subjectDir}/${chapterDir}`;
}
