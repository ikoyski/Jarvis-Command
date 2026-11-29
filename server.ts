import 'dotenv/config';
import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { executeAssistantTurn, getEngineStatus } from './server/agentOrchestrator.ts';
import {
  TtsQuotaError,
  synthesizePersonaSpeech,
  transcribeAudioClip,
} from './server/geminiClient.ts';
import { mcpManager } from './server/mcpManager.ts';
import { VOICE_PERSONAS } from './src/config/voices.ts';
import type { EngineMode, PrebuiltVoiceName, VoicePersona } from './src/types/assistant.ts';

async function startServer() {
  await mcpManager.init();

  const app = express();
  app.use(express.json({ limit: '15mb' }));

  app.get('/api/status', async (req, res) => {
    try {
      const mode = (String(req.query.mode || 'auto') as EngineMode) || 'auto';
      const engine = await getEngineStatus(mode);
      res.json({
        engine,
        servers: mcpManager.listServers(),
        recentLogs: mcpManager.getRecentToolLogs(),
        homeEntities: mcpManager.getHomeEntitiesSnapshot(),
        claudeMcpConfig: mcpManager.buildClaudeCodeMcpConfig(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Status check failed' });
    }
  });

  app.post('/api/assistant/chat', async (req, res) => {
    try {
      const { prompt, history, voiceId, customPersona, engineMode } = req.body as {
        prompt?: string;
        history?: Array<{ role: 'user' | 'assistant'; text: string }>;
        voiceId?: string;
        customPersona?: Partial<VoicePersona>;
        engineMode?: EngineMode;
      };

      if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
        return res.status(400).json({ error: 'Prompt text is required.' });
      }

      const basePersona =
        VOICE_PERSONAS.find((v) => v.id === voiceId) || VOICE_PERSONAS[0];
      const activePersona: VoicePersona = {
        ...basePersona,
        ...(customPersona?.stylePrompt ? { stylePrompt: customPersona.stylePrompt } : {}),
        ...(customPersona?.prebuiltVoice ? { prebuiltVoice: customPersona.prebuiltVoice } : {}),
        ...(customPersona?.systemPersonaHint
          ? { systemPersonaHint: customPersona.systemPersonaHint }
          : {}),
      };

      const result = await executeAssistantTurn({
        prompt: prompt.trim(),
        history: Array.isArray(history) ? history : [],
        voicePersona: activePersona,
        preferredMode: engineMode || 'auto',
      });

      res.json({
        ...result,
        homeEntities: mcpManager.getHomeEntitiesSnapshot(),
        recentLogs: mcpManager.getRecentToolLogs(),
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Assistant execution failed';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/tts', async (req, res) => {
    try {
      const { text, voiceId, prebuiltVoice, stylePrompt } = req.body as {
        text?: string;
        voiceId?: string;
        prebuiltVoice?: PrebuiltVoiceName;
        stylePrompt?: string;
      };

      if (!text || typeof text !== 'string' || !text.trim()) {
        return res.status(400).json({ error: 'Text is required for speech synthesis.' });
      }

      const persona = VOICE_PERSONAS.find((v) => v.id === voiceId) || VOICE_PERSONAS[0];
      const audio = await synthesizePersonaSpeech({
        text: text.trim(),
        prebuiltVoice: prebuiltVoice || persona.prebuiltVoice,
        stylePrompt: stylePrompt?.trim() || persona.stylePrompt,
      });

      res.json(audio);
    } catch (err) {
      if (err instanceof TtsQuotaError) {
        return res.status(429).json({ error: err.message, code: err.code });
      }
      const message = err instanceof Error ? err.message : 'TTS synthesis failed';
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/transcribe', async (req, res) => {
    try {
      const { base64Audio, mimeType } = req.body as {
        base64Audio?: string;
        mimeType?: string;
      };

      if (!base64Audio || typeof base64Audio !== 'string') {
        return res.status(400).json({ error: 'Audio payload is required.' });
      }

      const transcript = await transcribeAudioClip({
        base64Audio,
        mimeType: mimeType || 'audio/webm',
      });

      res.json({ transcript });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Transcription failed';
      res.status(500).json({ error: message });
    }
  });

  app.get('/api/mcp/servers', (_req, res) => {
    res.json({
      servers: mcpManager.listServers(),
      recentLogs: mcpManager.getRecentToolLogs(),
      claudeMcpConfig: mcpManager.buildClaudeCodeMcpConfig(),
    });
  });

  app.post('/api/mcp/servers', async (req, res) => {
    try {
      const {
        name,
        transport,
        url,
        bearerToken,
        clientId,
        clientSecret,
        headerMode,
        customHeaders,
        command,
        args,
        description,
      } = req.body as {
        name?: string;
        transport?: 'streamable-http' | 'stateless-http' | 'sse' | 'stdio-config';
        url?: string;
        bearerToken?: string;
        clientId?: string;
        clientSecret?: string;
        headerMode?: 'auto' | 'cloudflare-access' | 'custom';
        customHeaders?: Record<string, string>;
        command?: string;
        args?: string[];
        description?: string;
      };

      if (!name || typeof name !== 'string' || !name.trim()) {
        return res.status(400).json({ error: 'Server name is required.' });
      }

      if (transport === 'stdio-config') {
        if (!command || typeof command !== 'string' || !command.trim()) {
          return res.status(400).json({ error: 'Command is required for stdio config entries.' });
        }
        const entry = mcpManager.addStdioConfigEntry({
          name: name.trim(),
          command: command.trim(),
          args: Array.isArray(args) ? args.map(String) : [],
          description,
        });
        return res.json({
          server: entry,
          servers: mcpManager.listServers(),
          claudeMcpConfig: mcpManager.buildClaudeCodeMcpConfig(),
        });
      }

      if (!url || typeof url !== 'string' || !url.trim()) {
        return res.status(400).json({ error: 'MCP Server URL is required.' });
      }

      const resolvedTransport: 'streamable-http' | 'stateless-http' | 'sse' =
        transport === 'stateless-http'
          ? 'stateless-http'
          : transport === 'sse'
            ? 'sse'
            : 'streamable-http';

      const resolvedHeaderMode: 'auto' | 'cloudflare-access' | 'custom' =
        headerMode === 'cloudflare-access' || headerMode === 'custom' ? headerMode : 'auto';

      const sanitizedCustomHeaders =
        customHeaders && typeof customHeaders === 'object' && !Array.isArray(customHeaders)
          ? Object.fromEntries(
              Object.entries(customHeaders).map(([k, v]) => [String(k), String(v)])
            )
          : undefined;

      const entry = await mcpManager.addRemoteMcpServer({
        name: name.trim(),
        transport: resolvedTransport,
        url: url.trim(),
        bearerToken: typeof bearerToken === 'string' ? bearerToken : undefined,
        clientId: typeof clientId === 'string' ? clientId : undefined,
        clientSecret: typeof clientSecret === 'string' ? clientSecret : undefined,
        headerMode: resolvedHeaderMode,
        customHeaders: sanitizedCustomHeaders,
      });

      res.json({
        server: entry,
        servers: mcpManager.listServers(),
        claudeMcpConfig: mcpManager.buildClaudeCodeMcpConfig(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add MCP server' });
    }
  });

  app.delete('/api/mcp/servers/:id', async (req, res) => {
    try {
      await mcpManager.removeServer(req.params.id);
      res.json({
        servers: mcpManager.listServers(),
        claudeMcpConfig: mcpManager.buildClaudeCodeMcpConfig(),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to remove server' });
    }
  });

  app.post('/api/mcp/call', async (req, res) => {
    try {
      const { toolName, args } = req.body as {
        toolName?: string;
        args?: Record<string, unknown>;
      };

      if (!toolName || typeof toolName !== 'string') {
        return res.status(400).json({ error: 'toolName is required.' });
      }

      const outcome = await mcpManager.callTool(toolName, args || {});
      res.json({
        ...outcome,
        homeEntities: mcpManager.getHomeEntitiesSnapshot(),
        recentLogs: mcpManager.getRecentToolLogs(),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'MCP tool call failed' });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`Jarvis Command listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Jarvis Command server:', err);
  process.exit(1);
});
