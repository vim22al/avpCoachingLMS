import { Clock, ExternalLink, Mail, MapPin, Phone } from 'lucide-react';
import { FOOTER_LINKS } from '../../config/navigation';
import { useBrand, useSite } from '../../features/site/hooks';
import { SOCIAL_PLATFORM_LABELS } from '../../features/site/labels';
import { NewsletterForm } from '../../features/site/NewsletterForm';
import { SiteLink } from '../../features/site/SiteLink';
import { Container } from '../ui/Container';
import { Logo } from './Logo';

export function SiteFooter() {
  const year = new Date().getFullYear();
  const site = useSite();
  const brand = useBrand();
  const contact = site?.contact;
  // The admin's links first, then the policy pages (always present), without duplicates.
  const links = [
    ...(site?.footer.links ?? []),
    ...FOOTER_LINKS.map((item) => ({ label: item.label, href: item.to })),
  ].filter((link, index, all) => all.findIndex((other) => other.href === link.href) === index);

  return (
    <footer className="mt-16 border-t border-border bg-surface">
      <Container className="grid gap-10 py-10 md:grid-cols-2 lg:grid-cols-[1.2fr_1fr_1.2fr]">
        <div className="flex max-w-sm flex-col gap-3">
          <Logo />
          {brand.tagline && <p className="text-sm text-muted">{brand.tagline}</p>}
          {site?.footer.text && (
            <p className="text-sm whitespace-pre-line text-muted">{site.footer.text}</p>
          )}
          {contact && (contact.email || contact.phone || contact.address || contact.hours) && (
            <address className="flex flex-col gap-2 text-sm text-muted not-italic">
              {contact.email && (
                <a
                  href={`mailto:${contact.email}`}
                  className="inline-flex items-center gap-2 hover:text-primary"
                >
                  <Mail aria-hidden="true" className="size-4 shrink-0" />
                  {contact.email}
                </a>
              )}
              {contact.phone && (
                <a
                  href={`tel:${contact.phone.replace(/[^\d+]/g, '')}`}
                  className="inline-flex items-center gap-2 hover:text-primary"
                >
                  <Phone aria-hidden="true" className="size-4 shrink-0" />
                  {contact.phone}
                </a>
              )}
              {contact.address && (
                <span className="inline-flex items-start gap-2 whitespace-pre-line">
                  <MapPin aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
                  {contact.address}
                </span>
              )}
              {contact.hours && (
                <span className="inline-flex items-center gap-2">
                  <Clock aria-hidden="true" className="size-4 shrink-0" />
                  {contact.hours}
                </span>
              )}
            </address>
          )}
        </div>
        <div className="flex flex-col gap-6">
          <nav aria-label="Footer">
            <ul className="grid grid-cols-2 gap-x-8 gap-y-3 text-sm">
              {links.map((link) => (
                <li key={link.href}>
                  <SiteLink href={link.href} className="text-muted hover:text-primary">
                    {link.label}
                  </SiteLink>
                </li>
              ))}
            </ul>
          </nav>
          {site && site.social.length > 0 && (
            <nav aria-label="Social media">
              <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
                {site.social.map((link) => (
                  <li key={`${link.platform}-${link.url}`}>
                    <a
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-11 items-center gap-1 text-muted hover:text-primary"
                    >
                      {SOCIAL_PLATFORM_LABELS[link.platform]}
                      <ExternalLink aria-hidden="true" className="size-3.5" />
                      <span className="sr-only"> (opens in a new tab)</span>
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          )}
        </div>
        <div className="md:col-span-2 lg:col-span-1">
          <NewsletterForm />
        </div>
      </Container>
      <div className="border-t border-border py-4 text-center text-xs text-muted">
        © {year} {brand.name}. All rights reserved.
      </div>
    </footer>
  );
}
