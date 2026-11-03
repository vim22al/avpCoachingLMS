import type { LearnCourse } from '@avp/shared';
import { ChevronDown, CircleCheck, Circle, FileText, PlayCircle } from 'lucide-react';
import { useId, useState } from 'react';
import { NavLink } from 'react-router';
import { cn } from '../../lib/cn';
import { formatClock } from '../../lib/duration';
import { lessonPath } from './paths';
import { ProgressBar } from './ProgressBar';

/**
 * The course's lessons beside the player, with a tick for each completed lesson and the
 * course percentage. On small screens it is collapsed behind a toggle.
 */
export function CurriculumSidebar({ course }: { course: LearnCourse }) {
  const [open, setOpen] = useState(false);
  const listId = useId();

  return (
    <nav
      aria-label="Course content"
      className="flex flex-col overflow-hidden rounded-xl border border-border bg-surface"
    >
      <div className="flex flex-col gap-2 border-b border-border p-4">
        <p className="text-sm font-semibold text-ink">
          {course.progressPercent}% complete
          <span className="font-normal text-muted">
            {' '}
            · {course.completedLessons} of {course.totalLessons} lessons
          </span>
        </p>
        <ProgressBar value={course.progressPercent} label="Course progress" />
        <button
          type="button"
          aria-expanded={open}
          aria-controls={listId}
          onClick={() => setOpen((value) => !value)}
          className="flex min-h-11 items-center justify-between gap-2 text-sm font-semibold text-primary lg:hidden"
        >
          {open ? 'Hide lessons' : 'Show lessons'}
          <ChevronDown
            aria-hidden="true"
            className={cn('size-5 transition-transform', open && 'rotate-180')}
          />
        </button>
      </div>
      <div id={listId} className={cn('max-h-[70dvh] overflow-y-auto lg:block', !open && 'hidden')}>
        {course.sections.map((section) => (
          <section key={section.id} aria-label={section.title}>
            <h3 className="bg-background/60 px-4 py-2 text-xs font-semibold tracking-wide text-muted uppercase">
              {section.title}
            </h3>
            <ul>
              {section.lessons.map((lesson) => {
                const done = lesson.progress?.completed === true;
                const TypeIcon = lesson.type === 'VIDEO' ? PlayCircle : FileText;
                return (
                  <li key={lesson.id}>
                    <NavLink
                      to={lessonPath(course.course.id, lesson.id)}
                      aria-label={done ? `${lesson.title} (completed)` : lesson.title}
                      className={({ isActive }) =>
                        cn(
                          'flex min-h-11 items-center gap-3 px-4 py-2 text-sm',
                          isActive
                            ? 'bg-primary-light font-semibold text-primary'
                            : 'text-ink hover:bg-background',
                        )
                      }
                    >
                      {done ? (
                        <CircleCheck aria-hidden="true" className="size-5 shrink-0 text-success" />
                      ) : (
                        <Circle aria-hidden="true" className="size-5 shrink-0 text-border" />
                      )}
                      <span className="min-w-0 flex-1">{lesson.title}</span>
                      <TypeIcon aria-hidden="true" className="size-4 shrink-0 text-muted" />
                      {lesson.durationSeconds !== null && (
                        <span className="shrink-0 text-xs text-muted tabular-nums">
                          {formatClock(lesson.durationSeconds)}
                        </span>
                      )}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </nav>
  );
}
