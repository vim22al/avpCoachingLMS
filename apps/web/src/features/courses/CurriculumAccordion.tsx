import type { PublicCurriculumSection } from '@avp/shared';
import { ChevronDown, FileText, PlayCircle } from 'lucide-react';
import { useId, useState } from 'react';
import { Link } from 'react-router';
import { Badge } from '../../components/ui/Badge';
import { cn } from '../../lib/cn';
import { formatClock, formatTotalDuration, pluralize } from '../../lib/duration';

function sectionSeconds(section: PublicCurriculumSection): number {
  return section.lessons.reduce((sum, lesson) => sum + (lesson.durationSeconds ?? 0), 0);
}

interface CurriculumAccordionProps {
  sections: PublicCurriculumSection[];
  /** Where a lesson opens (e.g. the player for preview lessons), or null when it can't. */
  lessonHref?: (lesson: PublicCurriculumSection['lessons'][number]) => string | null;
}

/**
 * The course curriculum: one disclosure button per section (WAI-ARIA accordion pattern without
 * single-open, so several sections can be compared). The first section starts open.
 */
export function CurriculumAccordion({ sections, lessonHref }: CurriculumAccordionProps) {
  const baseId = useId();
  const [open, setOpen] = useState<ReadonlySet<string>>(
    () => new Set(sections[0] ? [sections[0].id] : []),
  );
  const allOpen = sections.length > 0 && sections.every((section) => open.has(section.id));

  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="flex flex-col gap-3">
      {sections.length > 1 && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() =>
              setOpen(allOpen ? new Set() : new Set(sections.map((section) => section.id)))
            }
            className="min-h-11 text-sm font-semibold text-primary hover:underline"
          >
            {allOpen ? 'Collapse all sections' : 'Expand all sections'}
          </button>
        </div>
      )}
      <ul className="flex flex-col divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
        {sections.map((section, index) => {
          const isOpen = open.has(section.id);
          const panelId = `${baseId}-panel-${index}`;
          const duration = formatTotalDuration(sectionSeconds(section));
          return (
            <li key={section.id}>
              <h3>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={panelId}
                  onClick={() => toggle(section.id)}
                  className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left hover:bg-background"
                >
                  <ChevronDown
                    aria-hidden="true"
                    className={cn(
                      'size-5 shrink-0 text-muted transition-transform',
                      isOpen && 'rotate-180',
                    )}
                  />
                  <span className="flex-1 font-semibold text-ink">{section.title}</span>
                  <span className="shrink-0 text-sm text-muted">
                    {pluralize(section.lessons.length, 'lesson')}
                    {duration && ` · ${duration}`}
                  </span>
                </button>
              </h3>
              <div
                id={panelId}
                hidden={!isOpen}
                className="border-t border-border bg-background/50"
              >
                <ul className="flex flex-col">
                  {section.lessons.map((lesson) => {
                    const Icon = lesson.type === 'VIDEO' ? PlayCircle : FileText;
                    const href = lessonHref?.(lesson) ?? null;
                    return (
                      <li key={lesson.id} className="flex items-center gap-3 px-4 py-3 text-sm">
                        <Icon aria-hidden="true" className="size-4 shrink-0 text-muted" />
                        <span className="sr-only">
                          {lesson.type === 'VIDEO' ? 'Video lesson: ' : 'Text lesson: '}
                        </span>
                        {href ? (
                          <Link
                            to={href}
                            className="min-w-0 flex-1 font-medium text-primary hover:underline"
                          >
                            {lesson.title}
                          </Link>
                        ) : (
                          <span className="min-w-0 flex-1 text-ink">{lesson.title}</span>
                        )}
                        {lesson.isPreview && <Badge variant="primary">Preview</Badge>}
                        {lesson.durationSeconds !== null && (
                          <span className="shrink-0 text-muted tabular-nums">
                            <span className="sr-only">Duration </span>
                            {formatClock(lesson.durationSeconds)}
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
