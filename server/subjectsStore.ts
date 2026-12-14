import fs from 'node:fs';
import path from 'node:path';
import {
  buildChapterRecordKey,
  buildSectionRecordId,
  findChapterInSyllabus,
  LEARNING_SECTION_META,
  LEARNING_SECTIONS_ORDER,
} from '../src/data/subjectsSyllabus.ts';
import type {
  BoardId,
  ChapterProgressSummary,
  ChapterSectionRecord,
  ChapterSectionVersion,
  ChapterSyllabusBrief,
  LearningSectionType,
  SectionGenerationStatus,
  SectionVerificationReport,
  SectionVerificationStatus,
  StructuredChapterV3,
  SubjectsPreference,
} from '../src/types.ts';
import {
  SUBJECTS_SCHEMA_VERSION,
  decodeV3SectionPayload,
  encodeV3QuestionBankContent,
  encodeV3ShortNotesContent,
  encodeV3TopicBlocksContent,
  isMeaningfulV3SectionContent,
  isV3SectionContent,
  parseRawMarkdownToTopicBlocks,
  synthesizeCompleteChapterV3,
  upgradeV3SectionColorsAndSvgsInPlace,
  type QuestionBankSectionData,
  type ShortNotesItem,
  type SubjectMainTopicBlock,
} from '../src/types/subjectsV3.ts';
import { containsAsciiDiagram, sanitizeInlineSvg } from '../src/utils/svgDiagramUtils.ts';
import { auditAndCleanChapterMarkdown } from './chapterContentQualityGuard.ts';
import {
  subjectsGlobalSyncEngine,
  type SubjectsGlobalSyncEngine,
} from './subjectsCloudSync.ts';

const SUBJECTS_DB_SCHEMA_VERSION = SUBJECTS_SCHEMA_VERSION;
const MAX_VERSION_HISTORY = 5;

const DEFAULT_DATA_DIR = process.env.STUDYQUIZ_DATA_DIR?.trim()
  ? path.resolve(process.env.STUDYQUIZ_DATA_DIR.trim())
  : path.resolve(process.cwd(), 'data');

export interface SubjectsDatabaseFile {
  version: number;
  schemaVersion?: number;
  updatedAt: string;
  chapterBriefs: Record<string, ChapterSyllabusBrief>;
  sections: Record<string, ChapterSectionRecord>;
  chaptersV3?: Record<string, StructuredChapterV3>;
  userPreferences: Record<string, SubjectsPreference>;
}

function createEmptyDb(): SubjectsDatabaseFile {
  return {
    version: SUBJECTS_DB_SCHEMA_VERSION,
    schemaVersion: SUBJECTS_DB_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    chapterBriefs: {},
    sections: {},
    chaptersV3: {},
    userPreferences: {},
  };
}

export function createEmptySectionRecord(params: {
  classId: string;
  classLabel: string;
  boardId: BoardId;
  subjectId: string;
  partId: string | null;
  chapterId: string;
  sectionType: LearningSectionType;
}): ChapterSectionRecord {
  const meta = LEARNING_SECTION_META[params.sectionType];
  const id = buildSectionRecordId(params);
  return {
    id,
    classId: params.classId,
    classLabel: params.classLabel,
    boardId: params.boardId,
    subjectId: params.subjectId,
    partId: params.partId,
    chapterId: params.chapterId,
    sectionType: params.sectionType,
    content: '',
    sourceReferences: [],
    sourceLimitationNote: null,
    modelUsed: '',
    modelLabel: '',
    modelTaskRole: meta.modelTaskRole,
    status: 'NOT_GENERATED',
    verificationStatus: 'pending',
    verificationReport: null,
    errorMessage: null,
    createdAt: '',
    updatedAt: '',
    version: 0,
    versionHistory: [],
  };
}

/**
 * Computes chapter progress summary from the 7 learning section records.
 */
export function computeChapterProgress(
  chapterKey: string,
  sections: Record<LearningSectionType, ChapterSectionRecord>
): ChapterProgressSummary {
  let savedSections = 0;
  let verifiedSections = 0;
  let failedSections = 0;
  let generatingSections = 0;

  for (const secType of LEARNING_SECTIONS_ORDER) {
    const rec = sections[secType];
    if (!rec) continue;
    const hasContent = Boolean(rec.content && rec.content.trim().length > 0);
    if (rec.status === 'VERIFIED') {
      verifiedSections += 1;
      savedSections += 1;
    } else if (rec.status === 'SAVED' || rec.status === 'NEEDS_REVIEW') {
      savedSections += 1;
    } else if (rec.status === 'VERIFYING') {
      generatingSections += 1;
      if (hasContent) savedSections += 1;
    } else if (rec.status === 'QUEUED' || rec.status === 'GENERATING') {
      generatingSections += 1;
      if (hasContent) savedSections += 1;
    } else if (rec.status === 'FAILED') {
      failedSections += 1;
      if (hasContent) savedSections += 1;
    }
  }

  const totalSections = LEARNING_SECTIONS_ORDER.length;
  const completionPercent = Math.round((savedSections / totalSections) * 100);

  let overallStatus: SectionGenerationStatus = 'NOT_GENERATED';
  if (generatingSections > 0) {
    overallStatus = 'GENERATING';
  } else if (verifiedSections === totalSections) {
    overallStatus = 'VERIFIED';
  } else if (savedSections === totalSections && failedSections === 0) {
    const anyNeedsReview = LEARNING_SECTIONS_ORDER.some(
      (t) => sections[t]?.status === 'NEEDS_REVIEW'
    );
    overallStatus = anyNeedsReview ? 'NEEDS_REVIEW' : 'SAVED';
  } else if (failedSections > 0 && savedSections === 0) {
    overallStatus = 'FAILED';
  } else if (savedSections > 0) {
    overallStatus = failedSections > 0 ? 'NEEDS_REVIEW' : 'SAVED';
  }

  return {
    chapterKey,
    totalSections,
    savedSections,
    verifiedSections,
    failedSections,
    generatingSections,
    completionPercent,
    overallStatus,
  };
}

/**
 * Reusable persistent disk store for the Subjects learning system.
 * Uses atomic write-then-rename so saved content survives crashes and restarts.
 */
export class SubjectsContentStore {
  private readonly dbFilePath: string;
  private readonly seedFilePath: string | null;
  private readonly syncEngine: SubjectsGlobalSyncEngine | null;
  private cache: SubjectsDatabaseFile | null = null;

  constructor(
    dataDir: string = DEFAULT_DATA_DIR,
    fileName = 'subjects-content.db.json',
    seedFilePath: string | null = path.resolve(process.cwd(), 'public', 'subjects-seed.json'),
    syncEngine?: SubjectsGlobalSyncEngine | null
  ) {
    this.dbFilePath = path.resolve(dataDir, fileName);
    this.seedFilePath = seedFilePath ? path.resolve(seedFilePath) : null;
    if (syncEngine !== undefined) {
      this.syncEngine = syncEngine;
    } else {
      // Only attach the global singleton when running against the default production data dir
      this.syncEngine =
        path.resolve(dataDir) === path.resolve(DEFAULT_DATA_DIR) &&
        fileName === 'subjects-content.db.json'
          ? subjectsGlobalSyncEngine
          : null;
    }
  }

  private ensureDir(): void {
    const dir = path.dirname(this.dbFilePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  private recoverStaleInFlightStates(db: SubjectsDatabaseFile): boolean {
    let dirty = false;
    const nowIso = new Date().toISOString();
    for (const [id, rec] of Object.entries(db.sections)) {
      if (rec.status === 'GENERATING' || rec.status === 'QUEUED' || rec.status === 'VERIFYING') {
        const hasContent = Boolean(rec.content && rec.content.trim().length > 40);
        db.sections[id] = {
          ...rec,
          status: hasContent ? 'SAVED' : 'FAILED',
          errorMessage: hasContent
            ? null
            : 'Previous generation was interrupted by a server restart. Tap retry to resume.',
          updatedAt: nowIso,
        };
        dirty = true;
      }
    }
    return dirty;
  }

  private purgeLegacyChaptersBelowVersion(
    db: SubjectsDatabaseFile,
    minVersion: number = SUBJECTS_DB_SCHEMA_VERSION
  ): boolean {
    let dirty = false;
    if ((db.version || 1) < minVersion) {
      db.sections = {};
      db.chapterBriefs = {};
      db.chaptersV3 = {};
      db.version = minVersion;
      db.schemaVersion = minVersion;
      dirty = true;
    }
    for (const [id, rec] of Object.entries(db.sections)) {
      const recSchemaVer = rec?.schemaVersion ?? (id.startsWith('v3__') ? 3 : 1);
      if (!id.startsWith('v3__') || recSchemaVer < minVersion) {
        delete db.sections[id];
        dirty = true;
      }
    }
    return dirty;
  }

  private upgradeQualityOfStoredSections(db: SubjectsDatabaseFile): boolean {
    let dirty = false;
    const nowIso = new Date().toISOString();

    for (const [id, rec] of Object.entries(db.sections)) {
      if (rec?.content && typeof rec.content === 'string' && rec.content.trim().length > 0) {
        if (isV3SectionContent(rec.content) && !isMeaningfulV3SectionContent(rec.content)) {
          delete db.sections[id];
          dirty = true;
          continue;
        }
        const found = findChapterInSyllabus({
          classId: rec.classId,
          boardId: rec.boardId,
          subjectId: rec.subjectId,
          partId: rec.partId,
          chapterId: rec.chapterId,
        });
        if (isV3SectionContent(rec.content)) {
          const upgradedV3 = upgradeV3SectionColorsAndSvgsInPlace(
            rec.content,
            sanitizeInlineSvg,
            rec.sectionType,
            found?.chapter.syllabusTopics
          );
          if (upgradedV3 && upgradedV3 !== rec.content) {
            db.sections[id] = {
              ...rec,
              content: upgradedV3,
              updatedAt: nowIso,
            };
            dirty = true;
          }
          continue;
        }
        const audited = auditAndCleanChapterMarkdown(rec.content);
        if (audited.cleanedMarkdown && audited.cleanedMarkdown !== rec.content) {
          db.sections[id] = {
            ...rec,
            content: audited.cleanedMarkdown,
            updatedAt: nowIso,
          };
          dirty = true;
        }
      }
    }

    // Chapter-level cross-section synthesis: ensures Full Explanation arranges all 6 sibling sections
    // and every syllabus topic is covered across all sections of every stored chapter.
    const chaptersMap = new Map<string, ChapterSectionRecord[]>();
    for (const rec of Object.values(db.sections)) {
      if (!rec || !rec.chapterId || !isV3SectionContent(rec.content)) continue;
      const cKey = buildChapterRecordKey({
        classId: rec.classId,
        boardId: rec.boardId,
        subjectId: rec.subjectId,
        partId: rec.partId,
        chapterId: rec.chapterId,
      });
      const list = chaptersMap.get(cKey) ?? [];
      list.push(rec);
      chaptersMap.set(cKey, list);
    }

    for (const [, records] of chaptersMap.entries()) {
      const sample = records[0];
      if (!sample) continue;
      const found = findChapterInSyllabus({
        classId: sample.classId,
        boardId: sample.boardId,
        subjectId: sample.subjectId,
        partId: sample.partId,
        chapterId: sample.chapterId,
      });
      if (!found || records.length < 2) continue;

      const byType = new Map<LearningSectionType, ChapterSectionRecord>();
      for (const r of records) {
        byType.set(r.sectionType, r);
      }

      const extractBlocks = (secType: LearningSectionType): SubjectMainTopicBlock[] => {
        const rec = byType.get(secType);
        if (!rec) return [];
        const dec = decodeV3SectionPayload(rec.content);
        if (!dec) return [];
        if (dec.kind === 'topic_blocks') return dec.blocks;
        return [];
      };

      const extractQBank = (secType: LearningSectionType): QuestionBankSectionData => {
        const rec = byType.get(secType);
        if (!rec) return { subjective: [], objectiveQuiz: [] };
        const dec = decodeV3SectionPayload(rec.content);
        if (dec && dec.kind === 'question_bank') return dec.bank;
        return { subjective: [], objectiveQuiz: [] };
      };

      const extractNotes = (): ShortNotesItem[] => {
        const rec = byType.get('short_notes_quick_revision');
        if (!rec) return [];
        const dec = decodeV3SectionPayload(rec.content);
        if (dec && dec.kind === 'short_notes') return dec.notes;
        if (dec && dec.kind === 'topic_blocks') {
          return dec.blocks.map((b) => ({
            heading: b.titlePrimary,
            microPoints: b.points.length > 0 ? b.points : [b.explanation],
            miniSvg: b.svgDiagram ?? null,
          }));
        }
        return [];
      };

      let fullBlocks = extractBlocks('full_explanation');
      const kpBlocks = extractBlocks('key_points');
      const mtBlocks = extractBlocks('main_topic');
      const liBlocks = extractBlocks('less_important_recognisable');
      const impBank = extractQBank('important_questions');
      const predBank = extractQBank('predicted_questions');
      const notesList = extractNotes();

      // If full_explanation was missing but other sections exist, seed fullBlocks from mtBlocks / kpBlocks / liBlocks
      if (fullBlocks.length === 0) {
        fullBlocks = [...mtBlocks, ...kpBlocks, ...liBlocks];
      }

      const synthesized = synthesizeCompleteChapterV3({
        chapterName: found.chapter.hindiName || found.chapter.name,
        syllabusTopics: found.chapter.syllabusTopics,
        fullExplanation: fullBlocks,
        keyPoints: kpBlocks,
        mainTopics: mtBlocks,
        importantQuestions: impBank.subjective.length > 0 ? impBank : predBank,
        predictedQuestions: predBank.subjective.length > 0 ? predBank : impBank,
        lessImportantTopics: liBlocks,
        shortNotesQuickRevision: notesList,
        svgNormalizer: sanitizeInlineSvg,
      });

      const chTitle = found.chapter.name;
      const encodedBySecType: Record<LearningSectionType, string> = {
        full_explanation: encodeV3TopicBlocksContent(
          synthesized.fullExplanation,
          `${chTitle} — संपूर्ण व्याख्या [FULL EXPLANATION]`
        ),
        key_points: encodeV3TopicBlocksContent(
          synthesized.keyPoints,
          `${chTitle} — मुख्य बिंदु [KEY POINTS]`
        ),
        main_topic: encodeV3TopicBlocksContent(
          synthesized.mainTopics,
          `${chTitle} — मुख्य परीक्षा विषय [MAIN TOPICS]`
        ),
        important_questions: encodeV3QuestionBankContent(
          synthesized.importantQuestions,
          `${chTitle} — महत्वपूर्ण प्रश्न [IMPORTANT QUESTIONS]`
        ),
        predicted_questions: encodeV3QuestionBankContent(
          synthesized.predictedQuestions,
          `${chTitle} — संभावित प्रश्न [PREDICTED QUESTIONS]`
        ),
        less_important_recognisable: encodeV3TopicBlocksContent(
          synthesized.lessImportantTopics,
          `${chTitle} — कम महत्वपूर्ण किंतु पहचान योग्य विषय [LESS IMPORTANT TOPICS]`
        ),
        short_notes_quick_revision: encodeV3ShortNotesContent(
          synthesized.shortNotesQuickRevision,
          `${chTitle} — शॉर्ट नोट्स एवं त्वरित रिवीजन [SHORT NOTES & QUICK REVISION]`
        ),
      };

      const shouldFillAllSeven = records.length >= 4;

      for (const secType of LEARNING_SECTIONS_ORDER) {
        const existingRec = byType.get(secType);
        const nextEncoded = encodedBySecType[secType];
        const isMeaningfulNext = Boolean(nextEncoded && isMeaningfulV3SectionContent(nextEncoded));
        if (existingRec) {
          if (isMeaningfulNext && nextEncoded !== existingRec.content) {
            db.sections[existingRec.id] = {
              ...existingRec,
              content: nextEncoded,
              updatedAt: nowIso,
            };
            dirty = true;
          } else if (!isMeaningfulNext && !isMeaningfulV3SectionContent(existingRec.content)) {
            delete db.sections[existingRec.id];
            dirty = true;
          }
        } else if (shouldFillAllSeven && isMeaningfulNext) {
          const secId = buildSectionRecordId({
            classId: sample.classId,
            boardId: sample.boardId,
            subjectId: sample.subjectId,
            partId: sample.partId,
            chapterId: sample.chapterId,
            sectionType: secType,
          });
          db.sections[secId] = {
            ...sample,
            id: secId,
            sectionType: secType,
            modelTaskRole: LEARNING_SECTION_META[secType].modelTaskRole,
            content: nextEncoded,
            status: 'VERIFIED',
            verificationStatus: 'verified',
            updatedAt: nowIso,
            createdAt: sample.createdAt || nowIso,
          };
          dirty = true;
        }
      }
    }

    return dirty;
  }

  private load(): SubjectsDatabaseFile {
    if (this.cache) return this.cache;
    this.ensureDir();

    if (!fs.existsSync(this.dbFilePath)) {
      this.cache = createEmptyDb();
      this.hydrateFromRepoSyncEngineIfPresent(this.cache);
      this.hydrateFromPublicSeedIfPresent(this.cache);
      this.upgradeQualityOfStoredSections(this.cache);
      this.persist(this.cache);
      this.pushLoadedSectionsToSyncEngine(this.cache);
      return this.cache;
    }

    try {
      const raw = fs.readFileSync(this.dbFilePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<SubjectsDatabaseFile>;
      const hydrated: SubjectsDatabaseFile = {
        version: typeof parsed.version === 'number' ? parsed.version : 1,
        schemaVersion:
          typeof parsed.schemaVersion === 'number'
            ? parsed.schemaVersion
            : typeof parsed.version === 'number'
              ? parsed.version
              : 1,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
        chapterBriefs:
          parsed.chapterBriefs && typeof parsed.chapterBriefs === 'object'
            ? parsed.chapterBriefs
            : {},
        sections:
          parsed.sections && typeof parsed.sections === 'object' ? parsed.sections : {},
        chaptersV3:
          parsed.chaptersV3 && typeof parsed.chaptersV3 === 'object' ? parsed.chaptersV3 : {},
        userPreferences:
          parsed.userPreferences && typeof parsed.userPreferences === 'object'
            ? parsed.userPreferences
            : {},
      };
      const purged = this.purgeLegacyChaptersBelowVersion(hydrated, SUBJECTS_DB_SCHEMA_VERSION);
      const repoMerged = this.hydrateFromRepoSyncEngineIfPresent(hydrated);
      const seedMerged = this.hydrateFromPublicSeedIfPresent(hydrated);
      const recovered = this.recoverStaleInFlightStates(hydrated);
      const upgraded = this.upgradeQualityOfStoredSections(hydrated);
      this.cache = hydrated;
      if (purged || recovered || repoMerged || seedMerged || upgraded) {
        this.persist(hydrated);
      }
      this.pushLoadedSectionsToSyncEngine(hydrated);
      return this.cache;
    } catch {
      this.cache = createEmptyDb();
      this.hydrateFromRepoSyncEngineIfPresent(this.cache);
      this.hydrateFromPublicSeedIfPresent(this.cache);
      this.upgradeQualityOfStoredSections(this.cache);
      this.persist(this.cache);
      this.pushLoadedSectionsToSyncEngine(this.cache);
      return this.cache;
    }
  }

  private hydrateFromRepoSyncEngineIfPresent(db: SubjectsDatabaseFile): boolean {
    if (!this.syncEngine) return false;
    try {
      const repoSections = this.syncEngine.getAllSectionRecords();
      if (!repoSections.length) return false;
      let merged = false;
      for (const sec of repoSections) {
        if (!sec?.id || !sec.id.startsWith('v3__')) continue;
        if (!isMeaningfulV3SectionContent(sec.content)) continue;
        const existing = db.sections[sec.id];
        if (!existing || !isMeaningfulV3SectionContent(existing.content)) {
          db.sections[sec.id] = {
            ...sec,
            schemaVersion: SUBJECTS_DB_SCHEMA_VERSION,
          };
          merged = true;
        }
      }
      return merged;
    } catch {
      return false;
    }
  }

  private pushLoadedSectionsToSyncEngine(db: SubjectsDatabaseFile): void {
    if (!this.syncEngine) return;
    try {
      const validSections = Object.values(db.sections).filter(
        (rec) =>
          Boolean(rec?.id?.startsWith('v3__')) &&
          isMeaningfulV3SectionContent(rec.content) &&
          (rec.status === 'SAVED' || rec.status === 'VERIFIED' || rec.status === 'NEEDS_REVIEW')
      );
      if (validSections.length > 0) {
        this.syncEngine.importSectionRecords(validSections, true);
      }
    } catch {
      // Non-fatal
    }
  }

  private hydrateFromPublicSeedIfPresent(db: SubjectsDatabaseFile): boolean {
    try {
      if (!this.seedFilePath || !fs.existsSync(this.seedFilePath)) return false;
      const raw = fs.readFileSync(this.seedFilePath, 'utf-8');
      const parsed = JSON.parse(raw) as {
        version?: number;
        schemaVersion?: number;
        sections?: ChapterSectionRecord[];
      };
      const seedVer = Number(parsed.schemaVersion ?? parsed.version ?? 1);
      if (seedVer < SUBJECTS_DB_SCHEMA_VERSION) return false;
      if (!Array.isArray(parsed.sections) || parsed.sections.length === 0) return false;
      let merged = false;
      for (const sec of parsed.sections) {
        if (!sec?.id || !sec.id.startsWith('v3__')) continue;
        if (!isMeaningfulV3SectionContent(sec.content)) continue;
        const existing = db.sections[sec.id];
        if (!existing || !isMeaningfulV3SectionContent(existing.content)) {
          db.sections[sec.id] = {
            ...sec,
            schemaVersion: SUBJECTS_DB_SCHEMA_VERSION,
          };
          merged = true;
        }
      }
      return merged;
    } catch {
      return false;
    }
  }

  private persist(db: SubjectsDatabaseFile): void {
    this.ensureDir();
    db.updatedAt = new Date().toISOString();
    const tmpPath = `${this.dbFilePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(db, null, 2), 'utf-8');
    fs.renameSync(tmpPath, this.dbFilePath);
  }

  /** Forces a fresh reload from disk (useful for tests & restart verification). */
  public reloadFromDisk(): void {
    this.cache = null;
    this.load();
  }

  public getDbFilePath(): string {
    return this.dbFilePath;
  }

  // --- User Class & Board Preferences ---

  public getUserPreference(clientKey: string): SubjectsPreference | null {
    const db = this.load();
    return db.userPreferences[clientKey] ?? null;
  }

  public saveUserPreference(clientKey: string, pref: Omit<SubjectsPreference, 'updatedAt'>): SubjectsPreference {
    const db = this.load();
    const saved: SubjectsPreference = {
      classId: pref.classId,
      classLabel: pref.classLabel,
      boardId: pref.boardId,
      customClassLabel: pref.customClassLabel,
      updatedAt: new Date().toISOString(),
    };
    db.userPreferences[clientKey] = saved;
    this.persist(db);
    return saved;
  }

  // --- Syllabus Brief (Model A Output) ---

  public getChapterBrief(chapterKey: string): ChapterSyllabusBrief | null {
    const db = this.load();
    return db.chapterBriefs[chapterKey] ?? null;
  }

  public saveChapterBrief(brief: ChapterSyllabusBrief): ChapterSyllabusBrief {
    const db = this.load();
    const existing = db.chapterBriefs[brief.chapterKey];
    const nowIso = new Date().toISOString();
    const record: ChapterSyllabusBrief = {
      ...brief,
      createdAt: existing?.createdAt || brief.createdAt || nowIso,
      updatedAt: nowIso,
    };
    db.chapterBriefs[brief.chapterKey] = record;
    this.persist(db);
    return record;
  }

  // --- Structured V3 Chapter Master Cache (4-Pass Pipeline Output) ---

  public getStructuredChapterV3(chapterKey: string): StructuredChapterV3 | null {
    const db = this.load();
    const hit = db.chaptersV3?.[chapterKey];
    if (hit && hit.schemaVersion === SUBJECTS_DB_SCHEMA_VERSION) {
      return hit;
    }
    return null;
  }

  public saveStructuredChapterV3(chapter: StructuredChapterV3): StructuredChapterV3 {
    const db = this.load();
    if (!db.chaptersV3) db.chaptersV3 = {};
    db.chaptersV3[chapter.chapterKey] = {
      ...chapter,
      schemaVersion: SUBJECTS_DB_SCHEMA_VERSION,
    };
    this.persist(db);
    return db.chaptersV3[chapter.chapterKey];
  }

  public purgeAllChapters(): void {
    const db = this.load();
    db.sections = {};
    db.chapterBriefs = {};
    db.chaptersV3 = {};
    db.version = SUBJECTS_DB_SCHEMA_VERSION;
    db.schemaVersion = SUBJECTS_DB_SCHEMA_VERSION;
    this.persist(db);
  }

  // --- Learning Section Records ---

  public getSectionById(sectionId: string): ChapterSectionRecord | null {
    const db = this.load();
    return db.sections[sectionId] ?? null;
  }

  public getChapterSectionsMap(params: {
    classId: string;
    classLabel: string;
    boardId: BoardId;
    subjectId: string;
    partId: string | null;
    chapterId: string;
  }): Record<LearningSectionType, ChapterSectionRecord> {
    const db = this.load();
    const map = {} as Record<LearningSectionType, ChapterSectionRecord>;
    for (const secType of LEARNING_SECTIONS_ORDER) {
      const id = buildSectionRecordId({ ...params, sectionType: secType });
      map[secType] =
        db.sections[id] ?? createEmptySectionRecord({ ...params, sectionType: secType });
    }
    return map;
  }

  public getChapterProgress(params: {
    classId: string;
    classLabel: string;
    boardId: BoardId;
    subjectId: string;
    partId: string | null;
    chapterId: string;
  }): ChapterProgressSummary {
    const chapterKey = buildChapterRecordKey(params);
    const sections = this.getChapterSectionsMap(params);
    return computeChapterProgress(chapterKey, sections);
  }

  /**
   * Transitions a section status (e.g., QUEUED / GENERATING / VERIFYING / FAILED)
   * without erasing previously saved verified content.
   */
  public setSectionStatus(params: {
    classId: string;
    classLabel: string;
    boardId: BoardId;
    subjectId: string;
    partId: string | null;
    chapterId: string;
    sectionType: LearningSectionType;
    status: SectionGenerationStatus;
    errorMessage?: string | null;
  }): ChapterSectionRecord {
    const db = this.load();
    const id = buildSectionRecordId(params);
    const nowIso = new Date().toISOString();
    const existing =
      db.sections[id] ??
      createEmptySectionRecord({
        classId: params.classId,
        classLabel: params.classLabel,
        boardId: params.boardId,
        subjectId: params.subjectId,
        partId: params.partId,
        chapterId: params.chapterId,
        sectionType: params.sectionType,
      });

    const updated: ChapterSectionRecord = {
      ...existing,
      status: params.status,
      errorMessage: params.errorMessage ?? (params.status === 'FAILED' ? existing.errorMessage : null),
      createdAt: existing.createdAt || nowIso,
      updatedAt: nowIso,
    };
    db.sections[id] = updated;
    this.persist(db);
    return updated;
  }

  /**
   * Saves newly generated section content immediately to persistent disk storage.
   * Guards against accidentally overwriting VERIFIED content unless forceRegenerate is explicitly true,
   * and preserves previous versions in versionHistory.
   */
  public saveGeneratedSection(input: {
    classId: string;
    classLabel: string;
    boardId: BoardId;
    subjectId: string;
    partId: string | null;
    chapterId: string;
    sectionType: LearningSectionType;
    content: string;
    sourceReferences: string[];
    sourceLimitationNote?: string | null;
    modelUsed: string;
    modelLabel: string;
    forceRegenerate?: boolean;
  }): { record: ChapterSectionRecord; skippedBecauseVerified: boolean } {
    const db = this.load();
    const id = buildSectionRecordId(input);
    const existing = db.sections[id];
    const nowIso = new Date().toISOString();

    const existingHasAscii = Boolean(existing?.content && containsAsciiDiagram(existing.content));
    const incomingIsSvgClean = !containsAsciiDiagram(input.content);
    const isAsciiToSvgUpgrade = existingHasAscii && incomingIsSvgClean;

    if (
      existing &&
      existing.status === 'VERIFIED' &&
      existing.content.trim().length > 0 &&
      !input.forceRegenerate &&
      !isAsciiToSvgUpgrade
    ) {
      return { record: existing, skippedBecauseVerified: true };
    }

    const history: ChapterSectionVersion[] = Array.isArray(existing?.versionHistory)
      ? [...existing.versionHistory]
      : [];

    if (existing && existing.content.trim().length > 0 && existing.version > 0) {
      history.unshift({
        version: existing.version,
        content: existing.content,
        modelUsed: existing.modelUsed,
        modelLabel: existing.modelLabel,
        status: existing.status,
        savedAt: existing.updatedAt || nowIso,
      });
    }

    const meta = LEARNING_SECTION_META[input.sectionType];
    const nextVersion = Math.max(1, (existing?.version ?? 0) + 1);
    const saved: ChapterSectionRecord = {
      id,
      classId: input.classId,
      classLabel: input.classLabel,
      boardId: input.boardId,
      subjectId: input.subjectId,
      partId: input.partId,
      chapterId: input.chapterId,
      sectionType: input.sectionType,
      content: input.content.trim(),
      sourceReferences: input.sourceReferences,
      sourceLimitationNote: input.sourceLimitationNote ?? null,
      modelUsed: input.modelUsed,
      modelLabel: input.modelLabel,
      modelTaskRole: meta.modelTaskRole,
      status: 'SAVED',
      verificationStatus: 'pending',
      verificationReport: null,
      errorMessage: null,
      createdAt: existing?.createdAt || nowIso,
      updatedAt: nowIso,
      version: nextVersion,
      schemaVersion: SUBJECTS_DB_SCHEMA_VERSION,
      versionHistory: history.slice(0, MAX_VERSION_HISTORY),
    };

    db.sections[id] = saved;
    this.persist(db);
    this.syncEngine?.upsertChapterSectionRecord(saved, true);
    return { record: saved, skippedBecauseVerified: false };
  }

  /**
   * Persists an independent verification outcome (Model E) onto an already-saved section.
   */
  public saveVerificationResult(
    sectionId: string,
    report: SectionVerificationReport,
    verificationStatus: SectionVerificationStatus
  ): ChapterSectionRecord | null {
    const db = this.load();
    const existing = db.sections[sectionId];
    if (!existing) return null;

    const nextStatus: SectionGenerationStatus =
      verificationStatus === 'verified'
        ? 'VERIFIED'
        : verificationStatus === 'needs_review'
          ? 'NEEDS_REVIEW'
          : existing.content.trim().length > 0
            ? 'SAVED'
            : 'FAILED';

    const updated: ChapterSectionRecord = {
      ...existing,
      status: nextStatus,
      verificationStatus,
      verificationReport: report,
      errorMessage: null,
      updatedAt: new Date().toISOString(),
    };
    db.sections[sectionId] = updated;
    this.persist(db);
    this.syncEngine?.upsertChapterSectionRecord(updated, true);
    return updated;
  }

  /**
   * Imports a cloud-synced section record (e.g. from Firestore) if missing or newer locally.
   */
  public hydrateSectionFromCloudIfNewer(incoming: ChapterSectionRecord): ChapterSectionRecord {
    const db = this.load();
    if (!incoming?.id?.startsWith('v3__')) {
      return incoming;
    }
    const existing = db.sections[incoming.id];
    if (existing && existing.content.trim().length > 0) {
      const existingHasAscii = containsAsciiDiagram(existing.content);
      const incomingHasAscii = containsAsciiDiagram(incoming.content);

      // Never downgrade clean SVG content back to legacy ASCII art
      if (!existingHasAscii && incomingHasAscii) {
        return existing;
      }

      // Always allow clean SVG content to upgrade legacy ASCII art
      const isAsciiToSvgUpgrade = existingHasAscii && !incomingHasAscii;
      if (
        !isAsciiToSvgUpgrade &&
        (existing.status === 'VERIFIED' || existing.version >= incoming.version)
      ) {
        return existing;
      }
    }
    db.sections[incoming.id] = {
      ...incoming,
      schemaVersion: SUBJECTS_DB_SCHEMA_VERSION,
    };
    this.persist(db);
    this.syncEngine?.upsertChapterSectionRecord(db.sections[incoming.id], false);
    return db.sections[incoming.id];
  }

  public listSavedSections(filter?: {
    boardId?: BoardId;
    classId?: string;
    sinceUpdatedAt?: string;
    limit?: number;
  }): ChapterSectionRecord[] {
    const db = this.load();
    const sinceMs = filter?.sinceUpdatedAt ? Date.parse(filter.sinceUpdatedAt) : NaN;
    const out: ChapterSectionRecord[] = [];
    for (const rec of Object.values(db.sections)) {
      if (!rec || !isMeaningfulV3SectionContent(rec.content)) continue;
      if (rec.status !== 'SAVED' && rec.status !== 'VERIFIED' && rec.status !== 'NEEDS_REVIEW') {
        continue;
      }
      if (filter?.boardId && rec.boardId !== filter.boardId) continue;
      if (filter?.classId && rec.classId !== filter.classId) continue;
      if (Number.isFinite(sinceMs) && rec.updatedAt) {
        const recMs = Date.parse(rec.updatedAt);
        if (Number.isFinite(recMs) && recMs <= sinceMs) continue;
      }
      out.push(rec);
    }
    out.sort((a, b) => Date.parse(b.updatedAt || '0') - Date.parse(a.updatedAt || '0'));
    if (filter?.limit && filter.limit > 0) {
      return out.slice(0, filter.limit);
    }
    return out;
  }

  private compactV3SectionContent(content: string): string {
    const startMarker = '<!-- SQ_SCHEMA_V3_JSON:';
    const endMarker = ':SQ_SCHEMA_V3_END -->';
    const a = content.indexOf(startMarker);
    const b = content.indexOf(endMarker);
    if (a >= 0 && b > a) {
      return content.slice(a, b + endMarker.length);
    }
    return content;
  }

  /**
   * Exports all saved/verified global curriculum sections into public/subjects-seed.json
   * (stripped of redundant V3 Markdown tails). Never writes a sibling .json.gz file inside
   * public/ because Android's :app:mergeReleaseAssets treats foo.json and foo.json.gz as
   * duplicate resources; HTTP gzip compression is handled dynamically by Express instead.
   */
  public exportPublicSeedSnapshot(outputPath?: string): { count: number; filePath: string } {
    const targetPath = outputPath
      ? path.resolve(outputPath)
      : path.resolve(process.cwd(), 'public', 'subjects-seed.json');
    const staleGzPath = `${targetPath}.gz`;
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    // Remove any stale sibling .gz file so Android AssetMerger never sees a duplicate resource
    if (fs.existsSync(staleGzPath)) {
      try {
        fs.unlinkSync(staleGzPath);
      } catch {
        // Non-fatal
      }
    }
    const sections = this.listSavedSections().map((rec) => ({
      ...rec,
      content: this.compactV3SectionContent(rec.content || ''),
      versionHistory: [],
    }));

    // When exporting to the default public/subjects-seed.json, avoid redundant disk writes if unchanged
    if (!outputPath && fs.existsSync(targetPath)) {
      try {
        const existingRaw = fs.readFileSync(targetPath, 'utf-8');
        const existingParsed = JSON.parse(existingRaw) as {
          version?: number;
          schemaVersion?: number;
          totalSections?: number;
          sections?: ChapterSectionRecord[];
        };
        const existingSchemaVersion = Number(
          existingParsed.schemaVersion ?? existingParsed.version ?? 1
        );
        const existingCount = Array.isArray(existingParsed.sections)
          ? existingParsed.sections.length
          : Number(existingParsed.totalSections) || 0;
        if (
          existingSchemaVersion >= SUBJECTS_DB_SCHEMA_VERSION &&
          sections.length === 0 &&
          existingCount > 0
        ) {
          return { count: existingCount, filePath: targetPath };
        }
        const latestNewUpdatedAt = sections[0]?.updatedAt || '';
        const latestExistingUpdatedAt = Array.isArray(existingParsed.sections)
          ? existingParsed.sections[0]?.updatedAt || ''
          : '';
        const existingHasBloatedOrEmpty =
          Array.isArray(existingParsed.sections) &&
          existingParsed.sections.some(
            (s) =>
              (s.content?.length || 0) > 650_000 ||
              !isMeaningfulV3SectionContent(s.content)
          );
        if (
          !existingHasBloatedOrEmpty &&
          existingSchemaVersion >= SUBJECTS_DB_SCHEMA_VERSION &&
          existingCount === sections.length &&
          latestNewUpdatedAt === latestExistingUpdatedAt
        ) {
          return { count: sections.length, filePath: targetPath };
        }
      } catch {
        // Proceed with fresh export if existing seed could not be parsed
      }
    }

    const payload = {
      version: SUBJECTS_DB_SCHEMA_VERSION,
      schemaVersion: SUBJECTS_DB_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      totalSections: sections.length,
      sections,
    };
    const serialized = JSON.stringify(payload);
    const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, serialized, 'utf-8');
    fs.renameSync(tmpPath, targetPath);

    return { count: sections.length, filePath: targetPath };
  }

  /**
   * Exports both public/subjects-seed.json (Android/web offline seed, NO .gz sibling)
   * and server/data/subjects_v3_seed.json (tracked repo delta-sync snapshot).
   */
  public exportAllSeedSnapshots(): {
    publicSeedCount: number;
    publicSeedPath: string;
    repoSeedChapters: number;
    repoSeedSections: number;
    repoSeedPath: string | null;
  } {
    const publicRes = this.exportPublicSeedSnapshot();
    let repoSeedChapters = 0;
    let repoSeedSections = 0;
    let repoSeedPath: string | null = null;
    if (this.syncEngine) {
      const savedSections = this.listSavedSections();
      this.syncEngine.importSectionRecords(savedSections, false);
      const repoRes = this.syncEngine.saveSeedNow();
      repoSeedChapters = repoRes.chapterCount;
      repoSeedSections = repoRes.sectionCount;
      repoSeedPath = repoRes.filePath;
    }
    return {
      publicSeedCount: publicRes.count,
      publicSeedPath: publicRes.filePath,
      repoSeedChapters,
      repoSeedSections,
      repoSeedPath,
    };
  }

  public getStorageStats(): {
    totalSavedSections: number;
    totalVerifiedSections: number;
    totalChapterBriefs: number;
    dbSizeBytes: number;
    updatedAt: string;
  } {
    const db = this.load();
    let totalSavedSections = 0;
    let totalVerifiedSections = 0;
    for (const rec of Object.values(db.sections)) {
      if (rec.content && rec.content.trim().length > 0) {
        totalSavedSections += 1;
      }
      if (rec.status === 'VERIFIED') {
        totalVerifiedSections += 1;
      }
    }
    let dbSizeBytes = 0;
    try {
      dbSizeBytes = fs.statSync(this.dbFilePath).size;
    } catch {
      dbSizeBytes = 0;
    }
    return {
      totalSavedSections,
      totalVerifiedSections,
      totalChapterBriefs: Object.keys(db.chapterBriefs).length,
      dbSizeBytes,
      updatedAt: db.updatedAt,
    };
  }
}

export const subjectsStore = new SubjectsContentStore();
