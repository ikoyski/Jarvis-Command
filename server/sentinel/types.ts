export type SentinelConnectivityStatus = 'unknown' | 'online' | 'offline';

export interface SentinelUiEvent {
  id: string;
  type: 'incident' | 'connectivity';
  status: 'investigating' | 'diagnosed' | 'resolved' | 'offline' | 'online' | 'error';
  title: string;
  text: string;
  timestamp: string;
  engineUsed?: string;
}

export interface SentinelAlert {
  status: 'firing' | 'resolved';
  fingerprint: string;
  labels: Record<string, string>;
  annotations: Record<string, string>;
  startsAt?: string;
  endsAt?: string;
  generatorURL?: string;
  dashboardURL?: string;
  panelURL?: string;
  values: Record<string, number>;
  valueString?: string;
}

export interface GrafanaWebhookEvent {
  status: 'firing' | 'resolved';
  receiver?: string;
  groupKey?: string;
  externalURL?: string;
  groupLabels: Record<string, string>;
  commonLabels: Record<string, string>;
  commonAnnotations: Record<string, string>;
  alerts: SentinelAlert[];
  truncatedAlerts: number;
}
