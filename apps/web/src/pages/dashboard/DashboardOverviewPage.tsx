import type { DashboardResponse } from '@avp/shared';
import { formatPaise } from '@avp/shared';
import { useQuery } from '@tanstack/react-query';
import { BookOpen, CircleCheck, LifeBuoy, PlayCircle } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Link } from 'react-router';
import { ButtonLink } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { Skeleton } from '../../components/ui/Skeleton';
import { useAuth } from '../../features/auth/hooks';
import { lessonPath } from '../../features/learning/paths';
import { ProgressBar } from '../../features/learning/ProgressBar';
import { fetchDashboard } from '../../features/student/api';
import { OrderStatusBadge } from '../../features/student/labels';
import { studentKeys } from '../../features/student/query-keys';
import { usePageTitle } from '../../hooks/usePageTitle';
import { formatDateTime } from '../../lib/dates';
import { formatClock } from '../../lib/duration';

function StatTile({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: number;
  icon: LucideIcon;
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border bg-surface p-4">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-light text-primary">
        <Icon aria-hidden="true" className="size-5" />
      </span>
      <div className="flex flex-col-reverse">
        <dt className="text-sm text-muted">{label}</dt>
        <dd className="text-2xl font-bold text-ink tabular-nums">{value}</dd>
      </div>
    </div>
  );
}

function ContinueCard({ item }: { item: NonNullable<DashboardResponse['continueLearning']> }) {
  return (
    <section
      aria-labelledby="continue-heading"
      className="flex flex-col gap-4 rounded-xl border border-border bg-surface p-4 sm:p-6"
    >
      <div>
        <h2 id="continue-heading" className="text-sm font-semibold text-muted">
          Continue learning
        </h2>
        <p className="mt-1 text-lg font-semibold text-ink">{item.courseTitle}</p>
        <p className="text-sm text-muted">
          {item.lessonTitle}
          {item.positionSeconds > 0 && ` · stopped at ${formatClock(item.positionSeconds)}`}
        </p>
      </div>
      <div className="flex flex-col gap-1">
        <ProgressBar value={item.progressPercent} label={`${item.courseTitle} progress`} />
        <p className="text-xs text-muted">{item.progressPercent}% complete</p>
      </div>
      <div>
        <ButtonLink to={lessonPath(item.courseId, item.lessonId, item.courseSlug)}>
          <PlayCircle aria-hidden="true" className="size-4" />
          Continue
        </ButtonLink>
      </div>
    </section>
  );
}

function Overview({ data }: { data: DashboardResponse }) {
  const { counts } = data;
  return (
    <div className="flex flex-col gap-8">
      <dl className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Active courses" value={counts.activeCourses} icon={BookOpen} />
        <StatTile label="In progress" value={counts.inProgressCourses} icon={PlayCircle} />
        <StatTile label="Completed" value={counts.completedCourses} icon={CircleCheck} />
        <StatTile label="Open support tickets" value={counts.openTickets} icon={LifeBuoy} />
      </dl>

      {data.continueLearning ? (
        <ContinueCard item={data.continueLearning} />
      ) : (
        <EmptyState
          icon={BookOpen}
          title={counts.activeCourses > 0 ? 'Start your first lesson' : 'No courses yet'}
          description={
            counts.activeCourses > 0
              ? 'Open one of your courses to begin.'
              : 'Browse the catalogue to find a course.'
          }
          action={
            counts.activeCourses > 0 ? (
              <ButtonLink to="/dashboard/courses">My courses</ButtonLink>
            ) : (
              <ButtonLink to="/courses">Browse courses</ButtonLink>
            )
          }
        />
      )}

      <div className="grid gap-8 xl:grid-cols-2">
        <section aria-labelledby="recent-lessons-heading" className="flex flex-col gap-3">
          <h2 id="recent-lessons-heading" className="text-lg font-semibold text-ink">
            Recent lessons
          </h2>
          {data.recentLessons.length === 0 ? (
            <p className="text-sm text-muted">Lessons you watch will appear here.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
              {data.recentLessons.map((lesson) => (
                <li key={lesson.lessonId} className="flex items-center gap-3 px-4 py-3">
                  {lesson.completed ? (
                    <CircleCheck aria-hidden="true" className="size-5 shrink-0 text-success" />
                  ) : (
                    <PlayCircle aria-hidden="true" className="size-5 shrink-0 text-muted" />
                  )}
                  <span className="min-w-0 flex-1">
                    <Link
                      to={lessonPath(lesson.courseId, lesson.lessonId)}
                      className="font-medium text-ink hover:text-primary hover:underline"
                    >
                      {lesson.lessonTitle}
                    </Link>
                    {lesson.completed && <span className="sr-only"> (completed)</span>}
                    <span className="block text-xs text-muted">
                      {lesson.courseTitle} · {formatDateTime(lesson.lastWatchedAt)}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="recent-purchases-heading" className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <h2 id="recent-purchases-heading" className="text-lg font-semibold text-ink">
              Recent purchases
            </h2>
            <Link
              to="/dashboard/purchases"
              className="text-sm font-semibold text-primary hover:underline"
            >
              All purchases
            </Link>
          </div>
          {data.recentPurchases.length === 0 ? (
            <p className="text-sm text-muted">You haven't bought anything yet.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
              {data.recentPurchases.map((order) => (
                <li key={order.id} className="flex items-center gap-3 px-4 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-ink">
                      {order.items.map((item) => item.courseTitle).join(', ')}
                    </span>
                    <span className="block text-xs text-muted">
                      {order.orderNumber} · {formatDateTime(order.createdAt)}
                    </span>
                  </span>
                  <span className="text-sm font-semibold text-ink tabular-nums">
                    {formatPaise(order.totalPaise)}
                  </span>
                  <OrderStatusBadge status={order.status} />
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

/** /dashboard — the student's overview (GET /me/dashboard). */
export function DashboardOverviewPage() {
  usePageTitle('My learning');
  const { user } = useAuth();
  const dashboard = useQuery({ queryKey: studentKeys.dashboard, queryFn: fetchDashboard });

  return (
    <div className="flex flex-col gap-6">
      <div>
        <h1 className="text-2xl font-bold text-ink">My learning</h1>
        {user && <p className="mt-1 text-muted">Welcome back, {user.name}.</p>}
      </div>
      {dashboard.isPending ? (
        <div role="status" className="flex flex-col gap-4">
          <span className="sr-only">Loading your dashboard</span>
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-40 w-full" />
        </div>
      ) : dashboard.isError ? (
        <ErrorState
          title="We couldn't load your dashboard"
          message="Check your connection and try again."
          onRetry={() => void dashboard.refetch()}
        />
      ) : (
        <Overview data={dashboard.data} />
      )}
    </div>
  );
}
