import fs from 'node:fs';
import path from 'node:path';
import {
  buildChapterRecordKey,
  buildSectionRecordId,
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
  SubjectsPreference,
} from '../src/types.ts';
import { containsAsciiDiagram } from '../src/utils/svgDiagramUtils.ts';
import { auditAndCleanChapterMarkdown } from './chapterContentQualityGuard.ts';

const SUBJECTS_DB_SCHEMA_VERSION = 1;
const MAX_VERSION_HISTORY = 5;

const DEFAULT_DATA_DIR = process.env.STUDYQUIZ_DATA_DIR?.trim()
  ? path.resolve(process.env.STUDYQUIZ_DATA_DIR.trim())
  : path.resolve(process.cwd(), 'data');

export interface SubjectsDatabaseFile {
  version: number;
  updatedAt: string;
  chapterBriefs: Record<string, ChapterSyllabusBrief>;
  sections: Record<string, ChapterSectionRecord>;
  userPreferences: Record<string, SubjectsPreference>;
}

function createEmptyDb(): SubjectsDatabaseFile {
  return {
    version: SUBJECTS_DB_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    chapterBriefs: {},
    sections: {},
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
  private cache: SubjectsDatabaseFile | null = null;

  constructor(
    dataDir: string = DEFAULT_DATA_DIR,
    fileName = 'subjects-content.db.json',
    seedFilePath: string | null = path.resolve(process.cwd(), 'public', 'subjects-seed.json')
  ) {
    this.dbFilePath = path.resolve(dataDir, fileName);
    this.seedFilePath = seedFilePath ? path.resolve(seedFilePath) : null;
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

  private upgradeQualityOfStoredSections(db: SubjectsDatabaseFile): boolean {
    let dirty = false;
    for (const [id, rec] of Object.entries(db.sections)) {
      if (rec?.content && typeof rec.content === 'string' && rec.content.trim().length > 0) {
        const audited = auditAndCleanChapterMarkdown(rec.content);
        if (audited.cleanedMarkdown && audited.cleanedMarkdown !== rec.content) {
          db.sections[id] = {
            ...rec,
            content: audited.cleanedMarkdown,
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
      this.hydrateFromPublicSeedIfPresent(this.cache);
      this.persist(this.cache);
      return this.cache;
    }

    try {
      const raw = fs.readFileSync(this.dbFilePath, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<SubjectsDatabaseFile>;
      const hydrated: SubjectsDatabaseFile = {
        version: typeof parsed.version === 'number' ? parsed.version : SUBJECTS_DB_SCHEMA_VERSION,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
        chapterBriefs:
          parsed.chapterBriefs && typeof parsed.chapterBriefs === 'object'
            ? parsed.chapterBriefs
            : {},
        sections:
          parsed.sections && typeof parsed.sections === 'object' ? parsed.sections : {},
        userPreferences:
          parsed.userPreferences && typeof parsed.userPreferences === 'object'
            ? parsed.userPreferences
            : {},
      };
      const seedMerged = this.hydrateFromPublicSeedIfPresent(hydrated);
      const recovered = this.recoverStaleInFlightStates(hydrated);
      const upgraded = this.upgradeQualityOfStoredSections(hydrated);
      this.cache = hydrated;
      if (recovered || seedMerged || upgraded) {
        this.persist(hydrated);
      }
      return this.cache;
    } catch {
      this.cache = createEmptyDb();
      this.hydrateFromPublicSeedIfPresent(this.cache);
      this.persist(this.cache);
      return this.cache;
    }
  }

  private hydrateFromPublicSeedIfPresent(db: SubjectsDatabaseFile): boolean {
    try {
      if (!this.seedFilePath || !fs.existsSync(this.seedFilePath)) return false;
      const raw = fs.readFileSync(this.seedFilePath, 'utf-8');
      const parsed = JSON.parse(raw) as { sections?: ChapterSectionRecord[] };
      if (!Array.isArray(parsed.sections) || parsed.sections.length === 0) return false;
      let merged = false;
      for (const sec of parsed.sections) {
        if (!sec?.id || typeof sec.content !== 'string' || sec.content.trim().length < 20) continue;
        const existing = db.sections[sec.id];
        if (!existing || !existing.content || existing.content.trim().length < 20) {
          db.sections[sec.id] = sec;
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
      versionHistory: history.slice(0, MAX_VERSION_HISTORY),
    };

    db.sections[id] = saved;
    this.persist(db);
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
    return updated;
  }

  /**
   * Imports a cloud-synced section record (e.g. from Firestore) if missing or newer locally.
   */
  public hydrateSectionFromCloudIfNewer(incoming: ChapterSectionRecord): ChapterSectionRecord {
    const db = this.load();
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
    db.sections[incoming.id] = incoming;
    this.persist(db);
    return incoming;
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
      if (!rec || !rec.content || rec.content.trim().length < 20) continue;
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

  /**
   * Exports all saved/verified global curriculum sections into public/subjects-seed.json
   * atomically so fresh app installs and offline sessions immediately include generated content.
   */
  public exportPublicSeedSnapshot(outputPath?: string): { count: number; filePath: string } {
    const targetPath = outputPath
      ? path.resolve(outputPath)
      : path.resolve(process.cwd(), 'public', 'subjects-seed.json');
    const dir = path.dirname(targetPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const sections = this.listSavedSections().map((rec) => ({
      ...rec,
      versionHistory: [],
    }));

    // When exporting to the default public/subjects-seed.json, avoid redundant disk writes if unchanged
    if (!outputPath && fs.existsSync(targetPath)) {
      try {
        const existingRaw = fs.readFileSync(targetPath, 'utf-8');
        const existingParsed = JSON.parse(existingRaw) as {
          totalSections?: number;
          sections?: ChapterSectionRecord[];
        };
        const existingCount = Array.isArray(existingParsed.sections)
          ? existingParsed.sections.length
          : Number(existingParsed.totalSections) || 0;
        if (sections.length === 0 && existingCount > 0) {
          return { count: existingCount, filePath: targetPath };
        }
        const latestNewUpdatedAt = sections[0]?.updatedAt || '';
        const latestExistingUpdatedAt = Array.isArray(existingParsed.sections)
          ? existingParsed.sections[0]?.updatedAt || ''
          : '';
        if (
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
      schemaVersion: SUBJECTS_DB_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      totalSections: sections.length,
      sections,
    };
    const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload), 'utf-8');
    fs.renameSync(tmpPath, targetPath);
    return { count: sections.length, filePath: targetPath };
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
