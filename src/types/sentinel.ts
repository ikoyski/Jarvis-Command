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
