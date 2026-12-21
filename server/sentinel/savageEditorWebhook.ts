export type SavageEditorProductionStatus = 'completed' | 'failed';

export interface SavageEditorProductionWebhook {
  event_id: string;
  status: SavageEditorProductionStatus;
  title: string;
  text: string;
  job_id?: string;
  render_id?: string;
  output_file?: string;
}

function safeText(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .trim();
  return cleaned ? cleaned.slice(0, maxLength) : undefined;
}

export function normalizeSavageEditorWebhook(payload: unknown): SavageEditorProductionWebhook {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('SavageEditor webhook payload must be a JSON object.');
  }

  const source = payload as Record<string, unknown>;
  const eventId = safeText(source.event_id, 160);
  if (!eventId || !/^[A-Za-z0-9][A-Za-z0-9:._-]{0,159}$/.test(eventId)) {
    throw new Error('SavageEditor webhook event_id is missing or invalid.');
  }

  const status = source.status;
  if (status !== 'completed' && status !== 'failed') {
    throw new Error('SavageEditor webhook status must be completed or failed.');
  }

  const title = safeText(source.title, 120);
  const text = safeText(source.text, 600);
  if (!title || !text) {
    throw new Error('SavageEditor webhook requires a title and notification text.');
  }

  const jobId = safeText(source.job_id, 64);
  const renderId = safeText(source.render_id, 64);
  const outputFile = safeText(source.output_file, 512);

  return {
    event_id: eventId,
    status,
    title,
    text,
    ...(jobId ? { job_id: jobId } : {}),
    ...(renderId ? { render_id: renderId } : {}),
    ...(outputFile ? { output_file: outputFile } : {}),
  };
}
