import type { Context } from 'hono';

export type ValidationHook = (
  result: { success: boolean; error?: { issues: { path: PropertyKey[]; message: string }[] } },
  c: Context,
) => Response | undefined;

/** Every JSON body is validated at the boundary; failures share one client-safe shape. */
export const validationHook: ValidationHook = (result, c) => {
  if (result.success) return;
  const issues = (result.error?.issues ?? []).map((i) => ({ path: i.path.map(String).join('.'), message: i.message }));
  return c.json({ error: issues[0]?.message ?? 'Validation failed', code: 'VALIDATION_FAILED', issues }, 400);
};
