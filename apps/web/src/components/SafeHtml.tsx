import { cn } from '../lib/cn';

/**
 * Class names that style sanitized rich text (the allow-list in docs/SECURITY.md §6) without a
 * typography plugin.
 */
export const RICH_TEXT_CLASSES = cn(
  'text-base leading-relaxed text-ink',
  '[&_p]:my-3 [&_h2]:mt-6 [&_h2]:mb-2 [&_h2]:text-xl [&_h2]:font-semibold',
  '[&_h3]:mt-5 [&_h3]:mb-2 [&_h3]:text-lg [&_h3]:font-semibold [&_h4]:mt-4 [&_h4]:font-semibold',
  '[&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-6',
  '[&_li]:my-1 [&_a]:font-medium [&_a]:text-primary [&_a]:underline',
  '[&_blockquote]:my-4 [&_blockquote]:border-l-4 [&_blockquote]:border-border [&_blockquote]:pl-4 [&_blockquote]:text-muted',
  '[&_code]:rounded [&_code]:bg-background [&_code]:px-1 [&_code]:text-sm',
  '[&_pre]:my-4 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-background [&_pre]:p-4',
  '[&_hr]:my-6 [&_hr]:border-border [&_img]:my-4 [&_img]:h-auto [&_img]:max-w-full [&_img]:rounded-lg',
  '[&>:first-child]:mt-0 [&>:last-child]:mb-0 break-words',
);

interface SafeHtmlProps {
  /**
   * HTML that the API has already sanitized (e.g. `descriptionHtml` from a course response).
   * Never pass text the user typed in this browser: it has not been through the sanitizer.
   */
  html: string;
  className?: string;
}

/**
 * The only place the app renders HTML (docs/SECURITY.md §6). The server sanitizes rich text on
 * write against a strict allow-list; this component just renders that result.
 */
export function SafeHtml({ html, className }: SafeHtmlProps) {
  return (
    <div className={cn(RICH_TEXT_CLASSES, className)} dangerouslySetInnerHTML={{ __html: html }} />
  );
}
