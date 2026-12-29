export function visibleTemplate<T extends Record<string, unknown>>(template: T, isAdmin: boolean): T {
  template = { ...template, longTermMemory: template.longTermMemory ?? null };
  if (isAdmin) return template;
  const { isPublic: _isPublic, ...visible } = template;
  void _isPublic;
  return visible as T;
}
