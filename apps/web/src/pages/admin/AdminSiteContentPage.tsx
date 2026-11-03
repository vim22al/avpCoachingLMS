import type { AdminSite, SiteContent, SiteSection } from '@avp/shared';
import {
  SEO_DESCRIPTION_MAX_LENGTH,
  SEO_TITLE_MAX_LENGTH,
  SITE_FAQ_MAX_ITEMS,
  SITE_FOOTER_MAX_LINKS,
  SITE_LIST_MAX_ITEMS,
  SITE_SOCIAL_MAX_LINKS,
  SOCIAL_PLATFORMS,
} from '@avp/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode, type SubmitEvent } from 'react';
import { Alert } from '../../components/ui/Alert';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '../../components/ui/Card';
import { ErrorState } from '../../components/ui/ErrorState';
import { Field, Input, Textarea } from '../../components/ui/Input';
import { Skeleton } from '../../components/ui/Skeleton';
import { adminContentKeys, fetchAdminSite, updateSite } from '../../features/admin-content/api';
import { ContentHeader } from '../../features/admin-content/ContentNav';
import { ItemListEditor } from '../../features/admin-content/ItemListEditor';
import { SiteImageField } from '../../features/admin-content/SiteImageField';
import { changedSections, parseChangedSections } from '../../features/admin-content/site-form';
import { siteKeys } from '../../features/site/query-keys';
import { SOCIAL_PLATFORM_LABELS } from '../../features/site/labels';
import { useFocusFirstInvalid } from '../../hooks/useFocusFirstInvalid';
import { usePageTitle } from '../../hooks/usePageTitle';
import { useToast } from '../../hooks/useToast';
import { useUnsavedChangesGuard } from '../../hooks/useUnsavedChangesGuard';
import { apiFieldErrors, formLevelError, type FieldErrors } from '../../lib/form-errors';

const SECTION_TITLES: Record<SiteSection, string> = {
  brand: 'Brand',
  hero: 'Home page hero',
  benefits: 'Benefits',
  howItWorks: 'How it works',
  faqs: 'FAQs',
  footer: 'Footer',
  contact: 'Contact details',
  social: 'Social links',
  seo: 'Search and sharing (SEO)',
};

const SOCIAL_OPTIONS = SOCIAL_PLATFORMS.map((platform) => ({
  value: platform,
  label: SOCIAL_PLATFORM_LABELS[platform],
}));

function Section({
  section,
  description,
  changed,
  children,
}: {
  section: SiteSection;
  description: string;
  changed: boolean;
  children: ReactNode;
}) {
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center gap-2">
          <CardTitle id={`section-${section}`}>{SECTION_TITLES[section]}</CardTitle>
          {changed && <Badge variant="warning">Unsaved</Badge>}
        </div>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">{children}</CardContent>
    </Card>
  );
}

function SiteForm({ site }: { site: AdminSite }) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const { formRef, focusFirstInvalid } = useFocusFirstInvalid();
  const [saved, setSaved] = useState<SiteContent>(site.content);
  const [values, setValues] = useState<SiteContent>(site.content);
  const [savedImages, setSavedImages] = useState(site.images);
  const [images, setImages] = useState(site.images);
  const [clientErrors, setClientErrors] = useState<FieldErrors>({});

  const changed = changedSections(saved, values);
  const dirty = changed.length > 0;
  const leaveGuard = useUnsavedChangesGuard(dirty);

  const save = useMutation({
    mutationFn: updateSite,
    onSuccess: async (updated) => {
      queryClient.setQueryData(adminContentKeys.site, updated);
      setSaved(updated.content);
      setValues(updated.content);
      setSavedImages(updated.images);
      setImages(updated.images);
      toast({ variant: 'success', title: 'Website content saved' });
      await queryClient.invalidateQueries({ queryKey: siteKeys.site });
    },
  });

  const errors: FieldErrors = { ...apiFieldErrors(save.error), ...clientErrors };
  const formError = formLevelError(save.error, Object.keys(apiFieldErrors(save.error)));

  const set = <K extends SiteSection>(section: K, value: SiteContent[K]) =>
    setValues((current) => ({ ...current, [section]: value }));
  const setIn = <K extends 'brand' | 'hero' | 'footer' | 'contact' | 'seo'>(
    section: K,
    changes: Partial<SiteContent[K]>,
  ) => setValues((current) => ({ ...current, [section]: { ...current[section], ...changes } }));

  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = parseChangedSections(saved, values);
    if (!parsed.ok) {
      save.reset();
      setClientErrors(parsed.errors);
      focusFirstInvalid();
      return;
    }
    setClientErrors({});
    if (!dirty) return;
    save.mutate(parsed.body);
  };

  const discard = () => {
    setValues(saved);
    setImages(savedImages);
    setClientErrors({});
    save.reset();
  };

  const isChanged = (section: SiteSection) => changed.includes(section);
  const { brand, hero, footer, contact, seo } = values;

  return (
    <form ref={formRef} noValidate onSubmit={submit} className="flex flex-col gap-6">
      {leaveGuard}
      {formError && <Alert variant="error">{formError}</Alert>}

      <Section
        section="brand"
        changed={isChanged('brand')}
        description="Shown in the header, the footer and browser tabs."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" required error={errors['brand.name']}>
            {(field) => (
              <Input
                {...field}
                maxLength={60}
                value={brand.name}
                onChange={(event) => setIn('brand', { name: event.target.value })}
              />
            )}
          </Field>
          <Field label="Tagline" error={errors['brand.tagline']}>
            {(field) => (
              <Input
                {...field}
                maxLength={160}
                value={brand.tagline}
                onChange={(event) => setIn('brand', { tagline: event.target.value })}
              />
            )}
          </Field>
        </div>
      </Section>

      <Section
        section="hero"
        changed={isChanged('hero')}
        description="The big banner at the top of the home page."
      >
        <Field label="Title" required error={errors['hero.title']}>
          {(field) => (
            <Input
              {...field}
              maxLength={120}
              value={hero.title}
              onChange={(event) => setIn('hero', { title: event.target.value })}
            />
          )}
        </Field>
        <Field label="Description" error={errors['hero.description']}>
          {(field) => (
            <Textarea
              {...field}
              rows={3}
              maxLength={400}
              value={hero.description}
              onChange={(event) => setIn('hero', { description: event.target.value })}
            />
          )}
        </Field>
        <SiteImageField
          label="Hero image"
          hint="PNG, JPEG or WebP up to 5 MB. A wide (16:9) image looks best."
          previewUrl={images.heroImageUrl}
          error={errors['hero.imageKey']}
          onChange={(key, url) => {
            setIn('hero', { imageKey: key });
            setImages((current) => ({ ...current, heroImageUrl: url }));
          }}
        />
        <Field
          label="Image description"
          hint="For people using screen readers. Leave empty if the image is decorative."
          error={errors['hero.imageAlt']}
        >
          {(field) => (
            <Input
              {...field}
              maxLength={160}
              value={hero.imageAlt}
              onChange={(event) => setIn('hero', { imageAlt: event.target.value })}
            />
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Button text" error={errors['hero.ctaLabel']}>
            {(field) => (
              <Input
                {...field}
                maxLength={40}
                value={hero.ctaLabel}
                onChange={(event) => setIn('hero', { ctaLabel: event.target.value })}
              />
            )}
          </Field>
          <Field
            label="Button link"
            hint="A path like /courses, or an https:// link."
            error={errors['hero.ctaHref']}
          >
            {(field) => (
              <Input
                {...field}
                maxLength={500}
                value={hero.ctaHref}
                onChange={(event) => setIn('hero', { ctaHref: event.target.value })}
              />
            )}
          </Field>
        </div>
      </Section>

      <Section
        section="benefits"
        changed={isChanged('benefits')}
        description="Reasons to learn with you. The section is hidden when the list is empty."
      >
        <ItemListEditor
          name="benefits"
          legend="Benefits"
          itemLabel="Benefit"
          items={values.benefits}
          blank={{ title: '', description: '' }}
          max={SITE_LIST_MAX_ITEMS}
          errors={errors}
          onChange={(items) => set('benefits', items)}
          fields={[
            { key: 'title', label: 'Title', maxLength: 80, required: true },
            { key: 'description', label: 'Description', maxLength: 300, multiline: true },
          ]}
        />
      </Section>

      <Section
        section="howItWorks"
        changed={isChanged('howItWorks')}
        description="Numbered steps on the home page. Hidden when empty."
      >
        <ItemListEditor
          name="howItWorks"
          legend="Steps"
          itemLabel="Step"
          items={values.howItWorks}
          blank={{ title: '', description: '' }}
          max={SITE_LIST_MAX_ITEMS}
          errors={errors}
          onChange={(items) => set('howItWorks', items)}
          fields={[
            { key: 'title', label: 'Title', maxLength: 80, required: true },
            { key: 'description', label: 'Description', maxLength: 300, multiline: true },
          ]}
        />
      </Section>

      <Section
        section="faqs"
        changed={isChanged('faqs')}
        description="Questions and answers on the home page (plain text; line breaks are kept)."
      >
        <ItemListEditor
          name="faqs"
          legend="FAQs"
          itemLabel="Question"
          items={values.faqs}
          blank={{ question: '', answer: '' }}
          max={SITE_FAQ_MAX_ITEMS}
          errors={errors}
          onChange={(items) => set('faqs', items)}
          fields={[
            { key: 'question', label: 'Question', maxLength: 200, required: true },
            { key: 'answer', label: 'Answer', maxLength: 2000, required: true, multiline: true },
          ]}
        />
      </Section>

      <Section
        section="footer"
        changed={isChanged('footer')}
        description="The policy pages and the contact page are always linked; add any others here."
      >
        <Field label="Footer text" error={errors['footer.text']}>
          {(field) => (
            <Textarea
              {...field}
              rows={2}
              maxLength={300}
              value={footer.text}
              onChange={(event) => setIn('footer', { text: event.target.value })}
            />
          )}
        </Field>
        <ItemListEditor
          name="footer.links"
          legend="Extra links"
          itemLabel="Link"
          items={footer.links}
          blank={{ label: '', href: '' }}
          max={SITE_FOOTER_MAX_LINKS}
          errors={errors}
          onChange={(links) => setIn('footer', { links })}
          fields={[
            { key: 'label', label: 'Text', maxLength: 40, required: true },
            {
              key: 'href',
              label: 'Link',
              maxLength: 500,
              required: true,
              hint: 'A path like /p/about, an https:// link or mailto:',
            },
          ]}
        />
      </Section>

      <Section
        section="contact"
        changed={isChanged('contact')}
        description="Shown in the footer and on the contact page. Leave a field empty to hide it."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Email" error={errors['contact.email']}>
            {(field) => (
              <Input
                {...field}
                type="email"
                value={contact.email}
                onChange={(event) => setIn('contact', { email: event.target.value })}
              />
            )}
          </Field>
          <Field label="Phone" error={errors['contact.phone']}>
            {(field) => (
              <Input
                {...field}
                type="tel"
                value={contact.phone}
                onChange={(event) => setIn('contact', { phone: event.target.value })}
              />
            )}
          </Field>
          <Field label="Address" error={errors['contact.address']}>
            {(field) => (
              <Textarea
                {...field}
                rows={2}
                maxLength={300}
                value={contact.address}
                onChange={(event) => setIn('contact', { address: event.target.value })}
              />
            )}
          </Field>
          <Field label="Opening hours" error={errors['contact.hours']}>
            {(field) => (
              <Input
                {...field}
                maxLength={120}
                value={contact.hours}
                onChange={(event) => setIn('contact', { hours: event.target.value })}
              />
            )}
          </Field>
        </div>
      </Section>

      <Section
        section="social"
        changed={isChanged('social')}
        description="Links to your profiles, shown in the footer."
      >
        <ItemListEditor<SiteContent['social'][number]>
          name="social"
          legend="Social links"
          itemLabel="Profile"
          items={values.social}
          blank={{ platform: 'instagram', url: '' }}
          max={SITE_SOCIAL_MAX_LINKS}
          errors={errors}
          onChange={(items) => set('social', items)}
          fields={[
            { key: 'platform', label: 'Platform', options: SOCIAL_OPTIONS },
            { key: 'url', label: 'Link', maxLength: 500, required: true, hint: 'https:// only' },
          ]}
        />
      </Section>

      <Section
        section="seo"
        changed={isChanged('seo')}
        description="Defaults for search results and link previews; course and page SEO fields override them."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Home page title"
            hint="Empty uses the brand name."
            error={errors['seo.defaultTitle']}
          >
            {(field) => (
              <Input
                {...field}
                maxLength={SEO_TITLE_MAX_LENGTH}
                value={seo.defaultTitle}
                onChange={(event) => setIn('seo', { defaultTitle: event.target.value })}
              />
            )}
          </Field>
          <Field
            label="Title suffix"
            hint="Added after every page title, e.g. “| AVP Learning”. Empty uses the brand name."
            error={errors['seo.titleSuffix']}
          >
            {(field) => (
              <Input
                {...field}
                maxLength={40}
                value={seo.titleSuffix}
                onChange={(event) => setIn('seo', { titleSuffix: event.target.value })}
              />
            )}
          </Field>
        </div>
        <Field label="Default description" error={errors['seo.defaultDescription']}>
          {(field) => (
            <Textarea
              {...field}
              rows={2}
              maxLength={SEO_DESCRIPTION_MAX_LENGTH}
              value={seo.defaultDescription}
              onChange={(event) => setIn('seo', { defaultDescription: event.target.value })}
            />
          )}
        </Field>
        <SiteImageField
          label="Link preview image"
          hint="Shown when the site is shared on social media. 1200 × 630 px works best."
          previewUrl={images.ogImageUrl}
          error={errors['seo.ogImageKey']}
          onChange={(key, url) => {
            setIn('seo', { ogImageKey: key });
            setImages((current) => ({ ...current, ogImageUrl: url }));
          }}
        />
      </Section>

      <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-3 border-t border-border bg-surface/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 lg:-mx-8 lg:px-8">
        <Button type="submit" loading={save.isPending} disabled={!dirty}>
          Save changes
        </Button>
        <Button variant="secondary" onClick={discard} disabled={!dirty || save.isPending}>
          Discard changes
        </Button>
        <p className="text-sm text-muted" role="status">
          {dirty
            ? `Unsaved: ${changed.map((section) => SECTION_TITLES[section]).join(', ')}`
            : 'All changes saved'}
        </p>
      </div>
    </form>
  );
}

/** /admin/content — the public website's editable sections (PRD §4.1). */
export function AdminSiteContentPage() {
  usePageTitle('Website content');
  const site = useQuery({ queryKey: adminContentKeys.site, queryFn: fetchAdminSite });

  return (
    <div className="flex flex-col gap-6">
      <ContentHeader />
      {site.isPending ? (
        <div role="status" className="flex flex-col gap-4">
          <span className="sr-only">Loading the website content</span>
          <Skeleton className="h-48 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : site.isError ? (
        <ErrorState
          title="We couldn't load the website content"
          message="Check your connection and try again."
          onRetry={() => void site.refetch()}
        />
      ) : (
        <SiteForm site={site.data} />
      )}
    </div>
  );
}
