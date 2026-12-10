import type { SentinelConnectivityStatus, SentinelUiEvent } from '../../src/types/sentinel.ts';

export type { SentinelConnectivityStatus, SentinelUiEvent };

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
