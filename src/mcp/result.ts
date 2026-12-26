/** Normalises an MCP tool result (works for success and error) into { ok, data, error, text }. */
export interface ParsedResult { ok: boolean; data: any; error?: { code: string; message: string; details?: any; hint?: string }; text: string }

export function parseToolResult(r: any): ParsedResult {
  const text = String(r?.content?.[0]?.text ?? '');
  if (!r?.isError) return { ok: true, data: r.structuredContent ?? {}, text };
  let error = r?._meta?.['twiggy/error']?.error;
  if (!error) { try { error = JSON.parse(text.slice(text.lastIndexOf('\n{'))).error; } catch { /* non-twiggy error */ } }
  error ??= { code: 'TOOL_ERROR', message: text.split('\n')[0].replace(/^ERROR [A-Z_]+: /, '') };
  return { ok: false, data: { error }, error, text };
}
