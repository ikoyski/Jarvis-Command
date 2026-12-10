import type { SentinelIncidentReport, SentinelReportFindingStatus } from '../types/sentinel.ts';

function getStatusLabel(status: SentinelReportFindingStatus): string {
  switch (status) {
    case 'verified': return 'Verified';
    case 'caution': return 'Caution';
    case 'unknown': return 'Unknown';
    case 'recommended': return 'Recommended';
    case 'not_collected': return 'Not collected';
  }
}

function getStatusClass(status: SentinelReportFindingStatus): string {
  switch (status) {
    case 'verified': return 'ui-status-ok';
    case 'caution': return 'ui-status-warn';
    case 'unknown': return 'ui-text-muted';
    case 'recommended': return 'ui-accent-text';
    case 'not_collected': return 'ui-text-muted';
  }
}

function formatLocalTimestamp(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
    timeZoneName: 'short',
  }).format(date);
}

export function SentinelIncidentReportView({ report }: { report: SentinelIncidentReport }) {
  return (
    <div className="h-full min-h-0 flex flex-col ui-surface border rounded-xl overflow-hidden">
      <header className="px-5 sm:px-6 py-4 border-b ui-border shrink-0">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-semibold ui-text-primary">{report.title}</h2>
              <span className="text-[10px] font-semibold tracking-wide rounded border ui-border px-2 py-1 ui-status-warn">
                {report.status.toUpperCase()}
              </span>
            </div>
            <p className="text-xs ui-text-muted mt-1 break-words">{report.subtitle}</p>
          </div>
          <span className="text-[10px] font-mono ui-text-muted whitespace-nowrap">
            {formatLocalTimestamp(report.generatedAt)}
          </span>
        </div>
        <p className="mt-3 text-sm ui-text-secondary leading-relaxed">{report.summary}</p>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-5">
        {report.sections.map((section, sectionIndex) => (
          <section key={section.title} className="space-y-2.5">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold ui-text-primary">{section.title}</h3>
              <span className="text-[10px] ui-text-muted tabular-nums">
                {section.rows.length} {section.rows.length === 1 ? 'finding' : 'findings'}
              </span>
            </div>
            <div className="rounded-lg border ui-border overflow-x-auto">
              <table className="w-full min-w-[620px] text-left text-xs">
                <thead className="ui-subsurface ui-text-secondary border-b ui-border">
                  <tr>
                    <th scope="col" className="px-3 sm:px-4 py-2.5 font-medium w-[22%]">Item</th>
                    <th scope="col" className="px-3 sm:px-4 py-2.5 font-medium">Observation</th>
                    <th scope="col" className="px-3 sm:px-4 py-2.5 font-medium w-[18%]">Source</th>
                    <th scope="col" className="px-3 sm:px-4 py-2.5 font-medium w-[112px]">Assessment</th>
                  </tr>
                </thead>
                <tbody className="divide-y ui-border">
                  {section.rows.map((row, rowIndex) => (
                    <tr key={`${sectionIndex}-${row.label}-${rowIndex}`} className="align-top">
                      <th scope="row" className="px-3 sm:px-4 py-3 font-medium ui-text-primary break-words">
                        {row.label}
                      </th>
                      <td className="px-3 sm:px-4 py-3 ui-text-secondary whitespace-pre-wrap break-words leading-relaxed">
                        {row.label === 'Started' ? formatLocalTimestamp(row.value) : row.value}
                      </td>
                      <td className="px-3 sm:px-4 py-3 ui-text-muted break-words">
                        {row.source}
                      </td>
                      <td className="px-3 sm:px-4 py-3">
                        <span className={`inline-flex rounded border ui-border px-2 py-1 text-[10px] font-semibold whitespace-nowrap ${getStatusClass(row.status)}`}>
                          {getStatusLabel(row.status)}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))}
        <p className="text-[11px] ui-text-muted border-t ui-border pt-3">
          Verified observations come from the alert or collected inventory. Caution items are interpretations, not confirmed root causes. Unknown means the available evidence is insufficient.
        </p>
      </div>
    </div>
  );
}
