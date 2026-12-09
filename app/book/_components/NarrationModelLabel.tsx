import type { LlmConfig } from '@/types';
import _constant from '@/utils/_constant';

export default function NarrationModelLabel({
  model,
  prominent = false,
}: {
  model: LlmConfig | null | undefined;
  prominent?: boolean;
}) {
  if (!model) return null;

  const provider = _constant.llmServices[model.service].label;
  return (
    <span
      className={prominent
        ? 'inline-flex max-w-full items-center rounded-md border border-primary/40 bg-primary/10 px-2 py-1 text-sm font-medium text-foreground'
        : 'inline-block max-w-full truncate text-xs text-muted-foreground'}
      title={`Narration model: ${provider} · ${model.model}`}
    >
      Narration model: {provider} · {model.model}
    </span>
  );
}
