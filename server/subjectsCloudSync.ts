import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { buildChapterRecordKey } from '../src/data/subjectsSyllabus.ts';
import type { ChapterSectionRecord } from '../src/types.ts';
import { isMeaningfulV3SectionContent } from '../src/types/subjectsV3.ts';

export interface ChapterCacheRecord {
  chapterKey: string; // e.g. "v3__class-10__bseb__hindi__root__ch-7" or "BSEB_10_HINDI_ch07"
  board: string;
  className: string;
  subject: string;
  chapterId: string;
  sections: Record<string, any>;
  completedCount: number;
  updatedAt: number;
}

export interface SubjectsManifestChapterSummary {
  key: string;
  chapterKey: string;
  board: string;
  className: string;
  subject: string;
  chapterId: string;
  completedSections: number;
  completedCount: number;
  updatedAt: number;
}

export interface SubjectsSyncManifest {
  versionHash: string;
  totalCompleted: number;
  totalCompletedSections: number;
  boardCounts: Record<string, number>;
  pendingCloudFlushCount: number;
  updatedChapters: SubjectsManifestChapterSummary[];
  chapters: SubjectsManifestChapterSummary[];
}

const DEFAULT_SEED_DIR = path.resolve(process.cwd(), 'server', 'data');
const DEFAULT_SEED_FILE = path.join(DEFAULT_SEED_DIR, 'subjects_v3_seed.json');

export function compactV3SectionPayload(payload: any): any {
  if (!payload || typeof payload !== 'object') return payload;
  if (typeof payload.content !== 'string') return payload;
  const startMarker = '<!-- SQ_SCHEMA_V3_JSON:';
  const endMarker = ':SQ_SCHEMA_V3_END -->';
  const a = payload.content.indexOf(startMarker);
  const b = payload.content.indexOf(endMarker);
  const compactContent =
    a >= 0 && b > a ? payload.content.slice(a, b + endMarker.length) : payload.content;
  if (
    compactContent === payload.content &&
    (!Array.isArray(payload.versionHistory) || payload.versionHistory.length === 0)
  ) {
    return payload;
  }
  return {
    ...payload,
    content: compactContent,
    versionHistory: [],
  };
}

export class SubjectsGlobalSyncEngine {
  private memoryMap = new Map<string, ChapterCacheRecord>();
  private dirtyCloudKeys = new Set<string>();
  private seedSaveTimer: ReturnType<typeof setTimeout> | null = null;
  private cloudFlushTimer: ReturnType<typeof setTimeout> | null = null;
  private firestoreWriter?: (records: ChapterCacheRecord[]) => Promise<string[]>;
  private readonly seedFilePath: string;
  private readonly seedDirPath: string;
  private lastQuotaBackoffMs = 0;

  constructor(
    firestoreWriter?: (records: ChapterCacheRecord[]) => Promise<string[]>,
    seedFilePath: string = DEFAULT_SEED_FILE
  ) {
    this.firestoreWriter = firestoreWriter;
    this.seedFilePath = path.resolve(seedFilePath);
    this.seedDirPath = path.dirname(this.seedFilePath);
    this.loadSeedFromRepo();
  }

  public getSeedFilePath(): string {
    return this.seedFilePath;
  }

  public getLastQuotaBackoffMs(): number {
    return this.lastQuotaBackoffMs;
  }

  private loadSeedFromRepo(): void {
    try {
      if (!fs.existsSync(this.seedFilePath)) return;
      const raw = JSON.parse(fs.readFileSync(this.seedFilePath, 'utf8')) as Record<
        string,
        ChapterCacheRecord
      >;
      if (!raw || typeof raw !== 'object') return;
      for (const [key, rec] of Object.entries(raw)) {
        if (rec && rec.chapterKey && rec.sections && typeof rec.sections === 'object') {
          this.memoryMap.set(key, {
            ...rec,
            completedCount: Object.keys(rec.sections).length,
            updatedAt: Number(rec.updatedAt) || Date.now(),
          });
        }
      }
    } catch (err) {
      console.error('[SubjectsSync] Failed loading repo seed:', err);
    }
  }

  public upsertSection(
    meta: { chapterKey: string; board: string; className: string; subject: string; chapterId: string },
    sectionId: string,
    sectionPayload: any,
    markDirtyForCloud = true
  ): void {
    const existing = this.memoryMap.get(meta.chapterKey) || {
      ...meta,
      sections: {},
      completedCount: 0,
      updatedAt: Date.now(),
    };

    const compacted = compactV3SectionPayload(sectionPayload);
    const parsedTs =
      typeof compacted?.updatedAt === 'string'
        ? Date.parse(compacted.updatedAt)
        : Number(compacted?.updatedAt);
    const nextUpdatedAt = Number.isFinite(parsedTs) && parsedTs > 0 ? Math.max(existing.updatedAt, parsedTs) : Date.now();

    existing.sections[sectionId] = compacted;
    existing.completedCount = Object.keys(existing.sections).length;
    existing.updatedAt = nextUpdatedAt;
    this.memoryMap.set(meta.chapterKey, existing);

    this.scheduleSeedSave();
    if (markDirtyForCloud) {
      this.dirtyCloudKeys.add(meta.chapterKey);
      this.scheduleCloudFlush(15000); // Batch writes every 15s to protect Firestore quota
    }
  }

  public upsertChapterSectionRecord(
    rec: ChapterSectionRecord,
    markDirtyForCloud = true
  ): void {
    if (!rec?.id?.startsWith('v3__')) return;
    if (!isMeaningfulV3SectionContent(rec.content)) return;
    if (rec.status !== 'SAVED' && rec.status !== 'VERIFIED' && rec.status !== 'NEEDS_REVIEW') {
      return;
    }

    const chapterKey = buildChapterRecordKey({
      classId: rec.classId,
      boardId: rec.boardId,
      subjectId: rec.subjectId,
      partId: rec.partId,
      chapterId: rec.chapterId,
    });

    this.upsertSection(
      {
        chapterKey,
        board: rec.boardId,
        className: rec.classId,
        subject: rec.subjectId,
        chapterId: rec.chapterId,
      },
      rec.sectionType,
      rec,
      markDirtyForCloud
    );
  }

  public importHydratedRecords(
    records: ChapterCacheRecord[],
    markMissingForCloud = false
  ): number {
    let importedCount = 0;
    for (const rec of records) {
      if (!rec?.chapterKey) continue;
      const cur = this.memoryMap.get(rec.chapterKey);
      const nextSections: Record<string, any> = {};
      for (const [secKey, secVal] of Object.entries(rec.sections || {})) {
        nextSections[secKey] = compactV3SectionPayload(secVal);
      }
      const nextCount = Object.keys(nextSections).length;
      if (
        !cur ||
        nextCount > cur.completedCount ||
        rec.updatedAt > cur.updatedAt
      ) {
        const mergedSections = { ...(cur?.sections || {}), ...nextSections };
        this.memoryMap.set(rec.chapterKey, {
          ...rec,
          sections: mergedSections,
          completedCount: Object.keys(mergedSections).length,
          updatedAt: Math.max(cur?.updatedAt || 0, Number(rec.updatedAt) || Date.now()),
        });
        importedCount += 1;
        if (markMissingForCloud) {
          this.dirtyCloudKeys.add(rec.chapterKey);
        }
      }
    }
    if (importedCount > 0) {
      this.scheduleSeedSave();
    }
    if (markMissingForCloud && this.dirtyCloudKeys.size > 0) {
      this.scheduleCloudFlush(5000);
    }
    return importedCount;
  }

  public importSectionRecords(
    records: ChapterSectionRecord[],
    markMissingForCloud = false
  ): number {
    const grouped = new Map<string, ChapterCacheRecord>();
    for (const rec of records) {
      if (!rec?.id?.startsWith('v3__')) continue;
      if (!isMeaningfulV3SectionContent(rec.content)) continue;
      if (rec.status !== 'SAVED' && rec.status !== 'VERIFIED' && rec.status !== 'NEEDS_REVIEW') {
        continue;
      }
      const chapterKey = buildChapterRecordKey({
        classId: rec.classId,
        boardId: rec.boardId,
        subjectId: rec.subjectId,
        partId: rec.partId,
        chapterId: rec.chapterId,
      });
      const parsedTs = Date.parse(rec.updatedAt || '');
      const updatedAt = Number.isFinite(parsedTs) && parsedTs > 0 ? parsedTs : Date.now();
      const existing = grouped.get(chapterKey) || {
        chapterKey,
        board: rec.boardId,
        className: rec.classId,
        subject: rec.subjectId,
        chapterId: rec.chapterId,
        sections: {},
        completedCount: 0,
        updatedAt,
      };
      existing.sections[rec.sectionType] = compactV3SectionPayload(rec);
      existing.completedCount = Object.keys(existing.sections).length;
      existing.updatedAt = Math.max(existing.updatedAt, updatedAt);
      grouped.set(chapterKey, existing);
    }
    return this.importHydratedRecords(Array.from(grouped.values()), markMissingForCloud);
  }

  public saveSeedNow(): { chapterCount: number; sectionCount: number; filePath: string } {
    if (this.seedSaveTimer) {
      clearTimeout(this.seedSaveTimer);
      this.seedSaveTimer = null;
    }
    if (!fs.existsSync(this.seedDirPath)) {
      fs.mkdirSync(this.seedDirPath, { recursive: true });
    }
    const obj: Record<string, ChapterCacheRecord> = {};
    let sectionCount = 0;
    for (const [k, v] of this.memoryMap.entries()) {
      obj[k] = v;
      sectionCount += v.completedCount;
    }
    const tmpPath = `${this.seedFilePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(obj), 'utf8');
    fs.renameSync(tmpPath, this.seedFilePath);
    return {
      chapterCount: this.memoryMap.size,
      sectionCount,
      filePath: this.seedFilePath,
    };
  }

  private scheduleSeedSave(): void {
    if (this.seedSaveTimer) return;
    this.seedSaveTimer = setTimeout(() => {
      this.seedSaveTimer = null;
      try {
        this.saveSeedNow();
      } catch (err) {
        console.error('[SubjectsSync] Repo seed write error:', err);
      }
    }, 2500);
    if (typeof this.seedSaveTimer.unref === 'function') {
      this.seedSaveTimer.unref();
    }
  }

  private scheduleCloudFlush(delayMs: number): void {
    if (!this.firestoreWriter || this.cloudFlushTimer) return;
    this.cloudFlushTimer = setTimeout(async () => {
      this.cloudFlushTimer = null;
      await this.flushCloudBatchNow();
    }, delayMs);
    if (typeof this.cloudFlushTimer.unref === 'function') {
      this.cloudFlushTimer.unref();
    }
  }

  public async flushCloudBatchNow(): Promise<{ flushed: number; remaining: number }> {
    if (!this.firestoreWriter || this.dirtyCloudKeys.size === 0) {
      return { flushed: 0, remaining: this.dirtyCloudKeys.size };
    }

    // Flush max 20 chapters per batch; retry automatically later if quota exhausted
    const keysToFlush = Array.from(this.dirtyCloudKeys).slice(0, 20);
    const batchRecords = keysToFlush
      .map((k) => this.memoryMap.get(k))
      .filter((r): r is ChapterCacheRecord => Boolean(r));

    try {
      const succeededKeys = await this.firestoreWriter(batchRecords);
      for (const k of succeededKeys) this.dirtyCloudKeys.delete(k);
      this.lastQuotaBackoffMs = 0;
      if (this.dirtyCloudKeys.size > 0) {
        this.scheduleCloudFlush(10000);
      }
      return { flushed: succeededKeys.length, remaining: this.dirtyCloudKeys.size };
    } catch (err: any) {
      // Back off 5 minutes on RESOURCE_EXHAUSTED so server stays healthy and retries automatically
      const isQuota = /RESOURCE_EXHAUSTED|quota/i.test(String(err?.message || err));
      const nextDelay = isQuota ? 300000 : 30000;
      this.lastQuotaBackoffMs = nextDelay;
      this.scheduleCloudFlush(nextDelay);
      return { flushed: 0, remaining: this.dirtyCloudKeys.size };
    }
  }

  public getManifest(): SubjectsSyncManifest {
    const chapters = Array.from(this.memoryMap.values()).sort((a, b) =>
      a.chapterKey.localeCompare(b.chapterKey)
    );
    const totalCompletedSections = chapters.reduce((acc, c) => acc + c.completedCount, 0);
    const boardCounts: Record<string, number> = {};
    const summaries: SubjectsManifestChapterSummary[] = chapters.map((c) => {
      const boardKey = c.board || 'unknown';
      boardCounts[boardKey] = (boardCounts[boardKey] || 0) + c.completedCount;
      return {
        key: c.chapterKey,
        chapterKey: c.chapterKey,
        board: c.board,
        className: c.className,
        subject: c.subject,
        chapterId: c.chapterId,
        completedSections: c.completedCount,
        completedCount: c.completedCount,
        updatedAt: c.updatedAt,
      };
    });

    const hashSeed = summaries
      .map((s) => `${s.chapterKey}:${s.completedCount}:${s.updatedAt}`)
      .join('|');
    const versionHash = crypto
      .createHash('sha1')
      .update(hashSeed)
      .digest('hex')
      .slice(0, 16);

    return {
      versionHash,
      totalCompleted: totalCompletedSections,
      totalCompletedSections,
      boardCounts,
      pendingCloudFlushCount: this.dirtyCloudKeys.size,
      updatedChapters: summaries,
      chapters: summaries,
    };
  }

  public getChaptersByKeys(keys: string[]): ChapterCacheRecord[] {
    const uniqueKeys = Array.from(new Set(keys.filter((k) => typeof k === 'string' && k.trim())));
    return uniqueKeys
      .map((k) => this.memoryMap.get(k))
      .filter((r): r is ChapterCacheRecord => Boolean(r));
  }

  public getSectionsByChapterKeys(keys: string[]): ChapterSectionRecord[] {
    const chapters = this.getChaptersByKeys(keys);
    const out: ChapterSectionRecord[] = [];
    for (const ch of chapters) {
      for (const sec of Object.values(ch.sections || {})) {
        if (sec && typeof sec === 'object' && typeof sec.id === 'string' && sec.id.startsWith('v3__')) {
          out.push(sec as ChapterSectionRecord);
        }
      }
    }
    return out;
  }

  public getAllSectionRecords(): ChapterSectionRecord[] {
    const out: ChapterSectionRecord[] = [];
    for (const ch of this.memoryMap.values()) {
      for (const sec of Object.values(ch.sections || {})) {
        if (sec && typeof sec === 'object' && typeof sec.id === 'string' && sec.id.startsWith('v3__')) {
          out.push(sec as ChapterSectionRecord);
        }
      }
    }
    return out;
  }

  public dispose(): void {
    if (this.seedSaveTimer) {
      clearTimeout(this.seedSaveTimer);
      this.seedSaveTimer = null;
    }
    if (this.cloudFlushTimer) {
      clearTimeout(this.cloudFlushTimer);
      this.cloudFlushTimer = null;
    }
  }
}

export const subjectsGlobalSyncEngine = new SubjectsGlobalSyncEngine();
