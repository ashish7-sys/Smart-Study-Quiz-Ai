import fs from 'node:fs';
import path from 'node:path';
import {
  buildSectionRecordId,
  getSubjectsForClassAndBoard,
  LEARNING_SECTION_META,
  LEARNING_SECTIONS_ORDER,
  PRIORITY_GENERATION_SEQUENCE,
} from '../src/data/subjectsSyllabus.ts';
import type {
  BoardId,
  LearningSectionType,
  SubjectsAutopilotDailyBudget,
} from '../src/types.ts';
import {
  computeNextPacificMidnightMs,
  getPacificDayKey,
} from '../src/utils/firestoreQuotaGuard.ts';
import {
  AllModelsCoolingDownError,
  generateAndSaveChapterSection,
  getModelFallbackHealth,
  hasInteractiveGenerationActive,
} from './subjectsAi.ts';
import { containsAsciiDiagram } from '../src/utils/svgDiagramUtils.ts';
import { isMeaningfulV3SectionContent } from '../src/types/subjectsV3.ts';
import { subjectsStore } from './subjectsStore.ts';

export interface AutopilotQueueItem {
  classId: string;
  classLabel: string;
  boardId: BoardId;
  subjectId: string;
  subjectName: string;
  partId: string | null;
  partName: string | null;
  chapterId: string;
  chapterNumber: number;
  chapterName: string;
  sectionType: LearningSectionType;
  sectionTitle: string;
  sectionId: string;
}

export interface SubjectsAutopilotStatus {
  enabled: boolean;
  state:
    | 'idle'
    | 'running'
    | 'cooling_down'
    | 'limit_reached'
    | 'error_paused'
    | 'completed'
    | 'paused'
    | 'no_api_key';
  priorityBoardId: BoardId;
  priorityClassId: string;
  totalQueuedSections: number;
  completedSections: number;
  verifiedSections: number;
  remainingSections: number;
  completionPercent: number;
  priorityBoardTotal: number;
  priorityBoardCompleted: number;
  priorityBoardPercent: number;
  currentTask: {
    boardId: BoardId;
    classLabel: string;
    subjectName: string;
    partName: string | null;
    chapterNumber: number;
    chapterName: string;
    sectionTitle: string;
    sectionType: LearningSectionType;
  } | null;
  lastCompletedTask: {
    chapterName: string;
    sectionTitle: string;
    modelLabel: string;
    savedAt: string;
  } | null;
  cooldownUntil: string | null;
  lastMessage: string;
  seedExportedCount: number;
  seedExportedAt: string | null;
  dailyBudget: SubjectsAutopilotDailyBudget;
  modelsHealth: ReturnType<typeof getModelFallbackHealth>;
}

const DAILY_FULL_CHAPTER_LIMIT = Math.max(
  4,
  Number(process.env.SUBJECTS_DAILY_CHAPTER_LIMIT || 50) || 50
);
const DAILY_FULL_REQUEST_LIMIT = Math.max(
  10,
  Number(process.env.SUBJECTS_DAILY_REQUEST_LIMIT || 160) || 160
);
// Stop background autopilot at 50% of daily limit so the other 50% is ALWAYS reserved
// for interactive quizzes, Smartboard, chat, and normal Firestore operations.
const HALF_DAILY_CHAPTER_LIMIT = Math.max(2, Math.floor(DAILY_FULL_CHAPTER_LIMIT / 2));
const HALF_DAILY_REQUEST_LIMIT = Math.max(4, Math.floor(DAILY_FULL_REQUEST_LIMIT / 2));

interface PersistedDailyBudgetFile {
  dayKey: string;
  usedChapters: number;
  usedRequests: number;
}

export const PRIORITY_QUEUE_PLAN: Array<{ classId: string; classLabel: string; boardId: BoardId }> =
  PRIORITY_GENERATION_SEQUENCE.map((item) => ({
    classId: item.classId,
    classLabel: item.classLabel,
    boardId: item.boardId,
  }));

export function buildGlobalAutopilotQueue(): AutopilotQueueItem[] {
  const items: AutopilotQueueItem[] = [];
  for (const plan of PRIORITY_QUEUE_PLAN) {
    const subjects = getSubjectsForClassAndBoard(plan.classId, plan.boardId, plan.classLabel);
    for (const subj of subjects) {
      const groups =
        subj.hasParts && subj.parts
          ? subj.parts.map((p) => ({
              partId: p.id,
              partName: p.displayName,
              chapters: p.chapters,
            }))
          : [{ partId: null, partName: null, chapters: subj.chapters ?? [] }];

      for (const group of groups) {
        for (const ch of group.chapters) {
          for (const sectionType of LEARNING_SECTIONS_ORDER) {
            const sectionId = buildSectionRecordId({
              classId: plan.classId,
              boardId: plan.boardId,
              subjectId: subj.id,
              partId: group.partId,
              chapterId: ch.id,
              sectionType,
            });
            items.push({
              classId: plan.classId,
              classLabel: plan.classLabel,
              boardId: plan.boardId,
              subjectId: subj.id,
              subjectName: subj.displayName,
              partId: group.partId,
              partName: group.partName,
              chapterId: ch.id,
              chapterNumber: ch.chapterNumber,
              chapterName: ch.name,
              sectionType,
              sectionTitle: LEARNING_SECTION_META[sectionType].title,
              sectionId,
            });
          }
        }
      }
    }
  }
  return items;
}

class SubjectsAutonomousGenerator {
  private readonly queue: AutopilotQueueItem[] = buildGlobalAutopilotQueue();
  private readonly budgetFilePath = path.resolve(
    process.cwd(),
    'data',
    'autopilot-daily-budget.json'
  );
  private running = false;
  private paused = false;
  private state: SubjectsAutopilotStatus['state'] = 'idle';
  private currentTask: SubjectsAutopilotStatus['currentTask'] = null;
  private lastCompletedTask: SubjectsAutopilotStatus['lastCompletedTask'] = null;
  private cooldownUntil: string | null = null;
  private lastMessage = 'Ready to generate & sync syllabus chapters within 50% daily budget.';
  private seedExportedCount = 0;
  private seedExportedAt: string | null = null;
  private seedExportTimer: NodeJS.Timeout | null = null;
  private readonly asciiUpgradedIds = new Set<string>();
  private consecutiveErrors = 0;
  private consecutiveQuotaCooldowns = 0;
  private dailyUsage: PersistedDailyBudgetFile = {
    dayKey: getPacificDayKey(),
    usedChapters: 0,
    usedRequests: 0,
  };

  constructor() {
    this.loadDailyUsage();
  }

  private loadDailyUsage(): void {
    const today = getPacificDayKey();
    try {
      if (fs.existsSync(this.budgetFilePath)) {
        const parsed = JSON.parse(
          fs.readFileSync(this.budgetFilePath, 'utf-8')
        ) as Partial<PersistedDailyBudgetFile>;
        if (parsed && parsed.dayKey === today) {
          this.dailyUsage = {
            dayKey: today,
            usedChapters: Math.max(0, Number(parsed.usedChapters) || 0),
            usedRequests: Math.max(0, Number(parsed.usedRequests) || 0),
          };
          return;
        }
      }
    } catch {
      // Ignore corrupt/missing budget file and reset cleanly for today
    }
    this.dailyUsage = {
      dayKey: today,
      usedChapters: 0,
      usedRequests: 0,
    };
  }

  private persistDailyUsage(): void {
    try {
      const dir = path.dirname(this.budgetFilePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const tmp = `${this.budgetFilePath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.dailyUsage), 'utf-8');
      fs.renameSync(tmp, this.budgetFilePath);
    } catch {
      // Non-fatal if container filesystem is read-only
    }
  }

  private ensureTodayBudgetFresh(): void {
    const today = getPacificDayKey();
    if (this.dailyUsage.dayKey !== today) {
      this.dailyUsage = {
        dayKey: today,
        usedChapters: 0,
        usedRequests: 0,
      };
      this.consecutiveQuotaCooldowns = 0;
      this.persistDailyUsage();
    }
  }

  private isHalfDailyLimitReached(): boolean {
    this.ensureTodayBudgetFresh();
    return (
      this.dailyUsage.usedChapters >= HALF_DAILY_CHAPTER_LIMIT ||
      this.dailyUsage.usedRequests >= HALF_DAILY_REQUEST_LIMIT
    );
  }

  private getDailyBudgetSnapshot(): SubjectsAutopilotDailyBudget {
    this.ensureTodayBudgetFresh();
    return {
      dayKey: this.dailyUsage.dayKey,
      usedChapters: this.dailyUsage.usedChapters,
      halfLimitChapters: HALF_DAILY_CHAPTER_LIMIT,
      usedRequests: this.dailyUsage.usedRequests,
      halfLimitRequests: HALF_DAILY_REQUEST_LIMIT,
      nextRefreshAt: new Date(computeNextPacificMidnightMs()).toISOString(),
    };
  }

  public scheduleSeedExport(): void {
    if (this.seedExportTimer) return;
    this.seedExportTimer = setTimeout(() => {
      this.seedExportTimer = null;
      this.exportSeedNow();
    }, 2500);
  }

  public exportSeedNow(): { count: number; filePath: string } {
    try {
      const res = subjectsStore.exportPublicSeedSnapshot();
      this.seedExportedCount = res.count;
      this.seedExportedAt = new Date().toISOString();
      return res;
    } catch {
      return { count: this.seedExportedCount, filePath: '' };
    }
  }

  private async sleepInterruptible(ms: number): Promise<void> {
    const end = Date.now() + ms;
    while (!this.paused && Date.now() < end) {
      const chunk = Math.min(1500, end - Date.now());
      if (chunk > 0) {
        await new Promise((resolve) => setTimeout(resolve, chunk));
      }
    }
  }

  private isSectionAlreadyComplete(sectionId: string): boolean {
    const rec = subjectsStore.getSectionById(sectionId);
    if (!rec || !isMeaningfulV3SectionContent(rec.content)) return false;
    const isSaved =
      rec.status === 'SAVED' || rec.status === 'VERIFIED' || rec.status === 'NEEDS_REVIEW';
    if (!isSaved) return false;
    // Gently re-queue legacy ASCII-art sections ONCE for inline SVG upgrade
    if (containsAsciiDiagram(rec.content) && !this.asciiUpgradedIds.has(sectionId)) {
      return false;
    }
    return true;
  }

  public ensureRunning(): void {
    if (!this.paused && !this.running) {
      const hasRemaining = this.queue.some((item) => !this.isSectionAlreadyComplete(item.sectionId));
      if (hasRemaining) {
        this.start();
      }
    }
  }

  public start(): void {
    this.paused = false;
    if (this.running) return;
    if (!process.env.GEMINI_API_KEY?.trim()) {
      this.state = 'no_api_key';
      this.lastMessage = 'Error when generating • paused: GEMINI_API_KEY is not configured.';
      return;
    }

    this.running = true;
    if (this.isHalfDailyLimitReached()) {
      this.state = 'limit_reached';
      this.cooldownUntil = new Date(computeNextPacificMidnightMs()).toISOString();
      this.lastMessage = `Half daily limit used (${this.dailyUsage.usedChapters}/${HALF_DAILY_CHAPTER_LIMIT} chapters · 50% reserved for normal app use). Waiting for daily limit to refresh.`;
    } else {
      this.state = 'running';
      this.lastMessage = 'Starting chapter generation within 50% daily budget...';
    }

    void this.loop();
  }

  public pause(): void {
    this.paused = true;
    this.state = 'paused';
    this.currentTask = null;
    this.cooldownUntil = null;
    this.lastMessage = 'Autonomous generator paused.';
  }

  private async loop(): Promise<void> {
    try {
      // Export any already-saved content to seed snapshot on startup
      this.exportSeedNow();

      while (!this.paused) {
        // Yield politely if a user just clicked Generate interactively so their chapter finishes first
        if (hasInteractiveGenerationActive()) {
          await this.sleepInterruptible(1500);
          continue;
        }

        // Enforce 50% daily budget cap: stop making background AI requests once half daily budget
        // is used, wait cleanly until midnight Pacific, then resume automatically next day.
        if (this.isHalfDailyLimitReached()) {
          const nextResetMs = computeNextPacificMidnightMs();
          this.state = 'limit_reached';
          this.currentTask = null;
          this.cooldownUntil = new Date(nextResetMs).toISOString();
          this.lastMessage = `50% daily generation budget used (${this.dailyUsage.usedChapters}/${HALF_DAILY_CHAPTER_LIMIT} chapters, ${this.dailyUsage.usedRequests}/${HALF_DAILY_REQUEST_LIMIT} requests) — reserving 50% for normal app usage. Auto-resumes on daily refresh.`;
          // Poll every 60s without issuing ANY AI requests until the new Pacific day begins
          await this.sleepInterruptible(60_000);
          continue;
        }

        // Find the next ungenerated section in exact 5-track priority order:
        // 1. Class 10th BSEB (Hindi + [ENG]) -> 2. CLASS 11 JEE -> 3. CLASS 11 JEE ADVANCE -> 4. CLASS 12TH JEE -> 5. CLASS 12TH JEE ADVANCE
        const nextItem = this.queue.find((item) => !this.isSectionAlreadyComplete(item.sectionId));
        if (!nextItem) {
          this.state = 'completed';
          this.currentTask = null;
          this.cooldownUntil = null;
          this.lastMessage =
            'All 5 priority tracks (Class 10th BSEB + Class 11/12 JEE & JEE Advance) are 100% generated and synced!';
          this.exportSeedNow();
          break;
        }

        this.state = 'running';
        this.cooldownUntil = null;
        this.currentTask = {
          boardId: nextItem.boardId,
          classLabel: nextItem.classLabel,
          subjectName: nextItem.subjectName,
          partName: nextItem.partName,
          chapterNumber: nextItem.chapterNumber,
          chapterName: nextItem.chapterName,
          sectionTitle: nextItem.sectionTitle,
          sectionType: nextItem.sectionType,
        };
        const existingRec = subjectsStore.getSectionById(nextItem.sectionId);
        const needsAsciiUpgrade = Boolean(
          existingRec?.content &&
            containsAsciiDiagram(existingRec.content) &&
            !this.asciiUpgradedIds.has(nextItem.sectionId)
        );
        if (needsAsciiUpgrade) {
          // Guard before calling AI so a section is upgraded at most once (zero infinite loops)
          this.asciiUpgradedIds.add(nextItem.sectionId);
        }

        const trackModeTag =
          nextItem.classId === 'class-10' ? 'Hindi + [ENG]' : 'Bilingual Hindi + English IIT-JEE';
        this.lastMessage = `${needsAsciiUpgrade ? 'Upgrading SVG diagram in' : 'Generating'} ${nextItem.classLabel} (${trackModeTag}) · ${nextItem.subjectName} Ch ${nextItem.chapterNumber}: ${nextItem.chapterName}`;

        this.ensureTodayBudgetFresh();
        this.dailyUsage.usedRequests += 1;
        this.persistDailyUsage();

        try {
          // Run generation + save atomically; V3 pipeline generates all 7 sections of the chapter at once!
          const saved = await generateAndSaveChapterSection({
            classId: nextItem.classId,
            classLabel: nextItem.classLabel,
            boardId: nextItem.boardId,
            subjectId: nextItem.subjectId,
            partId: nextItem.partId,
            chapterId: nextItem.chapterId,
            sectionType: nextItem.sectionType,
            forceRegenerate: needsAsciiUpgrade,
            skipVerification: true,
            rethrowCooldown: true,
          });

          this.consecutiveErrors = 0;
          this.consecutiveQuotaCooldowns = 0;

          if (saved.content && saved.content.trim().length >= 40) {
            this.dailyUsage.usedChapters += 1;
            this.persistDailyUsage();
            this.lastCompletedTask = {
              chapterName: `${nextItem.classLabel} · ${nextItem.chapterName}`,
              sectionTitle: 'Full 7-Section Chapter V3',
              modelLabel: saved.modelLabel || saved.modelUsed || 'StudyQuiz Multi-Model Pool',
              savedAt: saved.updatedAt || new Date().toISOString(),
            };
            this.exportSeedNow();
          }

          // Gentle pacing pause between chapters
          await this.sleepInterruptible(1200);
        } catch (err) {
          if (err instanceof AllModelsCoolingDownError) {
            this.consecutiveQuotaCooldowns += 1;
            this.currentTask = null;
            if (this.consecutiveQuotaCooldowns >= 2) {
              // Stop hammering models when daily quota is tight; wait for refresh cleanly
              const nextResetMs = computeNextPacificMidnightMs();
              this.state = 'limit_reached';
              this.cooldownUntil = new Date(nextResetMs).toISOString();
              this.lastMessage =
                'AI models reached quota cooldown — waiting for limit to refresh so normal app features stay fast.';
              await this.sleepInterruptible(5 * 60_000);
              continue;
            }
            const waitMs = Math.min(120_000, Math.max(20_000, err.retryAfterMs));
            this.state = 'cooling_down';
            this.cooldownUntil = new Date(Date.now() + waitMs).toISOString();
            this.lastMessage = `Waiting for AI rate limit to refresh (${Math.ceil(waitMs / 1000)}s)...`;
            await this.sleepInterruptible(waitMs);
            continue;
          }

          const msg = err instanceof Error ? err.message : String(err);
          const low = msg.toLowerCase();
          this.currentTask = null;
          if (
            low.includes('api_key_invalid') ||
            low.includes('permission_denied') ||
            low.includes('gemini_api_key is not configured')
          ) {
            this.state = 'no_api_key';
            this.lastMessage = 'Error when generating • paused: Invalid or missing AI API key.';
            break;
          }

          this.consecutiveErrors += 1;
          const retryDelayMs =
            this.consecutiveErrors === 1
              ? 45_000
              : this.consecutiveErrors === 2
                ? 180_000
                : 600_000;
          this.state = 'error_paused';
          this.cooldownUntil = new Date(Date.now() + retryDelayMs).toISOString();
          this.lastMessage = `Error when generating • paused (${msg.slice(0, 100)}). Auto-retrying in ${Math.ceil(retryDelayMs / 1000)}s.`;
          await this.sleepInterruptible(retryDelayMs);
        }
      }
    } finally {
      this.running = false;
      this.currentTask = null;
      if (this.paused) {
        this.state = 'paused';
      }
    }
  }

  public getStatus(): SubjectsAutopilotStatus {
    let completedSections = 0;
    let verifiedSections = 0;
    let priorityBoardTotal = 0;
    let priorityBoardCompleted = 0;

    for (const item of this.queue) {
      const isPriority = item.boardId === 'bseb' && item.classId === 'class-10';
      if (isPriority) priorityBoardTotal += 1;

      const rec = subjectsStore.getSectionById(item.sectionId);
      const hasContent = Boolean(
        rec &&
          isMeaningfulV3SectionContent(rec.content) &&
          (rec.status === 'SAVED' || rec.status === 'VERIFIED' || rec.status === 'NEEDS_REVIEW')
      );
      if (hasContent) {
        completedSections += 1;
        if (isPriority) priorityBoardCompleted += 1;
        if (rec?.status === 'VERIFIED') verifiedSections += 1;
      }
    }

    const totalQueuedSections = this.queue.length;
    const remainingSections = Math.max(0, totalQueuedSections - completedSections);
    const completionPercent =
      totalQueuedSections > 0 ? Math.round((completedSections / totalQueuedSections) * 100) : 0;
    const priorityBoardPercent =
      priorityBoardTotal > 0
        ? Math.round((priorityBoardCompleted / priorityBoardTotal) * 100)
        : 0;

    return {
      enabled: !this.paused,
      state: remainingSections === 0 ? 'completed' : this.state,
      priorityBoardId: 'bseb',
      priorityClassId: 'class-10',
      totalQueuedSections,
      completedSections,
      verifiedSections,
      remainingSections,
      completionPercent,
      priorityBoardTotal,
      priorityBoardCompleted,
      priorityBoardPercent,
      currentTask: this.state === 'running' ? this.currentTask : null,
      lastCompletedTask: this.lastCompletedTask,
      cooldownUntil: this.cooldownUntil,
      lastMessage: this.lastMessage,
      seedExportedCount: this.seedExportedCount,
      seedExportedAt: this.seedExportedAt,
      dailyBudget: this.getDailyBudgetSnapshot(),
      modelsHealth: getModelFallbackHealth(),
    };
  }
}

export const subjectsAutopilot = new SubjectsAutonomousGenerator();

