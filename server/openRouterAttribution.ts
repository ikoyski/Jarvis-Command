/**
 * OpenRouter app attribution for the internal Jarvis Command deployment.
 *
 * JARVIS_PUBLIC_URL is already required for production deployments and is the
 * browser-facing application URL. Without it (for example, local development
 * before the URL is configured), do not send an invalid or guessed referer.
 */
export function getOpenRouterAttributionHeaders(
  env: Pick<NodeJS.ProcessEnv, 'JARVIS_PUBLIC_URL'> = process.env
): Record<string, string> {
  const referer = env.JARVIS_PUBLIC_URL?.trim();
  if (!referer) {
    return { 'X-OpenRouter-Title': 'Jarvis Command' };
  }

  return {
    'HTTP-Referer': referer,
    'X-OpenRouter-Title': 'Jarvis Command',
    'X-OpenRouter-App-Visibility': 'hidden',
  };
}
