export type SentinelReportFindingStatus = 'verified' | 'caution' | 'unknown' | 'recommended' | 'not_collected';

export interface SentinelReportRow {
  label: string;
  value: string;
  status: SentinelReportFindingStatus;
  source: string;
}

export type SentinelReportSectionPresentation = 'standard' | 'service-summary';

export interface SentinelReportSection {
  title: string;
  rows: SentinelReportRow[];
  presentation?: SentinelReportSectionPresentation;
  defaultCollapsed?: boolean;
}

export interface SentinelIncidentReport {
  title: string;
  subtitle: string;
  status: 'firing' | 'resolved';
  summary: string;
  generatedAt: string;
  sections: SentinelReportSection[];
}

export type SentinelConnectivityStatus = 'unknown' | 'online' | 'offline';

export interface SentinelUiEvent {
  id: string;
  type: 'incident' | 'connectivity' | 'scheduler' | 'production';
  status: 'investigating' | 'diagnosed' | 'resolved' | 'offline' | 'online' | 'error' | 'completed';
  title: string;
  text: string;
  timestamp: string;
  engineUsed?: string;
  report?: SentinelIncidentReport;
}
