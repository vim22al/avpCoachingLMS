/** Data each template needs. Links carry one-time tokens and are therefore secret. */
export interface EmailTemplateData {
  // No name: the address is unproven and the name is whatever the registrant typed.
  'auth.verify-email': { link: string };
  'auth.password-reset': { name: string; link: string };
  'auth.device-reset': { name: string; link: string };
  'auth.password-changed': { name: string };
  // Purchase emails (Phase 8). Amounts arrive already formatted ("₹4,999").
  'payment.purchase-success': {
    name: string;
    orderNumber: string;
    courseTitle: string;
    amount: string;
    courseUrl: string;
  };
  'payment.failed': { name: string; orderNumber: string; courseTitle: string; retryUrl: string };
  // Money captured but no enrollment could be created (e.g. the student already had access);
  // the order is listed on the admin overview until someone refunds or enrolls.
  'payment.received-no-access': {
    name: string;
    orderNumber: string;
    courseTitle: string;
    amount: string;
  };
  // Support reply (Phase 9). Contact-form tickets have no account, so the reply text is in the
  // email; `ticketUrl` is set only for tickets of a signed-up student.
  'support.reply': { name: string; subject: string; reply: string; ticketUrl: string | null };
  // Phase 10, all queued through the outbox. Dates arrive formatted ("15 Nov 2026", IST).
  'enrollment.confirmed': {
    name: string;
    courseId: string;
    courseTitle: string;
    /** Null = lifetime access. */
    expiresOn: string | null;
  };
  'enrollment.expiry-reminder': {
    name: string;
    courseId: string;
    courseTitle: string;
    expiresOn: string;
    /** 7 or 1. */
    daysLeft: number;
  };
  // `bodyHtml` was sanitized when the announcement was created; `bodyText` is its plain text.
  announcement: { name: string; subject: string; bodyHtml: string; bodyText: string };
}
export type EmailTemplateName = keyof EmailTemplateData;

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

export interface TemplateContext {
  appName: string;
  appUrl: string;
}

/**
 * Templates whose data contains a one-time link. Their Notification row stores no data (the
 * outbox payload must never hold raw tokens), so a failed send is not retried — the user asks
 * for a new link instead.
 */
export const SECRET_TEMPLATES: ReadonlySet<EmailTemplateName> = new Set([
  'auth.verify-email',
  'auth.password-reset',
  'auth.device-reset',
]);

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

interface Layout {
  subject: string;
  /** Omitted for a generic "Hi there,". */
  greetingName?: string;
  paragraphs: string[];
  action?: { label: string; url: string };
  footnote: string;
}

// One plain layout for every email: a text part plus a minimal, inline-styled HTML part.
function layout(ctx: TemplateContext, content: Layout): RenderedEmail {
  const greeting = content.greetingName ?? 'there';
  const text = [
    `Hi ${greeting},`,
    '',
    ...content.paragraphs.flatMap((paragraph) => [paragraph, '']),
    ...(content.action ? [`${content.action.label}: ${content.action.url}`, ''] : []),
    content.footnote,
    '',
    `— ${ctx.appName}`,
    ctx.appUrl,
  ].join('\n');

  const html = [
    '<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;line-height:1.5;color:#1f2937">',
    `<p>Hi ${escapeHtml(greeting)},</p>`,
    ...content.paragraphs.map((paragraph) => `<p>${escapeHtml(paragraph)}</p>`),
    ...(content.action
      ? [
          `<p><a href="${escapeHtml(content.action.url)}" style="display:inline-block;padding:10px 16px;background:#1d4ed8;color:#ffffff;text-decoration:none;border-radius:6px">${escapeHtml(content.action.label)}</a></p>`,
          `<p style="font-size:13px;color:#6b7280">Or paste this link into your browser: ${escapeHtml(content.action.url)}</p>`,
        ]
      : []),
    `<p style="font-size:13px;color:#6b7280">${escapeHtml(content.footnote)}</p>`,
    `<p>— ${escapeHtml(ctx.appName)}</p>`,
    '</body></html>',
  ].join('\n');

  return { subject: content.subject, text, html };
}

/** Makes root-relative links and images in admin rich text absolute (emails have no origin). */
function absolutizeUrls(html: string, appUrl: string): string {
  return html.replace(/\b(href|src)="\/(?!\/)/g, `$1="${appUrl}/`);
}

function renderAnnouncement(
  data: EmailTemplateData['announcement'],
  ctx: TemplateContext,
): RenderedEmail {
  const preferencesUrl = `${ctx.appUrl}/dashboard/profile`;
  const footnote = `You receive announcements from ${ctx.appName} as a student. To stop them, turn off announcement emails in your profile: ${preferencesUrl}`;
  const text = [
    `Hi ${data.name},`,
    '',
    data.bodyText,
    '',
    footnote,
    '',
    `— ${ctx.appName}`,
    ctx.appUrl,
  ].join('\n');
  const html = [
    '<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;line-height:1.5;color:#1f2937">',
    `<p>Hi ${escapeHtml(data.name)},</p>`,
    absolutizeUrls(data.bodyHtml, ctx.appUrl),
    `<p style="font-size:13px;color:#6b7280">${escapeHtml(footnote)}</p>`,
    `<p>— ${escapeHtml(ctx.appName)}</p>`,
    '</body></html>',
  ].join('\n');
  return { subject: data.subject, text, html };
}

type Renderers = {
  [Name in EmailTemplateName]: (
    data: EmailTemplateData[Name],
    ctx: TemplateContext,
  ) => RenderedEmail;
};

const RENDERERS: Renderers = {
  'auth.verify-email': (data, ctx) =>
    layout(ctx, {
      subject: `Confirm your email address for ${ctx.appName}`,
      paragraphs: [
        `Thanks for creating an account with ${ctx.appName}.`,
        'Please confirm your email address. You need a confirmed email address to buy courses.',
      ],
      action: { label: 'Confirm email address', url: data.link },
      footnote:
        'This link expires in 24 hours. If you did not create an account, ignore this email.',
    }),
  'auth.password-reset': (data, ctx) =>
    layout(ctx, {
      subject: `Reset your ${ctx.appName} password`,
      greetingName: data.name,
      paragraphs: ['We received a request to reset your password.'],
      action: { label: 'Choose a new password', url: data.link },
      footnote:
        'This link expires in 30 minutes and works once. If you did not ask for this, ignore this email — your password stays the same.',
    }),
  'auth.device-reset': (data, ctx) =>
    layout(ctx, {
      subject: `Sign out of all devices on ${ctx.appName}`,
      greetingName: data.name,
      paragraphs: [
        'We received a request to sign your account out of every device, so you can log in on a new one.',
      ],
      action: { label: 'Sign out of all devices', url: data.link },
      footnote:
        'This link expires in 30 minutes and works once. If you did not ask for this, ignore this email.',
    }),
  'auth.password-changed': (data, ctx) =>
    layout(ctx, {
      subject: `Your ${ctx.appName} password was changed`,
      greetingName: data.name,
      paragraphs: [
        'The password for your account was just changed.',
        `If this was not you, reset your password straight away at ${ctx.appUrl}/forgot-password and contact support.`,
      ],
      footnote: 'You are receiving this security notice because of a change to your account.',
    }),
  'payment.purchase-success': (data, ctx) =>
    layout(ctx, {
      subject: `Your purchase of ${data.courseTitle} is confirmed`,
      greetingName: data.name,
      paragraphs: [
        `Thank you! We received your payment of ${data.amount} for “${data.courseTitle}” (order ${data.orderNumber}).`,
        'The course is now in your dashboard.',
      ],
      action: { label: 'Start learning', url: data.courseUrl },
      footnote: `You can find this order any time under Purchases in your dashboard at ${ctx.appUrl}/dashboard/purchases.`,
    }),
  'payment.failed': (data, ctx) =>
    layout(ctx, {
      subject: `Your payment for ${data.courseTitle} did not go through`,
      greetingName: data.name,
      paragraphs: [
        `Your payment for “${data.courseTitle}” (order ${data.orderNumber}) failed, so you have not been charged for this attempt.`,
        'If money left your account, it is returned automatically by the payment provider. You can try again with another payment method.',
      ],
      action: { label: 'Try again', url: data.retryUrl },
      footnote: 'If you keep having trouble, reply to this email or contact support.',
    }),
  'payment.received-no-access': (data, ctx) =>
    layout(ctx, {
      subject: `We received your payment for ${data.courseTitle}`,
      greetingName: data.name,
      paragraphs: [
        `We received your payment of ${data.amount} for “${data.courseTitle}” (order ${data.orderNumber}), but we could not add the course to your account automatically, for example because you already have access to it.`,
        'Our team can see this order and will either refund the payment or sort out your access. You do not need to pay again.',
      ],
      footnote: `If you have questions, reply to this email or contact support. Your orders are under Purchases at ${ctx.appUrl}/dashboard/purchases.`,
    }),
  'support.reply': (data, ctx) =>
    layout(ctx, {
      subject: `Re: ${data.subject}`,
      greetingName: data.name,
      paragraphs: [`Our support team replied to your message “${data.subject}”:`, data.reply],
      ...(data.ticketUrl
        ? { action: { label: 'View the conversation', url: data.ticketUrl } }
        : {}),
      footnote: data.ticketUrl
        ? 'You can reply from your dashboard.'
        : `To reply, send us a new message at ${ctx.appUrl}/contact.`,
    }),
  'enrollment.confirmed': (data, ctx) =>
    layout(ctx, {
      subject: `You are enrolled in ${data.courseTitle}`,
      greetingName: data.name,
      paragraphs: [
        `You now have access to “${data.courseTitle}”.`,
        data.expiresOn
          ? `Your access lasts until ${data.expiresOn}.`
          : 'Your access does not expire.',
      ],
      action: { label: 'Start learning', url: `${ctx.appUrl}/learn/${data.courseId}` },
      footnote: `All your courses are in your dashboard at ${ctx.appUrl}/dashboard/courses.`,
    }),
  'enrollment.expiry-reminder': (data, ctx) =>
    layout(ctx, {
      subject: `Your access to ${data.courseTitle} ends on ${data.expiresOn}`,
      greetingName: data.name,
      paragraphs: [
        data.daysLeft <= 1
          ? `Your access to “${data.courseTitle}” ends within a day, on ${data.expiresOn}.`
          : `Your access to “${data.courseTitle}” ends in ${data.daysLeft} days, on ${data.expiresOn}.`,
        'Your progress is kept after that, but you will not be able to open the lessons.',
      ],
      action: { label: 'Continue learning', url: `${ctx.appUrl}/learn/${data.courseId}` },
      footnote: 'You are receiving this reminder because you are enrolled in this course.',
    }),
  announcement: renderAnnouncement,
};

export function renderEmail<Name extends EmailTemplateName>(
  template: Name,
  data: EmailTemplateData[Name],
  ctx: TemplateContext,
): RenderedEmail {
  const render = RENDERERS[template] as (
    data: EmailTemplateData[Name],
    ctx: TemplateContext,
  ) => RenderedEmail;
  return render(data, ctx);
}
