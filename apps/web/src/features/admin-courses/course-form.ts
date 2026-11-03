import type {
  AccessPolicy,
  AdminCourseDetail,
  CourseFaq,
  CourseVisibility,
  UpdateCourseInput,
} from '@avp/shared';
import { fromDateTimeLocal, toDateTimeLocal } from '../../lib/dates';
import type { FieldErrors } from '../../lib/form-errors';
import { paiseToRupees, rupeesToPaise } from '../../lib/money';

/** What the details form edits: strings for inputs, prices in rupees. */
export interface CourseFormState {
  title: string;
  slug: string;
  subtitle: string;
  shortDescription: string;
  descriptionHtml: string;
  visibility: CourseVisibility;
  price: string;
  salePrice: string;
  accessPolicy: AccessPolicy;
  accessDays: string;
  accessEndsAt: string;
  allowRepurchase: boolean;
  learningOutcomes: string[];
  requirements: string[];
  targetAudience: string[];
  faqs: CourseFaq[];
  seoTitle: string;
  seoDescription: string;
  categoryIds: string[];
}

type CourseValues = Required<
  Pick<
    UpdateCourseInput,
    | 'title'
    | 'slug'
    | 'subtitle'
    | 'shortDescription'
    | 'descriptionHtml'
    | 'visibility'
    | 'pricePaise'
    | 'salePricePaise'
    | 'accessPolicy'
    | 'accessDays'
    | 'accessEndsAt'
    | 'allowRepurchase'
    | 'learningOutcomes'
    | 'requirements'
    | 'targetAudience'
    | 'faqs'
    | 'seoTitle'
    | 'seoDescription'
    | 'categoryIds'
  >
>;

/** API field names the form shows errors for (anything else goes in the form-level alert). */
export const COURSE_FORM_FIELDS = [
  'title',
  'slug',
  'subtitle',
  'shortDescription',
  'descriptionHtml',
  'visibility',
  'pricePaise',
  'salePricePaise',
  'accessPolicy',
  'accessDays',
  'accessEndsAt',
  'allowRepurchase',
  'learningOutcomes',
  'requirements',
  'targetAudience',
  'faqs',
  'seoTitle',
  'seoDescription',
  'categoryIds',
] as const satisfies ReadonlyArray<keyof CourseValues>;

export function toFormState(course: AdminCourseDetail): CourseFormState {
  return {
    title: course.title,
    slug: course.slug,
    subtitle: course.subtitle ?? '',
    shortDescription: course.shortDescription,
    descriptionHtml: course.descriptionHtml,
    visibility: course.visibility,
    price: paiseToRupees(course.pricePaise),
    salePrice: paiseToRupees(course.salePricePaise),
    accessPolicy: course.accessPolicy,
    accessDays: course.accessDays === null ? '' : String(course.accessDays),
    accessEndsAt: toDateTimeLocal(course.accessEndsAt),
    allowRepurchase: course.allowRepurchase,
    learningOutcomes: course.learningOutcomes,
    requirements: course.requirements,
    targetAudience: course.targetAudience,
    faqs: course.faqs,
    seoTitle: course.seoTitle ?? '',
    seoDescription: course.seoDescription ?? '',
    categoryIds: course.categories.map((category) => category.id),
  };
}

/** The list fields whose blank rows are dropped before saving. */
export const LIST_FIELDS = ['learningOutcomes', 'requirements', 'targetAudience', 'faqs'] as const;
type ListField = (typeof LIST_FIELDS)[number];

/**
 * For each list field, the form row of every item sent to the API: `[0, 2]` means sent item 0
 * is form row 0 and sent item 1 is form row 2 (row 1 was blank).
 */
export type ListIndexMaps = Record<ListField, number[]>;

const isBlankText = (item: string) => item.trim() === '';
const isBlankFaq = (faq: CourseFaq) => faq.question.trim() === '' && faq.answer.trim() === '';

function keptRows<T>(items: readonly T[], isBlank: (item: T) => boolean): number[] {
  return items.flatMap((item, index) => (isBlank(item) ? [] : [index]));
}

/** The items at `rows` (indexes from `keptRows` on the same list). */
const pick = <T>(items: readonly T[], rows: number[]): T[] =>
  rows.flatMap((row) => (row < items.length ? [items[row] as T] : []));

/**
 * Error paths such as `faqs.0.answer` index the list that was sent (blank rows dropped); this
 * rewrites them to the form's rows so each error shows under the row it is about.
 */
export function toFormRowErrors(errors: FieldErrors, maps: ListIndexMaps): FieldErrors {
  const result: FieldErrors = {};
  for (const [path, message] of Object.entries(errors)) {
    const match = /^(learningOutcomes|requirements|targetAudience|faqs)\.(\d+)(.*)$/.exec(path);
    const row = match ? maps[match[1] as ListField][Number(match[2])] : undefined;
    result[match && row !== undefined ? `${match[1]}.${row}${match[3]}` : path] = message;
  }
  return result;
}

/**
 * Converts the form to API values. Blank list rows are dropped (`indexMaps` records which form
 * row each sent item came from); prices that can't be read as rupees come back as errors (keyed
 * by the API field, like server errors).
 */
export function toCourseValues(state: CourseFormState): {
  values: CourseValues;
  errors: FieldErrors;
  indexMaps: ListIndexMaps;
} {
  const errors: FieldErrors = {};
  const indexMaps: ListIndexMaps = {
    learningOutcomes: keptRows(state.learningOutcomes, isBlankText),
    requirements: keptRows(state.requirements, isBlankText),
    targetAudience: keptRows(state.targetAudience, isBlankText),
    faqs: keptRows(state.faqs, isBlankFaq),
  };

  const price = rupeesToPaise(state.price);
  if (!price.ok) errors.pricePaise = price.message;
  else if (price.paise === null) errors.pricePaise = 'Enter a price (0 for a free course)';

  const salePrice = rupeesToPaise(state.salePrice);
  if (!salePrice.ok) errors.salePricePaise = salePrice.message;

  let accessDays: number | null = null;
  if (state.accessPolicy === 'DAYS_AFTER_ENROLLMENT') {
    const days = Number(state.accessDays);
    if (state.accessDays.trim() === '' || !Number.isInteger(days) || days < 1) {
      errors.accessDays = 'Enter a whole number of days';
    } else {
      accessDays = days;
    }
  }

  let accessEndsAt: string | null = null;
  if (state.accessPolicy === 'FIXED_DATE') {
    accessEndsAt = fromDateTimeLocal(state.accessEndsAt);
    if (!accessEndsAt) errors.accessEndsAt = 'Choose the date access ends';
  }

  return {
    values: {
      title: state.title,
      slug: state.slug,
      subtitle: state.subtitle,
      shortDescription: state.shortDescription,
      descriptionHtml: state.descriptionHtml,
      visibility: state.visibility,
      pricePaise: price.ok ? (price.paise ?? 0) : 0,
      salePricePaise: salePrice.ok ? salePrice.paise : null,
      accessPolicy: state.accessPolicy,
      accessDays,
      accessEndsAt,
      allowRepurchase: state.allowRepurchase,
      learningOutcomes: pick(state.learningOutcomes, indexMaps.learningOutcomes),
      requirements: pick(state.requirements, indexMaps.requirements),
      targetAudience: pick(state.targetAudience, indexMaps.targetAudience),
      faqs: pick(state.faqs, indexMaps.faqs),
      seoTitle: state.seoTitle,
      seoDescription: state.seoDescription,
      categoryIds: state.categoryIds,
    },
    errors,
    indexMaps,
  };
}

function comparable(key: keyof CourseValues, value: unknown): string {
  if (key === 'categoryIds' && Array.isArray(value)) {
    return JSON.stringify((value as string[]).toSorted());
  }
  if (typeof value === 'string') return JSON.stringify(value.trim());
  // '' and null both mean "no subtitle/SEO text".
  return JSON.stringify(value ?? '');
}

/** Only the fields that differ from the saved course, so a PATCH never rewrites the rest. */
export function changedValues(
  values: CourseValues,
  course: AdminCourseDetail,
): Partial<CourseValues> {
  const saved = toCourseValues(toFormState(course)).values;
  const changes: Partial<Record<keyof CourseValues, unknown>> = {};
  for (const key of COURSE_FORM_FIELDS) {
    if (comparable(key, values[key]) !== comparable(key, saved[key])) changes[key] = values[key];
  }
  return changes as Partial<CourseValues>;
}
