import {
  buildSectionRecordId,
  getSubjectsForClassAndBoard,
  LEARNING_SECTION_META,
  LEARNING_SECTIONS_ORDER,
  PRIORITY_GENERATION_SEQUENCE,
} from '../src/data/subjectsSyllabus.ts';
import type { BoardId, LearningSectionType } from '../src/types.ts';
import {
  AllModelsCoolingDownError,
  generateAndSaveChapterSection,
  getModelFallbackHealth,
  hasInteractiveGenerationActive,
} from './subjectsAi.ts';
import { containsAsciiDiagram } from '../src/utils/svgDiagramUtils.ts';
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
  state: 'idle' | 'running' | 'cooling_down' | 'completed' | 'paused' | 'no_api_key';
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
  modelsHealth: ReturnType<typeof getModelFallbackHealth>;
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
  private running = false;
  private paused = false;
  private state: SubjectsAutopilotStatus['state'] = 'idle';
  private currentTask: SubjectsAutopilotStatus['currentTask'] = null;
  private lastCompletedTask: SubjectsAutopilotStatus['lastCompletedTask'] = null;
  private cooldownUntil: string | null = null;
  private lastMessage = 'Ready to continuously generate & sync all Bihar Board Class 10 chapters.';
  private seedExportedCount = 0;
  private seedExportedAt: string | null = null;
  private seedExportTimer: NodeJS.Timeout | null = null;
  private readonly asciiUpgradedIds = new Set<string>();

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
    if (!rec || !rec.content || rec.content.trim().length < 40) return false;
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
      this.lastMessage = 'Waiting for AI API key configuration to begin autonomous generation.';
      return;
    }

    this.running = true;
    this.state = 'running';
    this.lastMessage = 'AI IS GENERATING';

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

          if (saved.content && saved.content.trim().length >= 40) {
            this.lastCompletedTask = {
              chapterName: `${nextItem.classLabel} · ${nextItem.chapterName}`,
              sectionTitle: 'Full 7-Section Chapter V3',
              modelLabel: saved.modelLabel || saved.modelUsed || 'StudyQuiz Multi-Model Pool',
              savedAt: saved.updatedAt || new Date().toISOString(),
            };
            this.exportSeedNow();
          }

          // Gentle pacing pause between chapters
          await this.sleepInterruptible(900);
        } catch (err) {
          if (err instanceof AllModelsCoolingDownError) {
            const waitMs = Math.min(90_000, Math.max(10_000, err.retryAfterMs));
            this.state = 'cooling_down';
            this.cooldownUntil = new Date(Date.now() + waitMs).toISOString();
            this.lastMessage = `All models cooling down after quota limits — automatically resuming in ${Math.ceil(waitMs / 1000)}s.`;
            await this.sleepInterruptible(waitMs);
            continue;
          }

          const msg = err instanceof Error ? err.message : String(err);
          const low = msg.toLowerCase();
          if (
            low.includes('api_key_invalid') ||
            low.includes('permission_denied') ||
            low.includes('gemini_api_key is not configured')
          ) {
            this.state = 'no_api_key';
            this.lastMessage = 'Stopped autonomous generation due to invalid/missing API key.';
            break;
          }

          this.lastMessage = `Retrying with fallback models after transient issue: ${msg.slice(0, 120)}`;
          await this.sleepInterruptible(5000);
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
          rec.content &&
          rec.content.trim().length >= 40 &&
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
      currentTask: this.currentTask,
      lastCompletedTask: this.lastCompletedTask,
      cooldownUntil: this.cooldownUntil,
      lastMessage: this.lastMessage,
      seedExportedCount: this.seedExportedCount,
      seedExportedAt: this.seedExportedAt,
      modelsHealth: getModelFallbackHealth(),
    };
  }
}

export const subjectsAutopilot = new SubjectsAutonomousGenerator();
