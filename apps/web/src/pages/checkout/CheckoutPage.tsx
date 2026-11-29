import type { CheckoutQuote, PublicCourseDetail } from '@avp/shared';
import { couponCodeSchema, formatPaise } from '@avp/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Lock, MailWarning, SearchX, Tag, X } from 'lucide-react';
import { useState, type SubmitEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Alert } from '../../components/ui/Alert';
import { Button, ButtonLink } from '../../components/ui/Button';
import { Card, CardContent } from '../../components/ui/Card';
import { Container } from '../../components/ui/Container';
import { EmptyState } from '../../components/ui/EmptyState';
import { ErrorState } from '../../components/ui/ErrorState';
import { Field, Input } from '../../components/ui/Input';
import { Skeleton } from '../../components/ui/Skeleton';
import { RequireAuth } from '../../features/auth/guards';
import { useAuth, useRecheckWhileUnverified } from '../../features/auth/hooks';
import { ResendVerificationButton } from '../../features/auth/ResendVerificationButton';
import { fetchQuote } from '../../features/checkout/api';
import { MockPaymentDialog } from '../../features/checkout/MockPaymentDialog';
import { orderStatusPath } from '../../features/checkout/paths';
import { checkoutKeys } from '../../features/checkout/query-keys';
import { useCheckoutPayment } from '../../features/checkout/useCheckoutPayment';
import { accessDescription } from '../../features/courses/access';
import { fetchCourse } from '../../features/courses/api';
import { CourseThumbnail } from '../../features/courses/CourseThumbnail';
import { courseKeys } from '../../features/courses/query-keys';
import { coursePagePath, learnCoursePath } from '../../features/learning/paths';
import { usePageTitle } from '../../hooks/usePageTitle';
import { isApiError } from '../../lib/api-client';
import { errorMessage } from '../../lib/form-errors';

/** Why the course can't be bought (from the quote), with a way on. */
function QuoteRefusal({ error, course }: { error: unknown; course: PublicCourseDetail }) {
  if (isApiError(error, 'ALREADY_ENROLLED')) {
    return (
      <Alert variant="info" title="You already have this course">
        <p>You are already enrolled, so there is nothing to pay.</p>
        <Link
          to={learnCoursePath(course.id)}
          className="mt-2 inline-block font-semibold text-primary"
        >
          Continue learning
        </Link>
      </Alert>
    );
  }
  const message = isApiError(error, 'REPURCHASE_NOT_ALLOWED')
    ? 'Your access to this course has ended and it cannot be bought again.'
    : isApiError(error, 'ENROLLMENT_REVOKED')
      ? 'Your access to this course was removed. Contact support for help.'
      : errorMessage(error);
  return (
    <Alert variant="error" title="This course can't be bought right now">
      <p>{message}</p>
      <Link
        to={coursePagePath(course.slug)}
        className="mt-2 inline-block font-semibold text-primary"
      >
        Back to the course
      </Link>
    </Alert>
  );
}

function VerifyEmailNotice({ email }: { email: string }) {
  // Coming back from the link (opened in another tab) re-reads the account: Pay appears.
  useRecheckWhileUnverified();
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-warning/30 bg-warning-light p-4">
      <div className="flex gap-3 text-sm text-ink">
        <MailWarning aria-hidden="true" className="size-5 shrink-0 text-warning" />
        <div>
          <p className="font-semibold">Verify your email to buy</p>
          <p className="mt-0.5">
            We sent a link to <strong className="break-all">{email}</strong>. Open it, then come
            back to this page to pay.
          </p>
        </div>
      </div>
      <ResendVerificationButton className="self-start" />
    </div>
  );
}

function PriceLines({ quote, listPricePaise }: { quote: CheckoutQuote; listPricePaise: number }) {
  return (
    <dl className="flex flex-col gap-2 text-sm">
      <div className="flex justify-between gap-4">
        <dt className="text-muted">Price</dt>
        <dd className="text-ink tabular-nums">
          {listPricePaise > quote.subtotalPaise && (
            <span className="mr-2 text-muted line-through">
              <span className="sr-only">Original price: </span>
              {formatPaise(listPricePaise)}
            </span>
          )}
          {formatPaise(quote.subtotalPaise)}
        </dd>
      </div>
      {quote.couponApplied && (
        <div className="flex justify-between gap-4">
          <dt className="text-muted">
            Coupon <span className="font-semibold text-ink">{quote.couponApplied.code}</span>
            {quote.couponApplied.percentOff !== null && ` (${quote.couponApplied.percentOff}% off)`}
          </dt>
          <dd className="text-success tabular-nums">−{formatPaise(quote.discountPaise)}</dd>
        </div>
      )}
      <div className="flex justify-between gap-4 border-t border-border pt-2 text-base font-bold">
        <dt className="text-ink">Total</dt>
        <dd className="text-ink tabular-nums">{formatPaise(quote.totalPaise)}</dd>
      </div>
    </dl>
  );
}

function CouponForm({
  courseId,
  applied,
  disabled,
  onApplied,
  onRemove,
}: {
  courseId: string;
  applied: string | null;
  disabled: boolean;
  onApplied: (quote: CheckoutQuote) => void;
  onRemove: () => void;
}) {
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | undefined>();
  const apply = useMutation({
    mutationFn: (couponCode: string) => fetchQuote({ courseId, couponCode }),
    onSuccess: (quote) => {
      setError(undefined);
      setCode('');
      onApplied(quote);
    },
    onError: (failure) => setError(errorMessage(failure)),
  });

  if (applied) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg border border-success/30 bg-success-light px-3 py-2 text-sm">
        <span className="flex items-center gap-2 text-ink">
          <Tag aria-hidden="true" className="size-4 text-success" />
          Coupon <strong>{applied}</strong> applied
        </span>
        <Button variant="ghost" size="sm" disabled={disabled} onClick={onRemove}>
          <X aria-hidden="true" className="size-4" />
          Remove
        </Button>
      </div>
    );
  }

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = couponCodeSchema.safeParse(code);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? 'Enter a coupon code');
      return;
    }
    apply.mutate(parsed.data);
  };

  return (
    <form noValidate onSubmit={submit} className="flex items-start gap-2">
      <Field label="Coupon code" error={error} className="flex-1">
        {(field) => (
          <Input
            {...field}
            value={code}
            maxLength={40}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => {
              setCode(event.target.value);
              setError(undefined);
            }}
          />
        )}
      </Field>
      <Button
        type="submit"
        variant="secondary"
        className="mt-7"
        loading={apply.isPending}
        disabled={disabled}
      >
        Apply
      </Button>
    </form>
  );
}

function CheckoutForm({ course }: { course: PublicCourseDetail }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [couponQuote, setCouponQuote] = useState<CheckoutQuote | null>(null);
  const baseQuote = useQuery({
    queryKey: checkoutKeys.quote(course.id),
    queryFn: () => fetchQuote({ courseId: course.id }),
    staleTime: 0,
  });
  const payment = useCheckoutPayment({
    courseId: course.id,
    // The order brings its own `courseSlug` for the retry link.
    onFinished: (orderId) => void navigate(orderStatusPath(orderId)),
  });

  if (baseQuote.isPending) {
    return (
      <div role="status" className="flex flex-col gap-3">
        <span className="sr-only">Loading the price</span>
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    );
  }
  if (baseQuote.isError) return <QuoteRefusal error={baseQuote.error} course={course} />;

  const quote = couponQuote ?? baseQuote.data;
  const couponCode = quote.couponApplied?.code;
  const unverified =
    user?.emailVerified === false || payment.problem?.code === 'EMAIL_NOT_VERIFIED';
  const total = quote.totalPaise;

  return (
    <div className="flex flex-col gap-5">
      <PriceLines quote={quote} listPricePaise={course.pricePaise} />
      <CouponForm
        courseId={course.id}
        applied={couponCode ?? null}
        disabled={payment.busy}
        onApplied={setCouponQuote}
        onRemove={() => setCouponQuote(null)}
      />
      {payment.problem && payment.problem.code !== 'EMAIL_NOT_VERIFIED' && (
        <Alert
          variant={payment.problem.kind === 'cancelled' ? 'warning' : 'error'}
          title={payment.problem.title}
        >
          {payment.problem.message}
        </Alert>
      )}
      {unverified && user ? (
        <VerifyEmailNotice email={user.email} />
      ) : (
        <Button
          size="lg"
          className="w-full"
          loading={payment.phase === 'creating' || payment.phase === 'verifying'}
          disabled={payment.busy}
          onClick={() => void payment.pay(couponCode)}
        >
          <Lock aria-hidden="true" className="size-4" />
          {payment.problem && payment.problem.kind !== 'error'
            ? `Try again · ${formatPaise(total)}`
            : total === 0
              ? 'Get it for free'
              : `Pay ${formatPaise(total)}`}
        </Button>
      )}
      {payment.phase === 'verifying' && (
        <p role="status" className="text-center text-sm text-muted">
          Confirming your payment…
        </p>
      )}
      <p className="text-center text-xs text-muted">
        Payments are processed securely by Razorpay. See our{' '}
        <Link to="/refund-policy" className="underline">
          refund policy
        </Link>
        .
      </p>
      {payment.mockOrder && (
        <MockPaymentDialog order={payment.mockOrder} onOutcome={payment.mockOutcome} />
      )}
    </div>
  );
}

function CheckoutView({ slug }: { slug: string }) {
  const course = useQuery({
    queryKey: courseKeys.detail(slug),
    queryFn: () => fetchCourse(slug),
  });

  if (course.isPending) {
    return (
      <div role="status" className="flex flex-col gap-4">
        <span className="sr-only">Loading checkout</span>
        <Skeleton className="h-8 w-2/3" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }
  if (course.isError) {
    return isApiError(course.error, 'NOT_FOUND') ? (
      <EmptyState
        icon={SearchX}
        title="Course not found"
        description="This course doesn't exist or is no longer available."
        action={<ButtonLink to="/courses">Browse courses</ButtonLink>}
      />
    ) : (
      <ErrorState
        title="We couldn't load checkout"
        message="Check your connection and try again."
        onRetry={() => void course.refetch()}
      />
    );
  }

  const detail = course.data;
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-2xl font-bold text-ink sm:text-3xl">Checkout</h1>
      <Card>
        <CardContent className="flex flex-col gap-6">
          <div className="flex gap-4">
            <CourseThumbnail
              url={detail.thumbnailUrl}
              srcSet={detail.thumbnailSrcSet}
              sizes="8rem"
              className="w-28 shrink-0 rounded-lg sm:w-36"
            />
            <div className="min-w-0">
              <h2 className="text-lg font-semibold break-words text-ink">{detail.title}</h2>
              <p className="mt-1 text-sm text-muted">{accessDescription(detail)}</p>
            </div>
          </div>
          <CheckoutForm course={detail} />
        </CardContent>
      </Card>
    </div>
  );
}

/** /checkout/:slug — buy one course (owner decision A4: one course per order). */
export function CheckoutPage() {
  usePageTitle('Checkout');
  const { slug = '' } = useParams();
  return (
    <RequireAuth>
      <Container className="py-8 sm:py-12">
        <div className="mx-auto max-w-2xl">
          <CheckoutView slug={slug} />
        </div>
      </Container>
    </RequireAuth>
  );
}
