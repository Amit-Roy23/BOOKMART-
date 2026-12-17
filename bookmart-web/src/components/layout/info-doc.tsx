import type { InfoDoc } from '@/server/legal';
import { InfoPage, InfoSection } from './info-page';

/** Renders a page from src/server/legal.ts (the app shows the same text). */
export function InfoDocView({ doc, children }: { doc: InfoDoc; children?: React.ReactNode }) {
  const isLegal = ['privacy', 'terms', 'delete-account'].includes(doc.slug);
  return (
    <InfoPage title={doc.title} intro={doc.intro}>
      {isLegal && <p className="text-xs text-muted">Last updated: {doc.updated}</p>}
      {children}
      {doc.kind === 'faq' ? (
        <div className="divide-y divide-gray-light rounded-2xl bg-white shadow-card">
          {doc.sections.map((s) => (
            <details key={s.title} className="group p-5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold text-ink">
                {s.title}
                <span className="text-xl text-primary transition group-open:rotate-45">+</span>
              </summary>
              {s.body.map((p) => (
                <p key={p} className="mt-2 text-sm leading-relaxed text-text">
                  {p}
                </p>
              ))}
            </details>
          ))}
        </div>
      ) : (
        doc.sections.map((s) => (
          <InfoSection key={s.title} title={s.title}>
            {s.body.map((p) =>
              p.startsWith('• ') ? (
                <p key={p} className="pl-4 -indent-3">
                  • {p.slice(2)}
                </p>
              ) : (
                <p key={p}>{p}</p>
              )
            )}
          </InfoSection>
        ))
      )}
    </InfoPage>
  );
}
