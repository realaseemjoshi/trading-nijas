import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  BellRing,
  CheckCircle2,
  Clock,
  GraduationCap,
  Lock,
  PlayCircle,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiRequest } from '../../lib/apiClient';
import type {
  CourseLesson,
  CourseModule,
  VideoCourse,
} from '../../server/types';
import { InteractiveButton, InteractiveSurface } from '../particles/InteractiveSurface';

interface CourseCatalogRow extends VideoCourse {
  thumbnailUrl?: string;
  moduleCount: number;
  lessonCount: number;
  totalDurationMinutes: number;
  enrolled: boolean;
  completedLessonIds: string[];
}

interface CourseDetailPayload {
  course: VideoCourse & { thumbnailUrl?: string };
  modules: CourseModule[];
  lessons: (Omit<CourseLesson, 'videoAssetId'> & { hasVideo: boolean })[];
  enrolled: boolean;
  completedLessonIds: string[];
}

function formatCoursePrice(currency: 'INR' | 'USD', minor: number): string {
  const major = minor / 100;
  if (currency === 'INR') {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: minor % 100 === 0 ? 0 : 2,
    }).format(major);
  }
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: minor % 100 === 0 ? 0 : 2,
  }).format(major);
}

export const CoursesView: React.FC = () => {
  const { session } = useAuth();
  const [courses, setCourses] = useState<CourseCatalogRow[]>([]);
  const [waitlistJoined, setWaitlistJoined] = useState(false);
  const [loading, setLoading] = useState(true);

  // Waitlist Form
  const [waitlistEmail, setWaitlistEmail] = useState(session?.user.email ?? '');
  const [consent, setConsent] = useState(false);
  const [waitlistMsg, setWaitlistMsg] = useState<string | null>(null);
  const [waitlistErr, setWaitlistErr] = useState<string | null>(null);

  // Course Detail & Playback
  const [detail, setDetail] = useState<CourseDetailPayload | null>(null);
  const [activeLessonId, setActiveLessonId] = useState<string | null>(null);
  const [playbackUrl, setPlaybackUrl] = useState<string | null>(null);
  const [checkoutNotice, setCheckoutNotice] = useState<string | null>(null);
  const [detailErr, setDetailErr] = useState<string | null>(null);

  const loadCatalog = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{
        courses: CourseCatalogRow[];
        waitlistJoined: boolean;
      }>('/api/courses');
      setCourses(res.courses);
      setWaitlistJoined(res.waitlistJoined);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadCatalog();
  }, []);

  const openCourse = async (courseId: string) => {
    setDetailErr(null);
    setCheckoutNotice(null);
    setPlaybackUrl(null);
    setActiveLessonId(null);
    const res = await apiRequest<CourseDetailPayload>(`/api/courses/${courseId}`);
    setDetail(res);
  };

  const handlePlayLesson = async (
    courseId: string,
    lessonId: string
  ) => {
    setDetailErr(null);
    setActiveLessonId(lessonId);
    setPlaybackUrl(null);
    try {
      const res = await apiRequest<{ url: string; expiresAt: string }>(
        `/api/courses/${courseId}/lessons/${lessonId}/playback`
      );
      setPlaybackUrl(res.url);
    } catch (err) {
      setDetailErr(
        err instanceof ApiError
          ? err.message
          : 'Unable to load signed lesson stream.'
      );
    }
  };

  const handleCompleteCourseLesson = async (
    courseId: string,
    lessonId: string
  ) => {
    try {
      await apiRequest(`/api/courses/${courseId}/lessons/${lessonId}/complete`, {
        method: 'POST',
      });
      await openCourse(courseId);
    } catch (err) {
      setDetailErr(err instanceof ApiError ? err.message : 'Update failed.');
    }
  };

  const handleCheckout = async (courseId: string) => {
    setDetailErr(null);
    setCheckoutNotice(null);
    try {
      const res = await apiRequest<{
        enrolledFree: boolean;
        payment?: {
          orderId: string;
          currency: 'INR' | 'USD';
          grossAmountMinor: number;
        };
        gatewayConfigured?: boolean;
      }>(`/api/courses/${courseId}/checkout`, {
        method: 'POST',
        body: { gateway: 'razorpay' },
      });
      if (res.enrolledFree) {
        setCheckoutNotice('Enrolled in free course. All lessons unlocked.');
        await Promise.all([openCourse(courseId), loadCatalog()]);
      } else if (res.payment) {
        setCheckoutNotice(
          `Order ${res.payment.orderId} initialized (${formatCoursePrice(
            res.payment.currency,
            res.payment.grossAmountMinor
          )}). Enrollment activates automatically once the server verifies gateway webhook confirmation.${
            res.gatewayConfigured
              ? ''
              : ' Configure RAZORPAY_KEY_ID / STRIPE_SECRET_KEY & PAYMENT_WEBHOOK_SECRET in server environment for live gateway settlement.'
          }`
        );
      }
    } catch (err) {
      setDetailErr(err instanceof ApiError ? err.message : 'Checkout failed.');
    }
  };

  const handleJoinWaitlist = async (e: React.FormEvent) => {
    e.preventDefault();
    setWaitlistErr(null);
    setWaitlistMsg(null);
    try {
      await apiRequest('/api/courses/waitlist', {
        method: 'POST',
        body: { email: waitlistEmail, consent },
      });
      setWaitlistJoined(true);
      setWaitlistMsg(
        'Saved. You will be notified when official Keepline video courses publish.'
      );
    } catch (err) {
      setWaitlistErr(err instanceof ApiError ? err.message : 'Waitlist signup failed.');
    }
  };

  if (loading) {
    return (
      <div className="py-12 text-center font-mono text-xs text-slate-400">
        Loading Keepline Courses...
      </div>
    );
  }

  // Course Detail View
  if (detail) {
    const { course, modules, lessons, enrolled, completedLessonIds } = detail;
    const effectiveMinor = course.discountPriceMinor ?? course.priceMinor;
    const activeLesson = lessons.find((l) => l.id === activeLessonId);

    return (
      <div className="space-y-6">
        <button
          type="button"
          onClick={() => setDetail(null)}
          className="inline-flex items-center gap-2 text-xs text-slate-400 hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to Courses</span>
        </button>

        <div className="keepline-glass-card rounded-2xl p-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-8">
              <div className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#D4AF37]">
                {course.level} · Instructor: {course.instructorName}
              </div>
              <h1 className="font-display text-2xl font-semibold text-white">
                {course.title}
              </h1>
              {course.subtitle && (
                <p className="text-sm text-slate-300">{course.subtitle}</p>
              )}
              <p className="text-sm leading-relaxed text-slate-400">
                {course.description}
              </p>
            </div>

            <div className="flex flex-col justify-between rounded-xl border border-white/[0.1] bg-[#070B12]/80 p-5 lg:col-span-4">
              <div>
                <div className="text-xs text-slate-400">Course Access</div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="font-mono text-2xl font-semibold text-white tabular-nums">
                    {effectiveMinor === 0
                      ? 'Free'
                      : formatCoursePrice(course.currency, effectiveMinor)}
                  </span>
                  {course.discountPriceMinor !== undefined &&
                    course.discountPriceMinor < course.priceMinor && (
                      <span className="font-mono text-xs text-slate-500 line-through">
                        {formatCoursePrice(course.currency, course.priceMinor)}
                      </span>
                    )}
                </div>
                <div className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-400">
                  <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Protected private video delivery</span>
                </div>
              </div>

              <div className="mt-5">
                {enrolled ? (
                  <div className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 py-2.5 text-xs font-semibold text-emerald-300">
                    <CheckCircle2 className="h-4 w-4" />
                    <span>
                      Enrolled · {completedLessonIds.length}/{lessons.length} completed
                    </span>
                  </div>
                ) : (
                  <InteractiveButton
                    type="button"
                    tone="gold"
                    onClick={() => void handleCheckout(course.id)}
                    className="w-full rounded-lg bg-[#D4AF37] py-2.5 text-xs font-semibold text-[#05080E] hover:bg-[#e5c24f]"
                  >
                    {effectiveMinor === 0 ? 'Enroll for Free' : 'Enroll / Checkout'}
                  </InteractiveButton>
                )}
              </div>
            </div>
          </div>

          {checkoutNotice && (
            <div className="mt-4 rounded-lg border border-amber-400/35 bg-amber-400/10 px-4 py-3 text-xs text-amber-100">
              {checkoutNotice}
            </div>
          )}
          {detailErr && (
            <div className="mt-4 rounded-lg border border-red-500/35 bg-red-500/10 px-4 py-3 text-xs text-red-200">
              {detailErr}
            </div>
          )}
        </div>

        {/* Video Player + Curriculum Modules */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="rounded-xl border border-slate-800/80 bg-[#0B1018] p-5 lg:col-span-7">
            <h3 className="text-sm font-semibold text-slate-100">
              {activeLesson ? activeLesson.title : 'Lesson Stream'}
            </h3>
            {playbackUrl ? (
              <div className="mt-3 space-y-3">
                <video
                  key={playbackUrl}
                  src={playbackUrl}
                  controls
                  controlsList="nodownload"
                  className="aspect-video w-full rounded-lg border border-slate-800 bg-black"
                />
                {enrolled && activeLesson && !completedLessonIds.includes(activeLesson.id) && (
                  <button
                    type="button"
                    onClick={() =>
                      void handleCompleteCourseLesson(course.id, activeLesson.id)
                    }
                    className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
                  >
                    Mark Lesson Complete
                  </button>
                )}
              </div>
            ) : (
              <div className="mt-3 flex aspect-video items-center justify-center rounded-lg border border-slate-800/80 bg-[#05070B] p-6 text-center text-xs text-slate-500">
                Select any unlocked or free-preview lesson from the curriculum to stream via expiring signed URL.
              </div>
            )}
          </div>

          <div className="space-y-3 rounded-xl border border-slate-800/80 bg-[#0B1018] p-5 lg:col-span-5">
            <h3 className="text-sm font-semibold text-slate-100">Curriculum</h3>
            {modules.length === 0 && lessons.length === 0 ? (
              <p className="text-xs text-slate-500">
                Modules for this course are being finalized.
              </p>
            ) : (
              <div className="space-y-4">
                {(modules.length > 0
                  ? modules
                  : [{ id: '', courseId: course.id, title: 'Course Lessons', description: '', sortOrder: 1 }]
                ).map((mod) => {
                  const modLessons = lessons.filter(
                    (l) => !mod.id || l.moduleId === mod.id
                  );
                  return (
                    <div key={mod.id || 'default'} className="space-y-2">
                      <div className="text-xs font-semibold text-slate-300">
                        {mod.title}
                      </div>
                      {modLessons.map((les) => {
                        const canPlay = enrolled || les.isFreePreview;
                        const done = completedLessonIds.includes(les.id);
                        return (
                          <button
                            key={les.id}
                            type="button"
                            onClick={() => void handlePlayLesson(course.id, les.id)}
                            className={`flex w-full items-center justify-between rounded-lg border px-3 py-2 text-left text-xs ${
                              activeLessonId === les.id
                                ? 'border-[#D4AF37]/50 bg-[#D4AF37]/10 text-amber-100'
                                : 'border-slate-800 bg-[#070A10] text-slate-300 hover:border-slate-700'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              {canPlay ? (
                                <PlayCircle className="h-4 w-4 shrink-0 text-[#D4AF37]" />
                              ) : (
                                <Lock className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                              )}
                              <span className="truncate">{les.title}</span>
                            </div>
                            <span className="ml-2 shrink-0 font-mono text-[10px] text-slate-500">
                              {done
                                ? 'Done'
                                : les.isFreePreview
                                  ? 'Preview'
                                  : `${les.durationMinutes}m`}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Strictly Empty Initial State when Zero Courses Published
  if (courses.length === 0) {
    return (
      <div className="mx-auto max-w-2xl py-8">
        <InteractiveSurface
          tone="gold"
          lift={false}
          className="keepline-glass-card rounded-2xl p-8 text-center"
        >
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-[#D4AF37]/30 bg-[#D4AF37]/10">
            <GraduationCap className="h-6 w-6 text-[#D4AF37]" />
          </div>
          <div className="mt-4 font-mono text-[11px] uppercase tracking-[0.18em] text-[#D4AF37]">
            Keepline Courses
          </div>
          <h1 className="mt-2 font-display text-2xl font-semibold text-white">
            Something worth learning is coming.
          </h1>
          <p className="mx-auto mt-2.5 max-w-md text-sm leading-relaxed text-slate-400">
            Premium trading courses are being prepared. Check back soon.
          </p>

          <div className="mx-auto mt-7 max-w-md border-t border-white/[0.08] pt-6 text-left">
            {waitlistJoined ? (
              <div className="flex items-center justify-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs text-emerald-200">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                <span>
                  {waitlistMsg ||
                    'Notification preference saved. You will be alerted when official courses release.'}
                </span>
              </div>
            ) : (
              <form onSubmit={handleJoinWaitlist} className="space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                  <BellRing className="h-3.5 w-3.5 text-[#D4AF37]" />
                  <span>Notify me when courses launch</span>
                </div>
                {waitlistErr && (
                  <p className="text-xs text-red-400">{waitlistErr}</p>
                )}
                <input
                  type="email"
                  required
                  value={waitlistEmail}
                  onChange={(e) => setWaitlistEmail(e.target.value)}
                  placeholder="your@email.com"
                  className="w-full rounded-lg border border-slate-800 bg-[#05080E] px-3.5 py-2 text-xs text-slate-100 outline-none focus:border-[#D4AF37]"
                />
                <label className="flex cursor-pointer items-start gap-2 text-[11px] text-slate-400">
                  <input
                    type="checkbox"
                    checked={consent}
                    onChange={(e) => setConsent(e.target.checked)}
                    className="mt-0.5 accent-[#D4AF37]"
                  />
                  <span>
                    I consent to receive a one-time notification when Keepline launches official video courses.
                  </span>
                </label>
                <InteractiveButton
                  type="submit"
                  tone="gold"
                  className="w-full rounded-lg bg-[#D4AF37] py-2 text-xs font-semibold text-[#05080E] hover:bg-[#e5c24f]"
                >
                  Notify Me When Courses Launch
                </InteractiveButton>
              </form>
            )}
          </div>
        </InteractiveSurface>
      </div>
    );
  }

  // Published Commercial Courses Catalog (Only renders real published courses)
  return (
    <div className="space-y-6">
      <div className="border-b border-slate-800/70 pb-4">
        <div className="font-mono text-[11px] uppercase tracking-[0.14em] text-[#D4AF37]">
          Keepline Structured Programs
        </div>
        <h1 className="mt-1 font-display text-2xl font-semibold text-white">
          Video Courses
        </h1>
        <p className="mt-1 text-xs text-slate-400">
          In-depth video masterclasses published directly by Keepline faculty.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
        {courses.map((course) => {
          const finalMinor = course.discountPriceMinor ?? course.priceMinor;
          return (
            <InteractiveSurface
              key={course.id}
              tone="gold"
              className="flex flex-col justify-between overflow-hidden rounded-xl border border-slate-800/80 bg-[#0B1018]"
            >
              <div>
                {course.thumbnailUrl && (
                  <img
                    src={course.thumbnailUrl}
                    alt={course.title}
                    className="h-44 w-full object-cover border-b border-slate-800/80"
                  />
                )}
                <div className="p-5">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <span>{course.level}</span>
                    <span className="inline-flex items-center gap-1 font-mono">
                      <Clock className="h-3 w-3" />
                      {course.totalDurationMinutes}m · {course.lessonCount} lessons
                    </span>
                  </div>
                  <h3 className="mt-2 text-base font-semibold text-slate-100">
                    {course.title}
                  </h3>
                  <p className="mt-1.5 line-clamp-2 text-xs text-slate-400">
                    {course.description}
                  </p>
                  <div className="mt-3 text-[11px] text-slate-500">
                    Instructor: {course.instructorName}
                  </div>
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-slate-800/70 px-5 py-3.5">
                <div className="font-mono text-sm font-semibold text-white tabular-nums">
                  {finalMinor === 0
                    ? 'Free'
                    : formatCoursePrice(course.currency, finalMinor)}
                </div>
                <button
                  type="button"
                  onClick={() => void openCourse(course.id)}
                  className="rounded-lg bg-[#D4AF37] px-3.5 py-1.5 text-xs font-semibold text-[#05080E] hover:bg-[#e5c24f]"
                >
                  {course.enrolled ? 'Continue Course' : 'View Curriculum'}
                </button>
              </div>
            </InteractiveSurface>
          );
        })}
      </div>
    </div>
  );
};
