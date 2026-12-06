import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  Bookmark,
  CheckCircle2,
  Clock,
  Flame,
  Lock,
  Play,
  Shield,
  Sparkles,
  Target,
  Trophy,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiRequest } from '../../lib/apiClient';
import type {
  AcademyChallenge,
  Achievement,
  Course,
  Lesson,
  LessonProgress,
  TimedChallengeSession,
  UserProfile,
} from '../../server/types';
import type { KeeplinePage } from '../layout/KeeplineShell';
import { InteractiveButton, InteractiveSurface } from '../particles/InteractiveSurface';
import { useParticles } from '../particles/ParticleSystem';

interface StageSummary extends Course {
  unlocked: boolean;
  completedCount: number;
  totalCount: number;
  completionPct: number;
  completed: boolean;
}

interface AcademyOverviewPayload {
  profile: UserProfile;
  overallCompletionPct: number;
  completedLessons: number;
  totalLessons: number;
  continueLessonId: string | null;
  stages: StageSummary[];
  lessons: Lesson[];
  progress: LessonProgress[];
  challenges: (AcademyChallenge & {
    periodKey: string;
    progress: number;
    claimed: boolean;
  })[];
  activeMission: {
    id: string;
    title: string;
    description: string;
    progress: number;
    target: number;
    xpReward: number;
    claimed: boolean;
  } | null;
  recentAchievements: (Achievement & { unlockedAt: string })[];
  upcomingAchievements: Achievement[];
  learningLeaderboard: {
    handle: string;
    level: number;
    totalXp: number;
    lessonsDone: number;
    streakDays: number;
    isSelf: boolean;
  }[];
}

export const AcademyView: React.FC<{
  onNavigate?: (page: KeeplinePage) => void;
}> = ({ onNavigate }) => {
  const { refreshMe } = useAuth();
  const { emitLevelUp, emitAchievement } = useParticles();

  const [overview, setOverview] = useState<AcademyOverviewPayload | null>(null);
  const [selectedStageId, setSelectedStageId] = useState<string>('');
  const [selectedLessonId, setSelectedLessonId] = useState<string>('');
  const [quizAnswers, setQuizAnswers] = useState<Record<string, number>>({});
  const [notesDraft, setNotesDraft] = useState('');
  const [feedback, setFeedback] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Timed Challenge State
  const [timedSession, setTimedSession] = useState<TimedChallengeSession | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);

  const load = async () => {
    const res = await apiRequest<AcademyOverviewPayload>('/api/academy/overview');
    setOverview(res);
    setSelectedStageId((prev) => {
      if (prev && res.stages.some((s) => s.id === prev)) return prev;
      const firstOpen = res.stages.find((s) => s.unlocked && !s.completed);
      return firstOpen?.id ?? res.stages[0]?.id ?? '';
    });
    setSelectedLessonId((prev) => {
      if (prev && res.lessons.some((l) => l.id === prev)) return prev;
      return res.continueLessonId ?? res.lessons[0]?.id ?? '';
    });
  };

  useEffect(() => {
    void load();
  }, []);

  // Countdown tick when a timed challenge is active
  useEffect(() => {
    if (!timedSession) return;
    const updateRemaining = () => {
      const rem = Math.max(
        0,
        Math.ceil((Date.parse(timedSession.expiresAt) - Date.now()) / 1000)
      );
      setSecondsLeft(rem);
    };
    updateRemaining();
    const timer = setInterval(updateRemaining, 500);
    return () => clearInterval(timer);
  }, [timedSession]);

  const lessons = overview?.lessons ?? [];
  const stages = overview?.stages ?? [];
  const progress = overview?.progress ?? [];

  const currentLesson =
    lessons.find((l) => l.id === selectedLessonId) ?? lessons[0];
  const currentStage =
    stages.find((s) => s.id === (currentLesson?.courseId ?? selectedStageId)) ??
    stages[0];
  const currentProgress = progress.find(
    (p) => p.lessonId === currentLesson?.id
  );

  const stageLessons = useMemo(
    () =>
      lessons
        .filter((l) => l.courseId === (selectedStageId || currentStage?.id))
        .sort((a, b) => a.sortOrder - b.sortOrder),
    [lessons, selectedStageId, currentStage?.id]
  );

  useEffect(() => {
    setNotesDraft(currentProgress?.notes ?? '');
    setQuizAnswers({});
    setFeedback(null);
    setErrorMsg(null);
    setTimedSession(null);
  }, [currentLesson?.id]);

  const handleSaveNotes = async (toggleBookmark?: boolean) => {
    if (!currentLesson) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await apiRequest(`/api/academy/lessons/${currentLesson.id}/notes`, {
        method: 'PATCH',
        body: {
          notes: notesDraft,
          bookmarked:
            toggleBookmark !== undefined
              ? toggleBookmark
              : currentProgress?.bookmarked ?? false,
        },
      });
      await load();
      setFeedback('Lesson notes updated.');
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to save notes.');
    } finally {
      setSaving(false);
    }
  };

  const handleCompleteLesson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentLesson) return;
    setSaving(true);
    setFeedback(null);
    setErrorMsg(null);
    try {
      const answers = currentLesson.quiz.map((q) => quizAnswers[q.id] ?? -1);
      if (timedSession) {
        const res = await apiRequest<{
          passed: boolean;
          expired: boolean;
          elapsedSec: number;
          score: number;
          xpAwarded: number;
          unlockedAchievements: string[];
        }>('/api/academy/timed-challenge/submit', {
          method: 'POST',
          body: { challengeId: timedSession.id, answers },
        });
        setTimedSession(null);
        if (res.expired) {
          setErrorMsg(
            `Timed challenge expired (${res.elapsedSec}s). Start a fresh run to qualify for timed bonus XP.`
          );
        } else if (res.passed) {
          if (res.unlockedAchievements.length > 0) emitAchievement();
          else if (res.xpAwarded > 0) emitLevelUp();
          setFeedback(
            `Timed Challenge cleared in ${res.elapsedSec}s (${res.score}%). ${
              res.xpAwarded > 0 ? `+${res.xpAwarded} XP awarded.` : 'Record logged.'
            }`
          );
        } else {
          setErrorMsg(
            `Timed Challenge score ${res.score}% (70% required). Review the lesson notes and retry.`
          );
        }
      } else {
        const res = await apiRequest<{
          passed: boolean;
          quizScore: number;
          xpAwarded: number;
          unlockedAchievements: string[];
        }>(`/api/academy/lessons/${currentLesson.id}/complete`, {
          method: 'POST',
          body: { answers },
        });
        if (res.passed) {
          if (res.unlockedAchievements.length > 0) emitAchievement();
          else if (res.xpAwarded > 0) emitLevelUp();
          setFeedback(
            `Lesson cleared (${res.quizScore}%). ${
              res.xpAwarded > 0 ? `+${res.xpAwarded} XP awarded.` : 'Already completed.'
            }`
          );
        } else {
          setErrorMsg(
            `Quiz score ${res.quizScore}%. Review the material and try again (70% required).`
          );
        }
      }
      await Promise.all([load(), refreshMe()]);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Submission failed.');
    } finally {
      setSaving(false);
    }
  };

  const handleStartTimed = async () => {
    if (!currentLesson) return;
    setErrorMsg(null);
    setFeedback(null);
    setQuizAnswers({});
    try {
      const res = await apiRequest<{ challenge: TimedChallengeSession }>(
        '/api/academy/timed-challenge/start',
        { method: 'POST', body: { lessonId: currentLesson.id } }
      );
      setTimedSession(res.challenge);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Could not start timed challenge.');
    }
  };

  const handleClaimChallenge = async (id: string, rect: DOMRect) => {
    setErrorMsg(null);
    try {
      const res = await apiRequest<{
        xpAwarded: number;
        leveledUp: boolean;
        unlockedAchievements: string[];
      }>(`/api/academy/challenges/${id}/claim`, { method: 'POST' });
      if (res.unlockedAchievements.length > 0) emitAchievement(rect);
      else if (res.leveledUp || res.xpAwarded > 0) emitLevelUp(rect);
      setFeedback(`Challenge reward claimed: +${res.xpAwarded} XP.`);
      await Promise.all([load(), refreshMe()]);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'Unable to claim challenge.');
    }
  };

  if (!overview) {
    return (
      <div className="py-12 text-center font-mono text-xs text-slate-400">
        Loading Keepline Trading Academy...
      </div>
    );
  }

  const { profile } = overview;
  const xpRatio = Math.min(1, profile.xp / Math.max(1, profile.xpToNext));
  const dailyChallenges = overview.challenges.filter((c) => c.cadence === 'daily');
  const weeklyChallenges = overview.challenges.filter((c) => c.cadence === 'weekly');

  return (
    <div className="space-y-6">
      {/* Gamified Academy Command Banner */}
      <InteractiveSurface
        tone="gold"
        lift={false}
        className="keepline-glass-card rounded-2xl p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-5">
          <div>
            <div className="font-mono text-[11px] uppercase tracking-[0.16em] text-[#D4AF37]">
              Keepline Structured Curriculum · 6 Progressive Stages
            </div>
            <h1 className="mt-1 font-display text-2xl font-semibold tracking-tight text-white">
              Trading Mastery Academy
            </h1>
            <p className="mt-1 text-xs text-slate-400">
              Advance stage by stage through market structure, sizing discipline, probability, and execution psychology.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {overview.continueLessonId && (
              <InteractiveButton
                type="button"
                tone="gold"
                onClick={() => {
                  const nextL = lessons.find((l) => l.id === overview.continueLessonId);
                  if (nextL) {
                    setSelectedStageId(nextL.courseId);
                    setSelectedLessonId(nextL.id);
                  }
                }}
                className="inline-flex items-center gap-2 rounded-full bg-[#D4AF37] px-4 py-2 text-xs font-semibold text-[#05080E] hover:bg-[#e5c24f]"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>Continue Learning</span>
              </InteractiveButton>
            )}
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('drills')}
                className="rounded-full border border-white/15 bg-white/[0.04] px-4 py-2 text-xs font-medium text-slate-200 hover:border-white/30 hover:text-white"
              >
                Chart Drills
              </button>
            )}
          </div>
        </div>

        {/* Metrics Strip */}
        <div className="mt-5 grid grid-cols-2 gap-3 border-t border-white/[0.08] pt-5 md:grid-cols-4">
          <div className="rounded-xl border border-white/[0.08] bg-[#070B12]/70 p-3.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Trader Level</span>
              <Sparkles className="h-3.5 w-3.5 text-[#D4AF37]" />
            </div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="font-mono text-lg font-semibold text-white tabular-nums">
                Lv.{profile.level}
              </span>
              <span className="font-mono text-[11px] text-[#D4AF37] tabular-nums">
                {profile.xp} / {profile.xpToNext} XP
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
              <div
                className="h-full w-full origin-left rounded-full bg-[#D4AF37]"
                style={{ transform: `scaleX(${xpRatio})` }}
              />
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#070B12]/70 p-3.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Learning Streak</span>
              <Flame className="h-3.5 w-3.5 text-[#E56B4E]" />
            </div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="font-mono text-lg font-semibold text-white tabular-nums">
                {profile.learningStreakDays}d
              </span>
              <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                <Shield className="h-3 w-3 text-sky-400" />
                {profile.streakFreezeAvailable ?? 0} freeze
              </span>
            </div>
            <div className="mt-2 text-[11px] text-slate-500">
              {profile.experienceLevel} Standing
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#070B12]/70 p-3.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Curriculum Mastery</span>
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
            </div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="font-mono text-lg font-semibold text-white tabular-nums">
                {overview.overallCompletionPct}%
              </span>
              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                {overview.completedLessons}/{overview.totalLessons} lessons
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
              <div
                className="h-full w-full origin-left rounded-full bg-emerald-400"
                style={{
                  transform: `scaleX(${overview.overallCompletionPct / 100})`,
                }}
              />
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.08] bg-[#070B12]/70 p-3.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Active Mission</span>
              <Target className="h-3.5 w-3.5 text-[#D4AF37]" />
            </div>
            {overview.activeMission ? (
              <>
                <div className="mt-1 truncate text-xs font-semibold text-slate-100">
                  {overview.activeMission.title}
                </div>
                <div className="mt-1 flex items-center justify-between font-mono text-[11px] text-slate-400 tabular-nums">
                  <span>
                    {overview.activeMission.progress}/{overview.activeMission.target}
                  </span>
                  <span className="text-[#D4AF37]">
                    +{overview.activeMission.xpReward} XP
                  </span>
                </div>
              </>
            ) : (
              <div className="mt-2 text-xs text-emerald-400">All missions complete</div>
            )}
          </div>
        </div>
      </InteractiveSurface>

      {/* 6-Stage Interactive Progression Map */}
      <div>
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-100">
            Progression Journey
          </h2>
          <span className="text-xs text-slate-400">
            Complete all lessons in a stage to unlock the next discipline tier
          </span>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          {stages.map((stage) => {
            const active = (selectedStageId || currentStage?.id) === stage.id;
            return (
              <button
                key={stage.id}
                type="button"
                onClick={() => {
                  setSelectedStageId(stage.id);
                  const firstInStage = lessons.find((l) => l.courseId === stage.id);
                  if (firstInStage) setSelectedLessonId(firstInStage.id);
                }}
                className={`group relative rounded-xl border p-3.5 text-left transition-all ${
                  active
                    ? 'border-[#D4AF37]/60 bg-[#D4AF37]/[0.09]'
                    : stage.unlocked
                      ? 'border-white/[0.1] bg-[#0B1018]/90 hover:border-white/25'
                      : 'border-white/[0.06] bg-[#070A10]/70 opacity-75 hover:opacity-95'
                }`}
              >
                <div className="flex items-center justify-between font-mono text-[10px] uppercase tracking-[0.12em]">
                  <span className={stage.unlocked ? 'text-[#D4AF37]' : 'text-slate-500'}>
                    Stage {stage.stageNumber ?? stage.sortOrder}
                  </span>
                  {stage.completed ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                  ) : !stage.unlocked ? (
                    <Lock className="h-3.5 w-3.5 text-slate-500" />
                  ) : (
                    <span className="text-slate-400 tabular-nums">
                      {stage.completedCount}/{stage.totalCount}
                    </span>
                  )}
                </div>
                <div className="mt-1.5 line-clamp-2 text-xs font-semibold text-slate-100">
                  {stage.title}
                </div>
                <div className="mt-2.5 h-1 w-full overflow-hidden rounded-full bg-white/[0.08]">
                  <div
                    className={`h-full w-full origin-left rounded-full ${
                      stage.completed ? 'bg-emerald-400' : 'bg-[#D4AF37]'
                    }`}
                    style={{ transform: `scaleX(${stage.completionPct / 100})` }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Curriculum Workspace + Quests */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Left Column: Stage Modules + Daily/Weekly Quests */}
        <div className="space-y-4 lg:col-span-4">
          {currentStage && (
            <div className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-4">
              <div className="flex items-center justify-between">
                <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#D4AF37]">
                  {currentStage.stageCode || `STAGE ${currentStage.sortOrder}`}
                </span>
                {!currentStage.unlocked && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-amber-300">
                    <Lock className="h-3 w-3" /> Previewing Locked Stage
                  </span>
                )}
              </div>
              <h3 className="mt-1 text-sm font-semibold text-slate-100">
                {currentStage.title}
              </h3>
              <p className="mt-1 text-[11px] text-slate-400">
                {currentStage.description}
              </p>

              <div className="mt-3 space-y-1.5">
                {stageLessons.map((lesson) => {
                  const lp = progress.find((p) => p.lessonId === lesson.id);
                  const active = currentLesson?.id === lesson.id;
                  return (
                    <button
                      key={lesson.id}
                      type="button"
                      onClick={() => setSelectedLessonId(lesson.id)}
                      className={`flex w-full items-center justify-between rounded-lg border px-3 py-2.5 text-left text-xs transition-colors ${
                        active
                          ? 'border-[#D4AF37]/50 bg-[#D4AF37]/10 text-amber-100'
                          : 'border-slate-800/70 bg-[#070A10] text-slate-300 hover:border-slate-700'
                      }`}
                    >
                      <div className="min-w-0 pr-2">
                        <div className="truncate font-medium">{lesson.title}</div>
                        <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                          {lesson.durationMinutes}m · +{lesson.xpReward} XP
                          {lp?.timedChallengePassed ? ' · Timed Cleared' : ''}
                        </div>
                      </div>
                      <span className="flex items-center gap-1.5 shrink-0">
                        {lp?.bookmarked && (
                          <Bookmark className="h-3 w-3 text-[#D4AF37]" />
                        )}
                        {lp?.completed ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                        ) : (
                          <span className="font-mono text-[10px] text-slate-500">
                            {lesson.timedSeconds ?? 60}s
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Daily & Weekly Quests */}
          <div className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-4 space-y-4">
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-[0.12em] text-slate-300">
                Daily &amp; Weekly Quests
              </h3>
              <div className="mt-2.5 space-y-2.5">
                {[...dailyChallenges, ...weeklyChallenges].map((ch) => {
                  const ready = ch.progress >= ch.target && !ch.claimed;
                  const pct = Math.min(1, ch.progress / Math.max(1, ch.target));
                  return (
                    <div
                      key={ch.id}
                      className="rounded-lg border border-slate-800/70 bg-[#070A10] p-3 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="font-mono text-[10px] uppercase text-[#D4AF37]">
                            {ch.cadence} · +{ch.xpReward} XP
                          </span>
                          <div className="mt-0.5 font-medium text-slate-100">
                            {ch.title}
                          </div>
                        </div>
                        {ch.claimed ? (
                          <span className="text-[11px] text-emerald-400">Claimed</span>
                        ) : (
                          <button
                            type="button"
                            disabled={!ready}
                            onClick={(e) =>
                              void handleClaimChallenge(
                                ch.id,
                                e.currentTarget.getBoundingClientRect()
                              )
                            }
                            className={`rounded px-2.5 py-1 text-[11px] font-semibold ${
                              ready
                                ? 'bg-[#D4AF37] text-[#05080E] hover:bg-[#e5c24f]'
                                : 'border border-slate-800 text-slate-500 cursor-not-allowed'
                            }`}
                          >
                            {ready ? 'Claim' : `${ch.progress}/${ch.target}`}
                          </button>
                        )}
                      </div>
                      <p className="mt-1 text-[11px] text-slate-500">
                        {ch.description}
                      </p>
                      <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-slate-800">
                        <div
                          className="h-full w-full origin-left bg-[#D4AF37]"
                          style={{ transform: `scaleX(${pct})` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Lesson Reader + Timed Challenge + Notes */}
        <div className="space-y-5 lg:col-span-8">
          {currentLesson && (
            <InteractiveSurface
              tone="gold"
              lift={false}
              className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-800/70 pb-4">
                <div>
                  <div className="text-xs text-slate-400">
                    <span>{currentLesson.topic}</span>
                    <span className="mx-1.5">·</span>
                    <span>{currentLesson.durationMinutes} min read</span>
                    <span className="mx-1.5">·</span>
                    <span className="font-mono text-[#D4AF37]">
                      +{currentLesson.xpReward} XP
                    </span>
                  </div>
                  <h3 className="mt-1 text-xl font-semibold text-slate-50">
                    {currentLesson.title}
                  </h3>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleStartTimed()}
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium ${
                      timedSession
                        ? 'border-[#E56B4E]/60 bg-[#E56B4E]/15 text-amber-100'
                        : 'border-[#D4AF37]/40 bg-[#D4AF37]/10 text-[#D4AF37] hover:bg-[#D4AF37]/20'
                    }`}
                  >
                    <Clock className="h-3.5 w-3.5" />
                    <span>
                      {timedSession
                        ? `Timed Mode: ${secondsLeft}s`
                        : `Timed Challenge (${currentLesson.timedSeconds ?? 60}s)`}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() =>
                      void handleSaveNotes(!(currentProgress?.bookmarked ?? false))
                    }
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs ${
                      currentProgress?.bookmarked
                        ? 'border-[#D4AF37]/50 bg-[#D4AF37]/10 text-[#D4AF37]'
                        : 'border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Bookmark className="h-3.5 w-3.5" />
                    <span>
                      {currentProgress?.bookmarked ? 'Bookmarked' : 'Bookmark'}
                    </span>
                  </button>
                </div>
              </div>

              <p className="mt-4 text-sm leading-relaxed text-slate-300">
                {currentLesson.summary}
              </p>

              <div className="mt-6 space-y-5">
                {currentLesson.sections.map((sec, idx) => (
                  <div key={idx}>
                    <h4 className="text-sm font-semibold text-slate-100">
                      {sec.heading}
                    </h4>
                    <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
                      {sec.body}
                    </p>
                  </div>
                ))}
              </div>

              {/* Comprehension Quiz / Timed Challenge */}
              <form
                onSubmit={handleCompleteLesson}
                className="mt-8 border-t border-slate-800/70 pt-6"
              >
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold text-slate-100">
                    {timedSession
                      ? 'Timed Knowledge Challenge (Server-Verified Clock)'
                      : 'Comprehension Check'}
                  </h4>
                  {timedSession && (
                    <span
                      className={`font-mono text-xs font-semibold tabular-nums ${
                        secondsLeft <= 10 ? 'text-red-400' : 'text-[#D4AF37]'
                      }`}
                    >
                      {secondsLeft}s remaining
                    </span>
                  )}
                </div>

                <div className="mt-3 space-y-4">
                  {currentLesson.quiz.map((q) => (
                    <div key={q.id} className="space-y-2">
                      <p className="text-xs font-medium text-slate-200">
                        {q.prompt}
                      </p>
                      <div className="space-y-1.5">
                        {q.options.map((opt, oIdx) => (
                          <label
                            key={oIdx}
                            className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-slate-800 bg-[#070A10] px-3 py-2 text-xs text-slate-300 hover:border-slate-700"
                          >
                            <input
                              type="radio"
                              name={q.id}
                              checked={quizAnswers[q.id] === oIdx}
                              onChange={() =>
                                setQuizAnswers((prev) => ({
                                  ...prev,
                                  [q.id]: oIdx,
                                }))
                              }
                              className="accent-[#D4AF37]"
                            />
                            <span>{opt}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>

                {errorMsg && (
                  <div className="mt-4 rounded-lg border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-200">
                    {errorMsg}
                  </div>
                )}

                {feedback && (
                  <div className="mt-4 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
                    {feedback}
                  </div>
                )}

                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <InteractiveButton
                    type="submit"
                    tone="gold"
                    disabled={saving}
                    className="rounded-lg bg-[#D4AF37] px-4 py-2 text-xs font-semibold text-[#05070B] hover:bg-[#e0be4e] disabled:opacity-50"
                  >
                    {timedSession
                      ? 'Submit Timed Challenge'
                      : currentProgress?.completed
                        ? 'Re-submit Quiz'
                        : 'Submit Quiz & Complete Lesson'}
                  </InteractiveButton>
                  {timedSession && (
                    <button
                      type="button"
                      onClick={() => setTimedSession(null)}
                      className="text-xs text-slate-400 hover:text-slate-200"
                    >
                      Cancel Timed Run
                    </button>
                  )}
                </div>
              </form>

              {/* Personal Study Notes */}
              <div className="mt-8 border-t border-slate-800/70 pt-6">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-slate-100">
                    Personal Study Notes
                  </h4>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveNotes()}
                    className="text-xs font-medium text-[#D4AF37] hover:underline"
                  >
                    Save Notes
                  </button>
                </div>
                <textarea
                  rows={3}
                  value={notesDraft}
                  onChange={(e) => setNotesDraft(e.target.value)}
                  placeholder="Record key takeaways or chart criteria for this lesson..."
                  className="mt-2 w-full rounded-lg border border-slate-800 bg-[#070A10] p-3 text-xs text-slate-200 placeholder:text-slate-600 outline-none focus:border-[#D4AF37]"
                />
              </div>
            </InteractiveSurface>
          )}

          {/* Achievements Preview + Academy Learning Leaderboard */}
          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            <div className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-5">
              <div className="flex items-center justify-between border-b border-slate-800/70 pb-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
                  <Award className="h-4 w-4 text-[#D4AF37]" />
                  <span>Recent &amp; Upcoming Unlocks</span>
                </div>
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate('achievements')}
                    className="text-[11px] text-[#D4AF37] hover:underline"
                  >
                    View All 29
                  </button>
                )}
              </div>

              <div className="mt-3 space-y-2.5 text-xs">
                {overview.recentAchievements.map((a) => (
                  <div
                    key={a.id}
                    className="flex items-center justify-between rounded-lg border border-[#D4AF37]/30 bg-[#D4AF37]/[0.06] px-3 py-2"
                  >
                    <div>
                      <div className="font-medium text-amber-100">{a.title}</div>
                      <div className="text-[11px] text-slate-400">
                        {a.rarity} · Unlocked
                      </div>
                    </div>
                    <span className="font-mono text-[#D4AF37]">+{a.xpReward} XP</span>
                  </div>
                ))}
                {overview.upcomingAchievements.slice(0, 3).map((a) => (
                  <div
                    key={a.id}
                    className="flex items-center justify-between rounded-lg border border-slate-800/70 bg-[#070A10] px-3 py-2"
                  >
                    <div>
                      <div className="font-medium text-slate-300">{a.title}</div>
                      <div className="text-[11px] text-slate-500">
                        Next: {a.description}
                      </div>
                    </div>
                    <Lock className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-5">
              <div className="flex items-center justify-between border-b border-slate-800/70 pb-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
                  <Trophy className="h-4 w-4 text-[#D4AF37]" />
                  <span>Academy Learning Leaderboard</span>
                </div>
              </div>
              <div className="mt-3 space-y-2 text-xs">
                {overview.learningLeaderboard.map((row, idx) => (
                  <div
                    key={`${row.handle}-${idx}`}
                    className={`flex items-center justify-between rounded-lg px-3 py-2 ${
                      row.isSelf
                        ? 'border border-[#D4AF37]/35 bg-[#D4AF37]/[0.08]'
                        : 'border border-slate-800/50 bg-[#070A10]'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="font-mono text-slate-500 tabular-nums">
                        #{idx + 1}
                      </span>
                      <span className="font-medium text-slate-100">
                        {row.handle} {row.isSelf ? '(You)' : ''}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 font-mono text-[11px] tabular-nums">
                      <span className="text-slate-400">{row.lessonsDone} les</span>
                      <span className="text-[#D4AF37]">{row.totalXp} XP</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
