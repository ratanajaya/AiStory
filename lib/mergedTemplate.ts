import dbConnect from '@/lib/mongodb';
import { KeyValueModel, TemplateModel } from '@/models';
import type { DefaultValue, KeyValue, Template } from '@/types';
import type { Actor } from '@/lib/guest';
import { mergePromptBuilderWithDefaults } from '@/lib/promptBuilderConfig';
import { visibleTemplate } from '@/lib/templateVisibility';

// The actor's template with its Prompt Builder merged over the global
// keyvalues.defaultValue prompts and the built-in narration mode defaults.
export async function getMergedTemplate(templateId: string, actor: Actor): Promise<Template | null> {
  await dbConnect();
  const template = await TemplateModel.findOne({
    templateId,
    ...actor.filter,
  });
  if (!template) return null;

  const defaultDoc = await KeyValueModel.findOne<KeyValue>({ key: 'defaultValue' });
  const defaults = (defaultDoc?.value as DefaultValue | undefined)?.promptBuilder;
  return {
    ...visibleTemplate(template.toObject(), actor.isAdmin),
    promptBuilder: mergePromptBuilderWithDefaults(template.promptBuilder, defaults),
  } as Template;
}
