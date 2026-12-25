export async function forwardOracleRequest(
  request: Request,
  configuredOrigin: string | undefined,
  cors: HeadersInit,
  fetcher: typeof fetch = fetch,
): Promise<Response> {
  const url = new URL(request.url);
  const origin = (configuredOrigin || 'https://earshelf-api-wellsgem.duckdns.org').replace(/\/$/, '');
  const upstreamRequest = new Request(origin + url.pathname + url.search, request);
  upstreamRequest.headers.set('X-App-Source', 'tapestry');
  const geminiConsent = request.headers.get('X-AI-Gemini-Consent');
  if (geminiConsent) upstreamRequest.headers.set('X-AI-Gemini-Consent', geminiConsent);
  const upstream = await fetcher(upstreamRequest);
  const headers = new Headers(upstream.headers);
  for (const [key, value] of Object.entries(cors)) headers.set(key, value as string);
  headers.set('Vary', 'Origin');
  return new Response(upstream.body, { status: upstream.status, statusText: upstream.statusText, headers });
}
