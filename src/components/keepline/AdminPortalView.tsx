import React, { useEffect, useState } from 'react';
import {
  Activity,
  BookOpen,
  DollarSign,
  Eye,
  Flag,
  Plus,
  Shield,
  Sparkles,
  Upload,
  Users,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ApiError, apiRequest, uploadBinaryMedia } from '../../lib/apiClient';
import type {
  CourseLesson,
  CourseModule,
  PaymentRecord,
  RefundRecord,
  UserRole,
  VideoCourse,
  XpRulesConfig,
} from '../../server/types';
import { InteractiveButton } from '../particles/InteractiveSurface';

type AdminTab = 'analytics' | 'courses' | 'users' | 'xp' | 'moderation';

interface AdminCourseRow extends VideoCourse {
  thumbnailUrl?: string;
  modules: CourseModule[];
  lessons: CourseLesson[];
  enrollmentsCount: number;
}

interface AnalyticsPayload {
  userAnalytics: {
    totalUsers: number;
    todayRegistrations: number;
    weekRegistrations: number;
    monthRegistrations: number;
    activeUsers7d: number;
    verifiedUsers: number;
    suspendedUsers: number;
    waitlistSignups: number;
  };
  courseAnalytics: {
    publishedCount: number;
    draftCount: number;
    totalEnrollments: number;
    completionByCourse: {
      courseId: string;
      title: string;
      enrollments: number;
      avgCompletionPct: number;
    }[];
  };
  financialAnalytics: {
    byCurrency: Record<
      'INR' | 'USD',
      {
        grossMinor: number;
        feesMinor: number;
        refundMinor: number;
        netMinor: number;
        capturedCount: number;
        refundCount: number;
        pendingCount: number;
      }
    >;
    recentPayments: PaymentRecord[];
    recentRefunds: RefundRecord[];
  };
}

interface AdminUserRow {
  id: string;
  email: string;
  role: UserRole;
  status: string;
  emailVerified: boolean;
  mfaEnabled: boolean;
  mutedUntil?: string;
  createdAt: string;
  handle: string;
  displayName: string;
  level: number;
}

function fmtMoney(currency: 'INR' | 'USD', minor: number): string {
  return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
  }).format(minor / 100);
}

export const AdminPortalView: React.FC = () => {
  const { session } = useAuth();
  const [tab, setTab] = useState<AdminTab>('analytics');
  const [analytics, setAnalytics] = useState<AnalyticsPayload | null>(null);
  const [courses, setCourses] = useState<AdminCourseRow[]>([]);
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [reports, setReports] = useState<
    { id: string; targetType: string; targetId: string; reason: string; status: string }[]
  >([]);
  const [auditLogs, setAuditLogs] = useState<
    { id: string; action: string; resource: string; details: string; createdAt: string }[]
  >([]);
  const [waitlist, setWaitlist] = useState<
    { id: string; email: string; createdAt: string }[]
  >([]);
  const [xpRules, setXpRules] = useState<XpRulesConfig | null>(null);

  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('all');
  const [inspectedUser, setInspectedUser] = useState<any | null>(null);

  // Course Editor State
  const [newTitle, setNewTitle] = useState('');
  const [newSubtitle, setNewSubtitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newInstructor, setNewInstructor] = useState('');
  const [newCurrency, setNewCurrency] = useState<'INR' | 'USD'>('INR');
  const [newPriceMajor, setNewPriceMajor] = useState('0');
  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [moduleTitle, setModuleTitle] = useState('');
  const [lessonModuleId, setLessonModuleId] = useState('');
  const [lessonTitle, setLessonTitle] = useState('');
  const [lessonDuration, setLessonDuration] = useState('12');
  const [lessonPreview, setLessonPreview] = useState(false);
  const [grantUserId, setGrantUserId] = useState('');
  const [studentPreview, setStudentPreview] = useState<any | null>(null);

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const role = session?.user.role;
  const isSuperAdmin = role === 'super_admin';
  const canManageCourses =
    role === 'super_admin' || role === 'admin' || role === 'course_manager';

  const loadAll = async () => {
    setError(null);
    try {
      const [anaRes, ovRes] = await Promise.all([
        apiRequest<AnalyticsPayload>('/api/admin/analytics'),
        apiRequest<{
          users: AdminUserRow[];
          reports: typeof reports;
          auditLogs: typeof auditLogs;
          xpRules: XpRulesConfig;
          waitlist: typeof waitlist;
        }>(
          `/api/admin/overview?q=${encodeURIComponent(userSearch)}&role=${userRoleFilter}`
        ),
      ]);
      setAnalytics(anaRes);
      setUsers(ovRes.users);
      setReports(ovRes.reports);
      setAuditLogs(ovRes.auditLogs);
      setXpRules(ovRes.xpRules);
      setWaitlist(ovRes.waitlist);

      if (canManageCourses) {
        const crs = await apiRequest<{ courses: AdminCourseRow[] }>(
          '/api/admin/courses'
        );
        setCourses(crs.courses);
        if (!selectedCourseId && crs.courses[0]) {
          setSelectedCourseId(crs.courses[0].id);
        }
      }
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : 'Unable to load admin console.'
      );
    }
  };

  useEffect(() => {
    void loadAll();
  }, [userSearch, userRoleFilter]);

  const activeCourse = courses.find((c) => c.id === selectedCourseId) ?? courses[0];

  const handleCreateCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setError(null);
    try {
      const priceMinor = Math.max(0, Math.round(Number(newPriceMajor || 0) * 100));
      const res = await apiRequest<{ course: VideoCourse }>('/api/admin/courses', {
        method: 'POST',
        body: {
          title: newTitle,
          subtitle: newSubtitle,
          description: newDesc,
          instructorName: newInstructor,
          currency: newCurrency,
          priceMinor,
        },
      });
      setNewTitle('');
      setNewSubtitle('');
      setNewDesc('');
      setNewPriceMajor('0');
      setSelectedCourseId(res.course.id);
      setNotice(`Draft course "${res.course.title}" created.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Course creation failed.');
    }
  };

  const handleToggleCourseStatus = async (
    courseId: string,
    status: 'draft' | 'published' | 'archived'
  ) => {
    setError(null);
    await apiRequest(`/api/admin/courses/${courseId}`, {
      method: 'PATCH',
      body: { status },
    });
    setNotice(`Course status updated to ${status}.`);
    await loadAll();
  };

  const handleUploadThumbnail = async (courseId: string, file: File) => {
    setError(null);
    try {
      await uploadBinaryMedia(`/api/admin/courses/${courseId}/media?kind=thumbnail`, file);
      setNotice('Private course thumbnail uploaded & signed.');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Thumbnail upload failed.');
    }
  };

  const handleUploadLessonVideo = async (
    courseId: string,
    lessonId: string,
    file: File
  ) => {
    setError(null);
    try {
      await uploadBinaryMedia(
        `/api/admin/courses/${courseId}/media?kind=video&lessonId=${lessonId}`,
        file
      );
      setNotice('Private lesson video uploaded & attached.');
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Video upload failed.');
    }
  };

  const handleSaveXpRules = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!xpRules) return;
    setError(null);
    await apiRequest('/api/admin/xp-rules', {
      method: 'PATCH',
      body: xpRules,
    });
    setNotice('Academy XP rules saved.');
    await loadAll();
  };

  if (!session) return null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800/70 pb-4">
        <div>
          <div className="flex items-center gap-2 font-mono text-[11px] uppercase tracking-[0.16em] text-[#D4AF37]">
            <Shield className="h-3.5 w-3.5" />
            <span>Keepline Restricted Operations · Role: {session.user.role}</span>
          </div>
          <h1 className="mt-1 font-display text-2xl font-semibold text-white">
            Admin &amp; Operations Portal
          </h1>
        </div>

        <div className="flex flex-wrap gap-1 rounded-lg border border-slate-800 bg-[#0B1018] p-1">
          {[
            { id: 'analytics' as const, label: 'Analytics & Revenue', icon: DollarSign },
            ...(canManageCourses
              ? [{ id: 'courses' as const, label: 'Courses & Media', icon: BookOpen }]
              : []),
            { id: 'users' as const, label: 'Users & Roles', icon: Users },
            { id: 'xp' as const, label: 'Academy XP', icon: Sparkles },
            { id: 'moderation' as const, label: 'Moderation & Logs', icon: Flag },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                  tab === t.id
                    ? 'bg-slate-800 text-[#D4AF37]'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {notice && (
        <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200">
          {notice}
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-red-500/35 bg-red-500/10 px-4 py-2.5 text-xs text-red-200">
          {error}
        </div>
      )}

      {/* TAB 1: ANALYTICS & REVENUE (Strictly Currency-Separated, Zero Baseline) */}
      {tab === 'analytics' && analytics && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <div className="rounded-xl border border-slate-800 bg-[#0B1018] p-4">
              <div className="text-xs text-slate-400">Total Users</div>
              <div className="mt-1 font-mono text-2xl font-semibold text-white tabular-nums">
                {analytics.userAnalytics.totalUsers}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {analytics.userAnalytics.verifiedUsers} verified ·{' '}
                {analytics.userAnalytics.activeUsers7d} active (7d)
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-[#0B1018] p-4">
              <div className="text-xs text-slate-400">Registrations</div>
              <div className="mt-1 font-mono text-2xl font-semibold text-white tabular-nums">
                {analytics.userAnalytics.todayRegistrations} today
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {analytics.userAnalytics.weekRegistrations} (7d) ·{' '}
                {analytics.userAnalytics.monthRegistrations} (30d)
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-[#0B1018] p-4">
              <div className="text-xs text-slate-400">Course Catalog</div>
              <div className="mt-1 font-mono text-2xl font-semibold text-white tabular-nums">
                {analytics.courseAnalytics.publishedCount} published
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {analytics.courseAnalytics.draftCount} draft ·{' '}
                {analytics.courseAnalytics.totalEnrollments} enrollments
              </div>
            </div>
            <div className="rounded-xl border border-slate-800 bg-[#0B1018] p-4">
              <div className="text-xs text-slate-400">Course Waitlist</div>
              <div className="mt-1 font-mono text-2xl font-semibold text-[#D4AF37] tabular-nums">
                {analytics.userAnalytics.waitlistSignups}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                Consented release alerts
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
            {(['INR', 'USD'] as const).map((cur) => {
              const fin = analytics.financialAnalytics.byCurrency[cur];
              return (
                <div
                  key={cur}
                  className="rounded-xl border border-slate-800 bg-[#0B1018] p-5"
                >
                  <div className="flex items-center justify-between border-b border-slate-800/70 pb-3">
                    <span className="text-sm font-semibold text-slate-100">
                      {cur} Verified Course Revenue
                    </span>
                    <span className="font-mono text-[11px] text-slate-400">
                      {fin.capturedCount} settled · {fin.pendingCount} pending
                    </span>
                  </div>
                  <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <div className="text-slate-400">Gross Settled</div>
                      <div className="mt-0.5 font-mono text-lg font-semibold text-white tabular-nums">
                        {fmtMoney(cur, fin.grossMinor)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Net Revenue</div>
                      <div className="mt-0.5 font-mono text-lg font-semibold text-emerald-400 tabular-nums">
                        {fmtMoney(cur, fin.netMinor)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Gateway Fees</div>
                      <div className="mt-0.5 font-mono text-slate-300 tabular-nums">
                        {fmtMoney(cur, fin.feesMinor)}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-400">Refunds ({fin.refundCount})</div>
                      <div className="mt-0.5 font-mono text-red-300 tabular-nums">
                        {fmtMoney(cur, fin.refundMinor)}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Payment Ledger */}
          <div className="rounded-xl border border-slate-800 bg-[#0B1018] p-5">
            <h3 className="border-b border-slate-800/70 pb-3 text-sm font-semibold text-slate-100">
              Verified Payment &amp; Refund Ledger
            </h3>
            {analytics.financialAnalytics.recentPayments.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No payment transactions recorded yet. Simulated paper-trading balances are strictly excluded.
              </p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[600px] text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-slate-400">
                      <th className="py-2">Order ID</th>
                      <th className="py-2">Gateway</th>
                      <th className="py-2">Status</th>
                      <th className="py-2 text-right">Amount</th>
                      <th className="py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {analytics.financialAnalytics.recentPayments.map((p) => (
                      <tr key={p.id}>
                        <td className="py-2 font-mono text-slate-200">{p.orderId}</td>
                        <td className="py-2 uppercase text-slate-400">{p.gateway}</td>
                        <td className="py-2 capitalize text-slate-300">{p.status}</td>
                        <td className="py-2 text-right font-mono tabular-nums">
                          {fmtMoney(p.currency, p.grossAmountMinor)}
                        </td>
                        <td className="py-2 text-right">
                          {p.status === 'captured' &&
                            (role === 'super_admin' || role === 'admin') && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await apiRequest(
                                    `/api/admin/payments/${p.id}/refund`,
                                    { method: 'POST', body: { reason: 'Admin refund' } }
                                  );
                                  await loadAll();
                                }}
                                className="rounded border border-red-500/40 px-2 py-0.5 text-[11px] text-red-300 hover:bg-red-500/10"
                              >
                                Refund
                              </button>
                            )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: COURSES & PRIVATE MEDIA */}
      {tab === 'courses' && canManageCourses && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <form
            onSubmit={handleCreateCourse}
            className="space-y-3 rounded-xl border border-slate-800 bg-[#0B1018] p-5 lg:col-span-4 lg:self-start"
          >
            <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <Plus className="h-4 w-4 text-[#D4AF37]" />
              <span>Create Draft Course</span>
            </h3>
            <input
              type="text"
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Course title..."
              className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100"
            />
            <input
              type="text"
              value={newSubtitle}
              onChange={(e) => setNewSubtitle(e.target.value)}
              placeholder="Subtitle (optional)"
              className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100"
            />
            <textarea
              rows={3}
              required
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="Course syllabus overview (min 10 chars)..."
              className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100"
            />
            <input
              type="text"
              value={newInstructor}
              onChange={(e) => setNewInstructor(e.target.value)}
              placeholder="Instructor name"
              className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 text-xs text-slate-100"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={newCurrency}
                onChange={(e) => setNewCurrency(e.target.value as 'INR' | 'USD')}
                className="rounded-lg border border-slate-800 bg-[#05070B] px-2.5 py-2 text-xs text-slate-100"
              >
                <option value="INR">INR (₹)</option>
                <option value="USD">USD ($)</option>
              </select>
              <input
                type="number"
                min="0"
                step="0.01"
                value={newPriceMajor}
                onChange={(e) => setNewPriceMajor(e.target.value)}
                placeholder="Price (major units)"
                className="rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 font-mono text-xs text-slate-100"
              />
            </div>
            <InteractiveButton
              type="submit"
              tone="gold"
              className="w-full rounded-lg bg-[#D4AF37] py-2 text-xs font-semibold text-[#05080E]"
            >
              Create Draft Course
            </InteractiveButton>
          </form>

          <div className="space-y-4 lg:col-span-8">
            <div className="flex flex-wrap gap-2">
              {courses.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedCourseId(c.id)}
                  className={`rounded-lg border px-3 py-1.5 text-xs ${
                    activeCourse?.id === c.id
                      ? 'border-[#D4AF37]/50 bg-[#D4AF37]/10 text-amber-100'
                      : 'border-slate-800 bg-[#0B1018] text-slate-300'
                  }`}
                >
                  {c.title} ({c.status})
                </button>
              ))}
            </div>

            {!activeCourse ? (
              <div className="rounded-xl border border-slate-800 bg-[#0B1018] p-8 text-center text-xs text-slate-500">
                No courses created yet. Public Courses remains empty until you publish a course here.
              </div>
            ) : (
              <div className="space-y-5 rounded-xl border border-slate-800 bg-[#0B1018] p-5">
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800/70 pb-4">
                  <div>
                    <div className="font-mono text-[11px] uppercase text-[#D4AF37]">
                      Status: {activeCourse.status} · {activeCourse.enrollmentsCount}{' '}
                      enrollments
                    </div>
                    <h3 className="mt-1 text-base font-semibold text-white">
                      {activeCourse.title}
                    </h3>
                    <div className="text-xs text-slate-400">
                      {fmtMoney(activeCourse.currency, activeCourse.priceMinor)}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        const prev = await apiRequest(
                          `/api/courses/${activeCourse.id}`
                        );
                        setStudentPreview(prev);
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-200 hover:border-slate-500"
                    >
                      <Eye className="h-3.5 w-3.5" />
                      <span>Preview</span>
                    </button>
                    {activeCourse.status !== 'published' ? (
                      <button
                        type="button"
                        onClick={() =>
                          void handleToggleCourseStatus(activeCourse.id, 'published')
                        }
                        className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-[#05080E]"
                      >
                        Publish Course
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          void handleToggleCourseStatus(activeCourse.id, 'draft')
                        }
                        className="rounded-lg border border-amber-400/50 px-3 py-1.5 text-xs text-amber-200"
                      >
                        Unpublish to Draft
                      </button>
                    )}
                  </div>
                </div>

                {/* Private Thumbnail Upload */}
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-800/70 bg-[#070A10] p-3 text-xs">
                  <div>
                    <div className="font-medium text-slate-200">
                      Course Thumbnail (Private Signed Asset)
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {activeCourse.thumbnailUrl ? 'Thumbnail uploaded' : 'No thumbnail yet'}
                    </div>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:border-[#D4AF37]">
                    <Upload className="h-3.5 w-3.5" />
                    <span>Upload Image</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleUploadThumbnail(activeCourse.id, f);
                      }}
                    />
                  </label>
                </div>

                {/* Add Module + Lesson */}
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div className="space-y-2 rounded-lg border border-slate-800/70 bg-[#070A10] p-3 text-xs">
                    <div className="font-semibold text-slate-200">Add Module</div>
                    <input
                      type="text"
                      value={moduleTitle}
                      onChange={(e) => setModuleTitle(e.target.value)}
                      placeholder="Module title..."
                      className="w-full rounded border border-slate-800 bg-[#05070B] px-2.5 py-1.5 text-xs text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        if (!moduleTitle.trim()) return;
                        await apiRequest(`/api/admin/courses/${activeCourse.id}/modules`, {
                          method: 'POST',
                          body: { title: moduleTitle },
                        });
                        setModuleTitle('');
                        await loadAll();
                      }}
                      className="rounded bg-slate-800 px-3 py-1.5 text-xs text-slate-100 hover:bg-slate-700"
                    >
                      Add Module
                    </button>
                  </div>

                  <div className="space-y-2 rounded-lg border border-slate-800/70 bg-[#070A10] p-3 text-xs">
                    <div className="font-semibold text-slate-200">Add Lesson</div>
                    <select
                      value={lessonModuleId}
                      onChange={(e) => setLessonModuleId(e.target.value)}
                      className="w-full rounded border border-slate-800 bg-[#05070B] px-2.5 py-1.5 text-xs text-slate-100"
                    >
                      <option value="">Default Module</option>
                      {activeCourse.modules.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.title}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={lessonTitle}
                      onChange={(e) => setLessonTitle(e.target.value)}
                      placeholder="Lesson title..."
                      className="w-full rounded border border-slate-800 bg-[#05070B] px-2.5 py-1.5 text-xs text-slate-100"
                    />
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min="1"
                        value={lessonDuration}
                        onChange={(e) => setLessonDuration(e.target.value)}
                        className="w-20 rounded border border-slate-800 bg-[#05070B] px-2 py-1 text-xs text-slate-100"
                      />
                      <span className="text-slate-400">min</span>
                      <label className="ml-2 flex items-center gap-1.5 text-slate-300">
                        <input
                          type="checkbox"
                          checked={lessonPreview}
                          onChange={(e) => setLessonPreview(e.target.checked)}
                        />
                        Free Preview
                      </label>
                    </div>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!lessonTitle.trim()) return;
                        await apiRequest(`/api/admin/courses/${activeCourse.id}/lessons`, {
                          method: 'POST',
                          body: {
                            moduleId: lessonModuleId,
                            title: lessonTitle,
                            durationMinutes: Number(lessonDuration || 10),
                            isFreePreview: lessonPreview,
                          },
                        });
                        setLessonTitle('');
                        await loadAll();
                      }}
                      className="rounded bg-slate-800 px-3 py-1.5 text-xs text-slate-100 hover:bg-slate-700"
                    >
                      Add Lesson
                    </button>
                  </div>
                </div>

                {/* Lessons List + Private Video Upload */}
                <div className="space-y-2 text-xs">
                  <div className="font-semibold text-slate-300">
                    Lessons ({activeCourse.lessons.length})
                  </div>
                  {activeCourse.lessons.map((l) => (
                    <div
                      key={l.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/70 bg-[#070A10] px-3 py-2"
                    >
                      <div>
                        <span className="font-medium text-slate-100">{l.title}</span>
                        <span className="ml-2 font-mono text-[11px] text-slate-500">
                          {l.durationMinutes}m ·{' '}
                          {l.isFreePreview ? 'Free Preview' : 'Enrolled Only'} ·{' '}
                          {l.videoAssetId ? 'Video Attached' : 'No Video'}
                        </span>
                      </div>
                      <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-slate-700 px-2.5 py-1 text-[11px] text-slate-200 hover:border-[#D4AF37]">
                        <Upload className="h-3 w-3" />
                        <span>Upload Video</span>
                        <input
                          type="file"
                          accept="video/mp4,video/webm,video/quicktime"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0];
                            if (f)
                              void handleUploadLessonVideo(activeCourse.id, l.id, f);
                          }}
                        />
                      </label>
                    </div>
                  ))}
                </div>

                {/* Grant / Revoke Enrollment */}
                <div className="flex flex-wrap items-center gap-2 border-t border-slate-800/70 pt-3 text-xs">
                  <select
                    value={grantUserId}
                    onChange={(e) => setGrantUserId(e.target.value)}
                    className="rounded-lg border border-slate-800 bg-[#05070B] px-3 py-1.5 text-xs text-slate-100"
                  >
                    <option value="">Select trader to grant/revoke...</option>
                    {users.map((u) => (
                      <option key={u.id} value={u.id}>
                        {u.email} (@{u.handle})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!grantUserId) return;
                      await apiRequest(
                        `/api/admin/courses/${activeCourse.id}/enrollments`,
                        { method: 'POST', body: { userId: grantUserId, status: 'active' } }
                      );
                      setNotice('Course enrollment granted.');
                      await loadAll();
                    }}
                    className="rounded-lg bg-emerald-500/20 px-3 py-1.5 text-emerald-300"
                  >
                    Grant Access
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!grantUserId) return;
                      await apiRequest(
                        `/api/admin/courses/${activeCourse.id}/enrollments`,
                        { method: 'POST', body: { userId: grantUserId, status: 'revoked' } }
                      );
                      setNotice('Course enrollment revoked.');
                      await loadAll();
                    }}
                    className="rounded-lg bg-red-500/20 px-3 py-1.5 text-red-300"
                  >
                    Revoke Access
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Student Preview Modal */}
      {studentPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="keepline-glass-card max-w-lg w-full rounded-2xl p-6 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs uppercase text-[#D4AF37]">
                Student View Preview
              </span>
              <button
                type="button"
                onClick={() => setStudentPreview(null)}
                className="text-xs text-slate-400 hover:text-white"
              >
                Close
              </button>
            </div>
            <h3 className="text-lg font-semibold text-white">
              {studentPreview.course?.title}
            </h3>
            <p className="text-xs text-slate-300">
              {studentPreview.course?.description}
            </p>
            <div className="text-xs text-slate-400">
              Modules: {studentPreview.modules?.length ?? 0} · Lessons:{' '}
              {studentPreview.lessons?.length ?? 0}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: USERS & ROLES */}
      {tab === 'users' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={userSearch}
              onChange={(e) => setUserSearch(e.target.value)}
              placeholder="Search email, handle, or display name..."
              className="flex-1 min-w-[220px] rounded-lg border border-slate-800 bg-[#0B1018] px-3 py-2 text-xs text-slate-100"
            />
            <select
              value={userRoleFilter}
              onChange={(e) => setUserRoleFilter(e.target.value)}
              className="rounded-lg border border-slate-800 bg-[#0B1018] px-3 py-2 text-xs text-slate-100"
            >
              <option value="all">All Roles</option>
              <option value="super_admin">Super Admin</option>
              <option value="admin">Admin</option>
              <option value="course_manager">Course Manager</option>
              <option value="community_moderator">Community Moderator</option>
              <option value="support_staff">Support Staff</option>
              <option value="member">Member</option>
            </select>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-[#0B1018] p-4">
            <table className="w-full min-w-[700px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2">User</th>
                  <th className="py-2">Role</th>
                  <th className="py-2">Status</th>
                  <th className="py-2">Security</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {users.map((u) => (
                  <tr key={u.id}>
                    <td className="py-2.5">
                      <div className="font-medium text-slate-100">{u.email}</div>
                      <div className="text-[11px] text-slate-500">
                        @{u.handle} · Lv.{u.level}
                      </div>
                    </td>
                    <td className="py-2.5">
                      {isSuperAdmin && u.id !== session.user.id ? (
                        <select
                          value={u.role}
                          onChange={async (e) => {
                            await apiRequest(`/api/admin/users/${u.id}/role`, {
                              method: 'PATCH',
                              body: { role: e.target.value },
                            });
                            setNotice(`Updated role for ${u.email}.`);
                            await loadAll();
                          }}
                          className="rounded border border-slate-700 bg-[#05070B] px-2 py-1 text-xs text-slate-200"
                        >
                          <option value="member">member</option>
                          <option value="support_staff">support_staff</option>
                          <option value="community_moderator">community_moderator</option>
                          <option value="course_manager">course_manager</option>
                          <option value="admin">admin</option>
                          <option value="super_admin">super_admin</option>
                        </select>
                      ) : (
                        <span className="font-mono text-slate-300">{u.role}</span>
                      )}
                    </td>
                    <td className="py-2.5 capitalize text-slate-300">{u.status}</td>
                    <td className="py-2.5 text-[11px] text-slate-400">
                      {u.emailVerified ? 'Verified' : 'Unverified'} ·{' '}
                      {u.mfaEnabled ? 'MFA On' : 'No MFA'}
                    </td>
                    <td className="py-2.5 text-right space-x-2">
                      <button
                        type="button"
                        onClick={async () => {
                          const detail = await apiRequest(`/api/admin/users/${u.id}`);
                          setInspectedUser(detail);
                        }}
                        className="rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:text-white"
                      >
                        Inspect
                      </button>
                      {u.id !== session.user.id && (
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest(`/api/admin/users/${u.id}/status`, {
                              method: 'PATCH',
                              body: {
                                status: u.status === 'active' ? 'suspended' : 'active',
                              },
                            });
                            await loadAll();
                          }}
                          className="rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-300 hover:text-white"
                        >
                          {u.status === 'active' ? 'Suspend' : 'Restore'}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {inspectedUser && (
            <div className="rounded-xl border border-[#D4AF37]/40 bg-[#0B1018] p-5 text-xs space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-white">
                  Inspector: {inspectedUser.user?.email}
                </span>
                <button
                  type="button"
                  onClick={() => setInspectedUser(null)}
                  className="text-slate-400 hover:text-white"
                >
                  Close
                </button>
              </div>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4 font-mono">
                <div>Equity: ${inspectedUser.tradingStats?.equity?.toFixed(2)}</div>
                <div>
                  Realized P&amp;L: ${inspectedUser.tradingStats?.realizedPnl?.toFixed(2)}
                </div>
                <div>
                  Lessons Done: {inspectedUser.learningStats?.lessonsCompleted}
                </div>
                <div>
                  Achievements: {inspectedUser.learningStats?.achievementsUnlocked}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 4: CONFIGURABLE ACADEMY XP RULES */}
      {tab === 'xp' && xpRules && (
        <form
          onSubmit={handleSaveXpRules}
          className="max-w-2xl space-y-4 rounded-xl border border-slate-800 bg-[#0B1018] p-5"
        >
          <h3 className="text-sm font-semibold text-slate-100">
            Configurable Academy XP Rewards
          </h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {(Object.keys(xpRules) as (keyof XpRulesConfig)[]).map((key) => (
              <div key={key}>
                <label className="mb-1 block font-mono text-[11px] text-slate-400">
                  {key}
                </label>
                <input
                  type="number"
                  min={5}
                  max={2000}
                  value={xpRules[key]}
                  onChange={(e) =>
                    setXpRules({ ...xpRules, [key]: Number(e.target.value) })
                  }
                  className="w-full rounded-lg border border-slate-800 bg-[#05070B] px-3 py-2 font-mono text-xs text-slate-100"
                />
              </div>
            ))}
          </div>
          <InteractiveButton
            type="submit"
            tone="gold"
            className="rounded-lg bg-[#D4AF37] px-4 py-2 text-xs font-semibold text-[#05080E]"
          >
            Save XP Parameters
          </InteractiveButton>
        </form>
      )}

      {/* TAB 5: MODERATION, WAITLIST & AUDIT LOGS */}
      {tab === 'moderation' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-800 bg-[#0B1018] p-5">
            <h3 className="mb-3 text-sm font-semibold text-slate-100">
              Moderation Queue ({reports.length})
            </h3>
            {reports.length === 0 ? (
              <p className="text-xs text-slate-500">No reports filed.</p>
            ) : (
              <div className="space-y-2 text-xs">
                {reports.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between rounded-lg border border-slate-800/70 bg-[#070A10] px-3 py-2"
                  >
                    <div>
                      <div className="text-slate-200">
                        {r.targetType} · {r.status}
                      </div>
                      <div className="text-[11px] text-slate-500">{r.reason}</div>
                    </div>
                    {r.status === 'open' && (
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest(`/api/admin/reports/${r.id}`, {
                              method: 'PATCH',
                              body: { action: 'hide_target' },
                            });
                            await loadAll();
                          }}
                          className="rounded bg-red-500/20 px-2 py-1 text-[11px] text-red-300"
                        >
                          Hide
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await apiRequest(`/api/admin/reports/${r.id}`, {
                              method: 'PATCH',
                              body: { action: 'dismiss' },
                            });
                            await loadAll();
                          }}
                          className="rounded border border-slate-700 px-2 py-1 text-[11px] text-slate-300"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            <h3 className="mt-6 mb-2 text-sm font-semibold text-slate-100">
              Course Waitlist Signups ({waitlist.length})
            </h3>
            <div className="max-h-36 space-y-1 overflow-y-auto font-mono text-[11px] text-slate-400">
              {waitlist.length === 0 ? (
                <span>No waitlist entries yet.</span>
              ) : (
                waitlist.map((w) => (
                  <div key={w.id}>
                    {w.email} · {new Date(w.createdAt).toLocaleDateString()}
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-[#0B1018] p-5">
            <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-100">
              <Activity className="h-4 w-4 text-[#D4AF37]" />
              <span>Immutable Security &amp; Audit Log</span>
            </div>
            <div className="max-h-96 space-y-1.5 overflow-y-auto font-mono text-[11px] text-slate-400">
              {auditLogs.map((log) => (
                <div
                  key={log.id}
                  className="rounded border border-slate-800/50 bg-[#070A10] px-2.5 py-1.5"
                >
                  <span className="text-slate-500">
                    [{log.createdAt.slice(0, 19).replace('T', ' ')}]
                  </span>{' '}
                  <span className="text-[#D4AF37]">{log.action}</span> —{' '}
                  <span className="text-slate-300">{log.details}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
