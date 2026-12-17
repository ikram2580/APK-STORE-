import React from 'react';
import { LucideIcon } from 'lucide-react';

interface WorkspaceHeaderProps {
  icon: LucideIcon;
  title: string;
  subtitle: string;
  metaText?: string;
  actions?: React.ReactNode;
}

export function WorkspaceHeader({
  icon: Icon,
  title,
  subtitle,
  metaText,
  actions,
}: WorkspaceHeaderProps) {
  return (
    <section className="studio-dashboard-header border border-slate-800/90 rounded-2xl px-4 py-4 sm:px-6 sm:py-4 mb-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
      <div className="flex items-start sm:items-center gap-3.5 min-w-0">
        <div className="w-11 h-11 rounded-xl bg-sky-500/12 border border-sky-400/30 text-sky-300 flex items-center justify-center shrink-0">
          <Icon className="w-5 h-5" />
        </div>
        <div className="min-w-0 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-display text-lg sm:text-xl font-bold tracking-tight text-slate-100">
              {title}
            </h1>
            {metaText && (
              <span className="text-xs font-mono tabular-nums text-sky-300/90">
                {metaText}
              </span>
            )}
          </div>
          <p className="text-xs sm:text-sm text-slate-400 leading-relaxed truncate sm:whitespace-normal">
            {subtitle}
          </p>
        </div>
      </div>

      {actions && (
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {actions}
        </div>
      )}
    </section>
  );
}
