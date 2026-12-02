'use client';
/** The settings sidebar: one entry per section, the one shown marked; a section with pages lists them under it while open. */
import { Activity, Bot, BrainCircuit, Cog, type LucideIcon, Plug, Settings, SlidersHorizontal, Workflow } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

export interface Section { href: string; title: string; icon: LucideIcon; pages?: { href: string; title: string }[] }

export const SECTIONS: Section[] = [
  { href: '/settings', title: 'General', icon: Settings },
  { href: '/settings/status', title: 'System status', icon: Activity },
  {
    href: '/settings/connections',
    title: 'Connections',
    icon: Plug,
    pages: [
      { href: '/settings/connections/repositories', title: 'Source repositories' },
      { href: '/settings/connections/tasks', title: 'Task providers' },
      { href: '/settings/connections/escalation', title: 'Escalation channels' },
    ],
  },
  {
    href: '/settings/llm-providers',
    title: 'LLM Provider',
    icon: BrainCircuit,
    pages: [
      { href: '/settings/llm-providers/openrouter', title: 'OpenRouter' },
      { href: '/settings/llm-providers/ollama', title: 'Ollama' },
    ],
  },
  {
    href: '/settings/agents',
    title: 'Agents',
    icon: Bot,
    pages: [
      { href: '/settings/agents', title: 'Agent CLIs' },
      { href: '/settings/agents/models', title: 'OpenCode models' },
      { href: '/settings/agents/classes', title: 'Model classes' },
    ],
  },
  { href: '/settings/internal', title: 'Internal steps', icon: Cog },
  { href: '/settings/workflows', title: 'Workflows', icon: Workflow },
  { href: '/settings/defaults', title: 'Defaults', icon: SlidersHorizontal },
];

const item = 'flex items-center gap-2 border-l-[3px] px-2.5 py-1.5 font-sans text-[13px]';
const mark = (here: boolean) => (here ? 'border-run bg-card font-medium text-foreground' : 'border-transparent text-[var(--ink-2)] hover:bg-secondary hover:text-foreground');

/** `sections`: Lamproom's own, or a project's (`project-settings.tsx`), so both settings pages look alike. */
export function SettingsNav({ sections = SECTIONS }: { sections?: Section[] }) {
  const path = usePathname();
  return (
    <nav aria-label="Settings sections" className="flex flex-wrap gap-0.5 md:grid">
      {sections.map(({ href, title, icon: Icon, pages }) => {
        // A section may be its own first page (Agents), so it is open there too.
        const open = !!pages && (path === href || path.startsWith(`${href}/`));
        return (
          <div key={href} className="contents md:grid md:gap-0.5">
            <Link href={pages ? pages[0].href : href} aria-current={path === href && !pages ? 'page' : undefined} className={`${item} ${mark(path === href && !pages)} ${open ? 'font-medium text-foreground' : ''}`}>
              <Icon aria-hidden className="size-4 text-muted-foreground" strokeWidth={1.75} />
              {title}
            </Link>
            {open && (
              <div className="flex basis-full flex-wrap gap-0.5 md:grid">
                {pages.map((p) => (
                  <Link key={p.href} href={p.href} aria-current={path === p.href ? 'page' : undefined} className={`${item} py-1 text-xs md:pl-[34px] ${mark(path === p.href)}`}>
                    {p.title}
                  </Link>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </nav>
  );
}
