import { useState } from 'react';
import { ExternalLink, File, FileImage, FileSpreadsheet, FileText, FileVideo, Folder, HardDrive, Presentation, RefreshCw } from 'lucide-react';
import type { WebUiPayload, WorkspaceDriveFileSummary } from '../types/assistant.ts';
import { parseGoogleWorkspaceDashboard, type GoogleWorkspaceDashboardService } from '../webui/googleWorkspace.ts';

type DriveDashboardData = Extract<WebUiPayload, { kind: 'drive_dashboard' }>;

interface GoogleDriveDashboardProps {
  data: DriveDashboardData;
  onCallWorkspaceTool: (service: GoogleWorkspaceDashboardService, toolName: string, args: Record<string, unknown>) => Promise<unknown>;
  onUpdateWebUi: (payload: WebUiPayload) => void;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    try {
      const parsed: unknown = JSON.parse(value);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
    } catch {
      return {};
    }
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function fileRows(value: unknown): unknown[] {
  const record = asRecord(value);
  if (Array.isArray(record.files)) return record.files;
  if (Array.isArray(record.items)) return record.items;
  if (Array.isArray(record.results)) return record.results;
  return [];
}

function fileType(mimeType: string) {
  if (mimeType === 'application/vnd.google-apps.folder') return { label: 'Folder', Icon: Folder };
  if (mimeType === 'application/vnd.google-apps.document' || mimeType === 'application/pdf' || mimeType.startsWith('text/')) return { label: mimeType === 'application/pdf' ? 'PDF' : 'Document', Icon: FileText };
  if (mimeType === 'application/vnd.google-apps.spreadsheet' || mimeType.includes('spreadsheet')) return { label: 'Spreadsheet', Icon: FileSpreadsheet };
  if (mimeType === 'application/vnd.google-apps.presentation' || mimeType.includes('presentation')) return { label: 'Presentation', Icon: Presentation };
  if (mimeType.startsWith('image/')) return { label: 'Image', Icon: FileImage };
  if (mimeType.startsWith('video/')) return { label: 'Video', Icon: FileVideo };
  return { label: 'File', Icon: File };
}

function formatModifiedTime(value?: string): string {
  if (!value) return 'Modified date unavailable';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('en-PH', {
    timeZone: 'Asia/Manila',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

function formatFileSize(size?: number): string | undefined {
  if (typeof size !== 'number' || !Number.isFinite(size) || size < 0) return undefined;
  if (size < 1024) return size + ' B';
  if (size < 1024 * 1024) return (size / 1024).toFixed(1) + ' KB';
  if (size < 1024 * 1024 * 1024) return (size / (1024 * 1024)).toFixed(1) + ' MB';
  return (size / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}

export function GoogleDriveDashboard({ data, onCallWorkspaceTool, onUpdateWebUi }: GoogleDriveDashboardProps) {
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    setError(null);
    try {
      const raw = await onCallWorkspaceTool('drive', 'list_recent_files', {
        pageSize: 10,
        orderBy: 'recency',
        excludeContentSnippets: true,
      });
      const parsed = parseGoogleWorkspaceDashboard('drive_dashboard', data.title || 'Google Drive', 'Recent files', {
        ...asRecord(raw),
        view: 'recent',
        files: fileRows(raw),
      });
      if (!parsed || parsed.kind !== 'drive_dashboard') throw new Error('Google Drive returned an unexpected file list.');
      onUpdateWebUi(parsed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to refresh Google Drive files.');
    } finally {
      setIsRefreshing(false);
    }
  };

  return (
    <div className="h-full min-h-0 flex flex-col ui-surface border rounded-xl overflow-hidden">
      <header className="px-4 sm:px-6 py-4 border-b ui-border flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <HardDrive className="w-5 h-5 ui-accent-text shrink-0" />
            <h2 className="text-lg font-semibold ui-text-primary">{data.title || 'Google Drive'}</h2>
          </div>
          <p className="text-xs ui-text-muted mt-1">Recently modified files · Open files in Google Drive for details</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a href="https://drive.google.com/drive/recent" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border ui-accent-soft px-3 py-2 text-xs font-medium">
            Open Google Drive <ExternalLink className="w-3.5 h-3.5" />
          </a>
          <button type="button" onClick={() => void refresh()} disabled={isRefreshing} className="inline-flex items-center gap-1.5 rounded-lg border ui-control px-3 py-2 text-xs ui-text-secondary disabled:opacity-50">
            <RefreshCw className={'w-3.5 h-3.5 ' + (isRefreshing ? 'animate-spin' : '')} /> Refresh
          </button>
        </div>
      </header>

      {error && <div role="alert" className="mx-4 sm:mx-6 mt-3 rounded-lg border ui-status-error-box px-3 py-2 text-xs">{error}</div>}

      <div className="px-4 sm:px-6 py-3 border-b ui-border flex items-center justify-between gap-2 shrink-0">
        <div className="text-sm font-semibold ui-text-primary">Recent files</div>
        <div className="text-xs ui-text-muted">{data.files.length} shown</div>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto divide-y ui-border">
        {data.files.length === 0 ? (
          <div className="min-h-48 flex flex-col items-center justify-center text-center gap-2 p-6">
            <HardDrive className="w-8 h-8 ui-text-muted" />
            <div className="text-sm font-medium ui-text-primary">No recent files returned</div>
            <p className="text-xs ui-text-muted max-w-md">Refresh to check your recent Drive activity, or open Google Drive to browse everything.</p>
          </div>
        ) : data.files.slice(0, 10).map((file: WorkspaceDriveFileSummary) => {
          const type = fileType(file.mimeType);
          const Icon = type.Icon;
          const link = file.webViewLink || 'https://drive.google.com/drive/recent';
          return (
            <article key={file.id} className="px-4 sm:px-6 py-3.5 hover:ui-subsurface transition-colors">
              <div className="flex items-start gap-3">
                <Icon className="w-4 h-4 ui-accent-text shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium ui-text-primary break-words">{file.name}</div>
                  <div className="text-xs ui-text-muted mt-1">{type.label} · {formatModifiedTime(file.modifiedTime)}{file.owner ? ' · ' + file.owner : ''}</div>
                  {formatFileSize(file.sizeBytes) && <div className="text-[11px] ui-text-muted mt-1">{formatFileSize(file.sizeBytes)}</div>}
                </div>
                <a href={link} target="_blank" rel="noopener noreferrer" aria-label={'Open ' + file.name + ' in Google Drive'} className="inline-flex items-center gap-1.5 rounded-lg border ui-control px-2.5 py-2 text-xs ui-text-secondary shrink-0">
                  Open <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            </article>
          );
        })}
      </div>
      <footer className="px-4 sm:px-6 py-3 border-t ui-border text-[11px] ui-text-muted shrink-0">
        Jarvis shows a recent-file summary. Folder browsing, search, preview, editing, and sharing stay in Google Drive.
      </footer>
    </div>
  );
}
