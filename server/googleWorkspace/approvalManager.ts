import crypto from 'node:crypto';
import {
  callGoogleWorkspaceMcpTool,
  createGoogleWorkspaceApprovalId,
  type GoogleWorkspaceApprovalRequest,
  type GoogleWorkspaceApprovalResponse,
} from '../googleWorkspaceMcp.ts';
import { getGoogleWorkspaceServiceForUrl } from '../../src/config/googleWorkspace.ts';
import type { McpPendingApproval, ToolExecutionLog } from '../../src/types/assistant.ts';

const MAX_ELICITATION_ROUNDS = 3;
const APPROVAL_TTL_MS = 15 * 60 * 1000;

interface PendingGoogleWorkspaceApproval {
  serverId: string;
  toolName: string;
  upstreamToolName: string;
  args: Record<string, unknown>;
  requestState: string;
  requestKey: string;
  responseFieldName: string;
  round: number;
  expiresAt: number;
  presentation: McpPendingApproval;
}

export interface GoogleWorkspaceApprovalServer {
  id: string;
  name: string;
  url?: string;
  status: string;
  googleWorkspace?: {
    oauthConnectionId: string;
  };
}

export interface GoogleWorkspaceApprovalDependencies {
  getServer(serverId: string): GoogleWorkspaceApprovalServer | undefined;
  getAccessToken(server: GoogleWorkspaceApprovalServer): Promise<string>;
  recordLog(log: ToolExecutionLog): void;
}

export interface GoogleWorkspaceApprovalResult {
  status: 'completed' | 'denied' | 'cancelled' | 'pending' | 'error';
  result?: unknown;
  pendingApproval?: McpPendingApproval;
}

/**
 * Owns the complete trusted, host-side Google Workspace approval lifecycle.
 * The model receives only the presentation object; requestState and the
 * original tool arguments remain in this server-side, one-use store.
 */
export class GoogleWorkspaceApprovalManager {
  private readonly pending = new Map<string, PendingGoogleWorkspaceApproval>();

  create(
    server: GoogleWorkspaceApprovalServer,
    toolName: string,
    upstreamToolName: string,
    args: Record<string, unknown>,
    request: GoogleWorkspaceApprovalRequest,
    round = 1
  ): McpPendingApproval {
    const createdAt = Date.now();
    for (const [id, entry] of this.pending) {
      if (entry.expiresAt <= createdAt) this.pending.delete(id);
    }

    const id = createGoogleWorkspaceApprovalId();
    const serverHost = server.url ? new URL(server.url).hostname : 'Google Workspace';
    const expiresAt = createdAt + APPROVAL_TTL_MS;
    const presentation: McpPendingApproval = {
      id,
      serviceTitle: getGoogleWorkspaceServiceForUrl(server.url || '')?.title || 'Google Workspace',
      serverName: server.name,
      serverHost,
      toolName,
      message: request.message,
      question: request.question,
      choices: request.choices,
      createdAt: new Date(createdAt).toISOString(),
      expiresAt: new Date(expiresAt).toISOString(),
      status: 'pending',
    };

    this.pending.set(id, {
      serverId: server.id,
      toolName,
      upstreamToolName,
      args: structuredClone(args),
      requestState: request.requestState,
      requestKey: request.requestKey,
      responseFieldName: request.responseFieldName,
      round,
      expiresAt,
      presentation,
    });
    return presentation;
  }

  async respond(
    approvalId: string,
    response: GoogleWorkspaceApprovalResponse,
    dependencies: GoogleWorkspaceApprovalDependencies
  ): Promise<GoogleWorkspaceApprovalResult> {
    const pending = this.pending.get(approvalId);
    if (!pending) {
      throw new Error('This Google Workspace approval is no longer available. Refresh the chat and try again.');
    }
    if (pending.expiresAt <= Date.now()) {
      this.pending.delete(approvalId);
      throw new Error('This Google Workspace approval expired. Ask Jarvis to repeat the action.');
    }
    if (response.action === 'accept') {
      const selectedValue = response.value || '';
      if (!pending.presentation.choices.some((choice) => choice.value === selectedValue)) {
        throw new Error('The selected Google Workspace approval option is not valid for this request.');
      }
    }

    const server = dependencies.getServer(pending.serverId);
    if (!server || server.status !== 'connected' || !server.googleWorkspace || !server.url) {
      this.pending.delete(approvalId);
      throw new Error('The Google Workspace MCP connection is no longer available.');
    }

    // Consume synchronously before any asynchronous work. Two concurrent
    // submissions of the same approval ID must never execute the action twice.
    this.pending.delete(approvalId);

    let accessToken: string;
    try {
      accessToken = await dependencies.getAccessToken(server);
    } catch {
      throw new Error('The Google Workspace OAuth session is unavailable. Reconnect the Workspace service.');
    }
    const started = Date.now();
    let callResult;
    try {
      callResult = await callGoogleWorkspaceMcpTool(
        server.url,
        accessToken,
        pending.upstreamToolName,
        pending.args,
        {
          requestState: pending.requestState,
          requestKey: pending.requestKey,
          responseFieldName: pending.responseFieldName,
          response,
        }
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Google Workspace approval could not be completed.';
      const details = error instanceof Error && 'data' in error
        ? JSON.stringify((error as { data?: unknown }).data)
        : '';
      const deniedByGoogle = /User(?:Denied|Cancelled)Action/i.test(`${message} ${details}`);
      if (!deniedByGoogle) throw error;

      const status = response.action === 'cancel' ? 'cancelled' : 'denied';
      const result = {
        message: status === 'cancelled'
          ? 'The Google Workspace approval was cancelled. No action was performed.'
          : 'The Google Workspace action was declined. No action was performed.',
      };
      dependencies.recordLog({
        id: `tool-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        serverId: server.id,
        toolName: pending.toolName,
        args: pending.args,
        result,
        durationMs: Date.now() - started,
        status: 'error',
        timestamp: new Date().toISOString(),
        stopAgent: true,
      });
      return { status, result };
    }

    if (callResult.approval) {
      if (pending.round >= MAX_ELICITATION_ROUNDS) {
        const result = {
          message: `Google Workspace requested more than ${MAX_ELICITATION_ROUNDS} approval rounds. Jarvis stopped without submitting another response.`,
        };
        dependencies.recordLog({
          id: `tool-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
          serverId: server.id,
          toolName: pending.toolName,
          args: pending.args,
          result,
          durationMs: Date.now() - started,
          status: 'error',
          timestamp: new Date().toISOString(),
          stopAgent: true,
        });
        return { status: 'error', result };
      }

      const nextApproval = this.create(
        server,
        pending.toolName,
        pending.upstreamToolName,
        pending.args,
        callResult.approval,
        pending.round + 1
      );
      return { status: 'pending', pendingApproval: nextApproval };
    }

    const rawResult = callResult.result;
    const responseContent = Array.isArray(rawResult.content)
      ? rawResult.content as Array<{ type?: string; text?: string }>
      : [];
    const joined = responseContent
      .filter((item) => item.type === 'text' && typeof item.text === 'string')
      .map((item) => item.text as string)
      .join('\n');
    const structuredContent = rawResult.structuredContent;
    let parsed: unknown = structuredContent && typeof structuredContent === 'object' && !Array.isArray(structuredContent)
      ? structuredContent
      : rawResult;
    if (joined) {
      parsed = joined;
      try {
        parsed = JSON.parse(joined);
      } catch {
        // Keep plain text when Google Workspace returns a textual result.
      }
    }

    const isError = rawResult.isError === true;
    const selectedValue = response.action === 'accept' ? response.value : undefined;
    const status = !isError
      ? 'completed'
      : response.action === 'cancel'
        ? 'cancelled'
        : selectedValue === 'DENY_ONCE'
          ? 'denied'
          : 'error';
    dependencies.recordLog({
      id: `tool-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      serverId: server.id,
      toolName: pending.toolName,
      args: pending.args,
      result: parsed,
      durationMs: Date.now() - started,
      status: isError ? 'error' : 'ok',
      timestamp: new Date().toISOString(),
      ...(isError ? { stopAgent: true } : {}),
    });
    return { status, result: parsed };
  }
}
