/**
 * Shared catalog for Google's generally available hosted Workspace MCP services.
 *
 * Keep this module free of server-only dependencies so both the MCP host and
 * the WebUI use the same canonical service IDs, names, and endpoint URLs.
 */
export const GOOGLE_WORKSPACE_OAUTH_ISSUER = 'https://accounts.google.com';

export const GOOGLE_WORKSPACE_SERVICES = [
  {
    id: 'gmail',
    title: 'Gmail',
    host: 'gmailmcp.googleapis.com',
    endpoint: 'https://gmailmcp.googleapis.com/mcp/v1',
    scopes: [
      'https://www.googleapis.com/auth/gmail.readonly',
      'https://www.googleapis.com/auth/gmail.compose',
      'https://www.googleapis.com/auth/gmail.modify',
    ],
    optionalScopes: [
      'https://www.googleapis.com/auth/gmail.settings.basic',
    ],
    setupNote: 'The optional gmail.settings.basic scope is required only for Gmail create_filter.',
  },
  {
    id: 'drive',
    title: 'Google Drive',
    host: 'drivemcp.googleapis.com',
    endpoint: 'https://drivemcp.googleapis.com/mcp/v1',
    scopes: [
      'https://www.googleapis.com/auth/drive.readonly',
      'https://www.googleapis.com/auth/drive.file',
    ],
  },
  {
    id: 'docs',
    title: 'Google Docs',
    host: 'docsmcp.googleapis.com',
    endpoint: 'https://docsmcp.googleapis.com/mcp/v1',
    scopes: [
      'https://www.googleapis.com/auth/drive.readonly',
      'https://www.googleapis.com/auth/drive.file',
      'https://www.googleapis.com/auth/documents.readonly',
      'https://www.googleapis.com/auth/documents',
    ],
  },
  {
    id: 'sheets',
    title: 'Google Sheets',
    host: 'sheetsmcp.googleapis.com',
    endpoint: 'https://sheetsmcp.googleapis.com/mcp/v1',
    scopes: [
      'https://www.googleapis.com/auth/drive.readonly',
      'https://www.googleapis.com/auth/drive.file',
      'https://www.googleapis.com/auth/spreadsheets.readonly',
      'https://www.googleapis.com/auth/spreadsheets',
    ],
  },
  {
    id: 'slides',
    title: 'Google Slides',
    host: 'slidesmcp.googleapis.com',
    endpoint: 'https://slidesmcp.googleapis.com/mcp/v1',
    scopes: [
      'https://www.googleapis.com/auth/drive.readonly',
      'https://www.googleapis.com/auth/drive.file',
      'https://www.googleapis.com/auth/presentations.readonly',
      'https://www.googleapis.com/auth/presentations',
    ],
  },
  {
    id: 'calendar',
    title: 'Google Calendar',
    host: 'calendarmcp.googleapis.com',
    endpoint: 'https://calendarmcp.googleapis.com/mcp/v1',
    scopes: [
      'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
      'https://www.googleapis.com/auth/calendar.events.freebusy',
      'https://www.googleapis.com/auth/calendar.events.readonly',
      'https://www.googleapis.com/auth/calendar.events',
    ],
  },
  {
    id: 'chat',
    title: 'Google Chat',
    host: 'chatmcp.googleapis.com',
    endpoint: 'https://chatmcp.googleapis.com/mcp/v1',
    scopes: [
      'https://www.googleapis.com/auth/chat.spaces.readonly',
      'https://www.googleapis.com/auth/chat.memberships.readonly',
      'https://www.googleapis.com/auth/chat.messages.readonly',
      'https://www.googleapis.com/auth/chat.messages.create',
      'https://www.googleapis.com/auth/chat.users.readstate',
      'https://www.googleapis.com/auth/chat.users.spacesettings',
      'https://www.googleapis.com/auth/chat.memberships',
      'https://www.googleapis.com/auth/chat.messages.reactions.create',
      'https://www.googleapis.com/auth/chat.spaces.create',
    ],
    setupNote: 'Google Chat write operations also require a configured Google Chat app.',
  },
  {
    id: 'tasks',
    title: 'Google Tasks',
    host: 'tasksmcp.googleapis.com',
    endpoint: 'https://tasksmcp.googleapis.com/mcp/v1',
    scopes: [
      'https://www.googleapis.com/auth/tasks.readonly',
      'https://www.googleapis.com/auth/tasks',
    ],
  },
  {
    id: 'people',
    title: 'Google Contacts',
    host: 'people.googleapis.com',
    endpoint: 'https://people.googleapis.com/mcp/v1',
    scopes: [
      'https://www.googleapis.com/auth/directory.readonly',
      'https://www.googleapis.com/auth/userinfo.profile',
      'https://www.googleapis.com/auth/contacts.readonly',
    ],
  },
] as const;

export type GoogleWorkspaceService = (typeof GOOGLE_WORKSPACE_SERVICES)[number] & { setupNote?: string; optionalScopes?: readonly string[] };
export type GoogleWorkspaceServiceId = GoogleWorkspaceService['id'];

const SERVICES_BY_ID = new Map<GoogleWorkspaceServiceId, GoogleWorkspaceService>(
  GOOGLE_WORKSPACE_SERVICES.map((service) => [service.id, service])
);

const SERVICES_BY_HOST = new Map<string, GoogleWorkspaceService>(
  GOOGLE_WORKSPACE_SERVICES.map((service) => [service.host, service])
);

export function getGoogleWorkspaceServiceById(
  id: GoogleWorkspaceServiceId
): GoogleWorkspaceService {
  return SERVICES_BY_ID.get(id)!;
}

/**
 * Resolve only canonical Google Workspace primary MCP endpoints.
 * The limited /mcp/v1self endpoints are intentionally not accepted here.
 */
export function getGoogleWorkspaceServiceForUrl(
  rawUrl: string
): GoogleWorkspaceService | undefined {
  try {
    const url = new URL(rawUrl);
    if (
      url.protocol !== 'https:' ||
      url.port ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname.replace(/\/$/, '') !== '/mcp/v1'
    ) {
      return undefined;
    }
    return SERVICES_BY_HOST.get(url.hostname.toLowerCase());
  } catch {
    return undefined;
  }
}

export function isGoogleWorkspaceServiceUrl(rawUrl: string): boolean {
  return getGoogleWorkspaceServiceForUrl(rawUrl) !== undefined;
}
