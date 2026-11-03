import { cn } from '../../lib/cn';

export interface ChartSeries {
  key: string;
  label: string;
  /** Tailwind fill class for the bars and the legend swatch, e.g. `fill-primary`. */
  fillClass: string;
  /** Matching background class for the legend swatch. */
  swatchClass: string;
  values: number[];
}

interface BarChartProps {
  /** Names the chart for screen readers (the table below it holds the same numbers). */
  title: string;
  /** One label per period, in order. */
  labels: string[];
  series: ChartSeries[];
  /** How a value reads in tooltips (e.g. rupees). */
  format: (value: number) => string;
  className?: string;
}

const HEIGHT = 180;
const AXIS = 24;
const BAR_GAP = 2;
const GROUP_PADDING = 8;

/**
 * A small grouped bar chart in plain SVG (no chart library). It is a picture of the data table
 * that always accompanies it: the SVG is one labelled image, each bar has a tooltip, and the
 * exact numbers are in the table for screen readers and copying.
 */
export function BarChart({ title, labels, series, format, className }: BarChartProps) {
  const max = Math.max(0, ...series.flatMap((item) => item.values.map((value) => Math.abs(value))));
  const barWidth = series.length > 2 ? 10 : 14;
  const groupWidth = series.length * (barWidth + BAR_GAP) + GROUP_PADDING * 2;
  const width = Math.max(640, labels.length * groupWidth);
  // Label every nth period so the axis never crowds.
  const labelEvery = Math.max(1, Math.ceil((labels.length * 64) / width));
  const scale = (value: number) => (max === 0 ? 0 : (Math.abs(value) / max) * (HEIGHT - 8));

  return (
    <figure className={cn('flex flex-col gap-3', className)}>
      {/* Focusable so keyboard users can scroll a wide chart sideways. */}
      <div
        className="overflow-x-auto"
        role="region"
        aria-label={`${title} chart, scrolls sideways`}
        tabIndex={0}
      >
        <svg
          role="img"
          aria-label={`${title} (chart). The same figures are in the table below.`}
          viewBox={`0 0 ${width} ${HEIGHT + AXIS}`}
          width={width}
          height={HEIGHT + AXIS}
          className="max-w-none"
        >
          <line
            x1={0}
            x2={width}
            y1={HEIGHT}
            y2={HEIGHT}
            className="stroke-border"
            strokeWidth={1}
          />
          {labels.map((label, index) => {
            const groupX = index * (width / Math.max(labels.length, 1));
            const offset = (width / Math.max(labels.length, 1) - groupWidth) / 2 + GROUP_PADDING;
            return (
              <g key={`${label}-${index}`} data-testid="chart-period">
                {series.map((item, seriesIndex) => {
                  const value = item.values[index] ?? 0;
                  const barHeight = scale(value);
                  return (
                    <rect
                      key={item.key}
                      x={groupX + offset + seriesIndex * (barWidth + BAR_GAP)}
                      y={HEIGHT - barHeight}
                      width={barWidth}
                      height={barHeight}
                      rx={2}
                      className={item.fillClass}
                    >
                      <title>{`${label} · ${item.label}: ${format(value)}`}</title>
                    </rect>
                  );
                })}
                {index % labelEvery === 0 && (
                  <text
                    x={groupX + width / Math.max(labels.length, 1) / 2}
                    y={HEIGHT + 16}
                    textAnchor="middle"
                    className="fill-muted text-[10px]"
                  >
                    {label}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
      </div>
      <figcaption className="flex flex-wrap gap-4 text-sm text-muted">
        {series.map((item) => (
          <span key={item.key} className="inline-flex items-center gap-2">
            <span aria-hidden="true" className={cn('size-3 rounded-sm', item.swatchClass)} />
            {item.label}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
