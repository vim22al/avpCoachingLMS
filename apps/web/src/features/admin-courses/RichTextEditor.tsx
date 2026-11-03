import { useLayoutEffect, useRef, useState } from 'react';
import { SafeHtml } from '../../components/SafeHtml';
import { Textarea, type FieldControlProps } from '../../components/ui/Input';

// A deliberately small editor (no WYSIWYG dependency): the admin edits limited HTML in a
// textarea, the toolbar wraps the selection in allowed tags, and the server sanitizes whatever
// is saved against the allow-list in docs/SECURITY.md §6. The preview shows the *saved*,
// server-sanitized version, so unsanitized input never reaches SafeHtml.

interface Format {
  label: string;
  /** Short text on the button. */
  text: string;
  before: string;
  after: string;
  /** Inserted when nothing is selected. */
  placeholder: string;
}

const FORMATS: Format[] = [
  { label: 'Paragraph', text: 'P', before: '<p>', after: '</p>', placeholder: 'Paragraph' },
  { label: 'Heading', text: 'H2', before: '<h2>', after: '</h2>', placeholder: 'Heading' },
  { label: 'Subheading', text: 'H3', before: '<h3>', after: '</h3>', placeholder: 'Subheading' },
  { label: 'Bold', text: 'B', before: '<strong>', after: '</strong>', placeholder: 'bold text' },
  { label: 'Italic', text: 'I', before: '<em>', after: '</em>', placeholder: 'italic text' },
  {
    label: 'Bulleted list',
    text: '• List',
    before: '<ul>\n  <li>',
    after: '</li>\n</ul>',
    placeholder: 'List item',
  },
  {
    label: 'Numbered list',
    text: '1. List',
    before: '<ol>\n  <li>',
    after: '</li>\n</ol>',
    placeholder: 'List item',
  },
  {
    label: 'Link',
    text: 'Link',
    before: '<a href="https://">',
    after: '</a>',
    placeholder: 'link text',
  },
];

interface RichTextEditorProps extends FieldControlProps {
  value: string;
  onChange: (value: string) => void;
  /** The saved, server-sanitized HTML for the preview. */
  savedHtml?: string;
  rows?: number;
}

export function RichTextEditor({
  value,
  onChange,
  savedHtml,
  rows = 10,
  ...field
}: RichTextEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [selection, setSelection] = useState<[number, number] | null>(null);
  const [showPreview, setShowPreview] = useState(false);

  // Put the caret around the inserted text once React has rendered the new value.
  useLayoutEffect(() => {
    if (!selection || !textareaRef.current) return;
    textareaRef.current.focus();
    textareaRef.current.setSelectionRange(selection[0], selection[1]);
  }, [selection]);

  const apply = (format: Format) => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selected = value.slice(start, end) || format.placeholder;
    onChange(value.slice(0, start) + format.before + selected + format.after + value.slice(end));
    const selectionStart = start + format.before.length;
    setSelection([selectionStart, selectionStart + selected.length]);
  };

  return (
    <div className="flex flex-col gap-2">
      <div
        role="toolbar"
        aria-label="Formatting"
        aria-controls={field.id}
        className="flex flex-wrap gap-1"
      >
        {FORMATS.map((format) => (
          <button
            key={format.label}
            type="button"
            title={format.label}
            aria-label={format.label}
            onClick={() => apply(format)}
            className="h-11 min-w-11 rounded-md border border-border bg-surface px-2 text-sm font-semibold text-ink hover:bg-background sm:h-9 sm:min-w-9"
          >
            {format.text}
          </button>
        ))}
        {savedHtml !== undefined && (
          <button
            type="button"
            aria-pressed={showPreview}
            onClick={() => setShowPreview((shown) => !shown)}
            className="ml-auto h-11 rounded-md px-2 text-sm font-semibold text-primary hover:underline sm:h-9"
          >
            {showPreview ? 'Hide saved preview' : 'Show saved preview'}
          </button>
        )}
      </div>
      <Textarea
        {...field}
        ref={textareaRef}
        rows={rows}
        value={value}
        spellCheck
        className="font-mono"
        onChange={(event) => onChange(event.target.value)}
      />
      {showPreview && savedHtml !== undefined && (
        <div className="rounded-lg border border-dashed border-border bg-background p-4">
          <p className="mb-2 text-xs font-semibold tracking-wide text-muted uppercase">
            Saved version, as students see it
          </p>
          {savedHtml ? (
            <SafeHtml html={savedHtml} />
          ) : (
            <p className="text-sm text-muted">Nothing saved yet.</p>
          )}
        </div>
      )}
    </div>
  );
}
