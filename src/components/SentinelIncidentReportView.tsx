import type { SentinelIncidentReport, SentinelReportFindingStatus } from '../types/sentinel.ts';
import { formatSentinelReportTimestamp } from '../utils/sentinelReportFormatting.ts';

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
            {formatSentinelReportTimestamp(report.generatedAt)}
          </span>
        </div>
        <p className="mt-3 text-sm ui-text-secondary leading-relaxed">{report.summary}</p>
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-4">
        {report.sections.map((section, sectionIndex) => {
          const isServiceSummary = section.presentation === 'service-summary';
          return (
            <details
              key={section.title}
              open={!section.defaultCollapsed}
              className="rounded-lg border ui-border overflow-hidden"
            >
              <summary className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 cursor-pointer ui-subsurface select-none">
                <span className="text-sm font-semibold ui-text-primary">{section.title}</span>
                <span className="text-[10px] ui-text-muted tabular-nums">
                  {section.rows.length} {isServiceSummary
                    ? (section.rows.length === 1 ? 'service' : 'services')
                    : (section.rows.length === 1 ? 'finding' : 'findings')}
                </span>
              </summary>
              <div className="overflow-x-auto border-t ui-border">
                <table className="w-full min-w-[620px] text-left text-xs">
                  <thead className="ui-subsurface ui-text-secondary border-b ui-border">
                    <tr>
                      <th scope="col" className="px-3 sm:px-4 py-2.5 font-medium w-[22%]">
                        {isServiceSummary ? 'Service' : 'Item'}
                      </th>
                      <th scope="col" className="px-3 sm:px-4 py-2.5 font-medium">
                        {isServiceSummary ? 'Current finding' : 'Observation'}
                      </th>
                      <th scope="col" className="px-3 sm:px-4 py-2.5 font-medium w-[18%]">
                        {isServiceSummary ? 'Host' : 'Source'}
                      </th>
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
                          {row.label === 'Started' || row.label.endsWith(' — Started')
                            ? formatSentinelReportTimestamp(row.value)
                            : row.value}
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
            </details>
          );
        })}
        <p className="text-[11px] ui-text-muted border-t ui-border pt-3">
          Verified observations come from the alert or collected inventory. Caution items are interpretations, not confirmed root causes. Not collected means a check was intentionally skipped; Unknown means available evidence was insufficient.
        </p>
      </div>
    </div>
  );
}
