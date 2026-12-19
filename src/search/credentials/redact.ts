const SENSITIVE_KEYS = new Set([
  'access_token',
  'accesstoken',
  'refresh_token',
  'refreshtoken',
  'client_secret',
  'clientsecret',
  'code',
  'authorization',
  'api_key',
  'apikey',
  'privatekey',
  'privatekeyid',
]);

const TOKEN_PATTERNS = [
  /Bearer\s+[A-Za-z0-9._-]+/gi,
  /ya29\.[A-Za-z0-9_-]+/g,
  /1\/\/[A-Za-z0-9_-]+/g,
  /GOCSPX-[A-Za-z0-9_-]+/g,
  /AIza[0-9A-Za-z-_]{20,}/g,
  /(access_token|refresh_token|client_secret|code|api_key|apikey)=[^&\s]+/gi,
];

export function redactTokens<T>(input: T): T {
  if (typeof input === 'string') {
    let str: string = input;
    str = str.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]');
    str = str.replace(/ya29\.[A-Za-z0-9_-]+/g, '[REDACTED]');
    str = str.replace(/1\/\/[A-Za-z0-9_-]+/g, '[REDACTED]');
    str = str.replace(/GOCSPX-[A-Za-z0-9_-]+/g, '[REDACTED]');
    str = str.replace(/AIza[0-9A-Za-z-_]{20,}/g, '[REDACTED]');
    str = str.replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, '[REDACTED]');
    str = str.replace(/(access_token|refresh_token|client_secret|code|api_key|apikey)=([^&\s]+)/gi, '$1=[REDACTED]');
    return str as unknown as T;
  }

  if (input === null || typeof input !== 'object') {
    return input;
  }

  if (Array.isArray(input)) {
    return input.map((item) => redactTokens(item)) as unknown as T;
  }

  const copy = { ...(input as Record<string, unknown>) };
  for (const [key, value] of Object.entries(copy)) {
    const normalizedKey = key.toLowerCase().replace(/[^a-z]/g, '');
    if (SENSITIVE_KEYS.has(normalizedKey) && typeof value === 'string') {
      copy[key] = '[REDACTED]';
    } else if (typeof value === 'object' && value !== null) {
      copy[key] = redactTokens(value);
    } else if (typeof value === 'string') {
      copy[key] = redactTokens(value);
    }
  }

  return copy as T;
}
