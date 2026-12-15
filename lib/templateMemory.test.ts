import { expect, it } from 'vitest';
import { TemplateModel } from '@/models';
import { createEmptyLongTermMemoryState } from '@/lib/bookMemory';
import { createBookMemoryFromTemplate, validateTemplateLongTermMemory } from '@/lib/templateMemory';

it('seeds independent book memories from a stored template without inheriting checkpoints', () => {
  const seed = {
    ...createEmptyLongTermMemoryState(),
    content: { schemaVersion: 1 as const, entries: {
      mara: { category: 'character', title: 'Mara', attributes: { aliases: ['Captain'], home: { city: 'Port' } } },
    } },
    revision: 9,
    checkpoint: { throughSegmentId: 'old-segment', fingerprint: 'old-fingerprint' },
    updatedAt: '2026-12-15T00:00:00.000Z',
  };
  const template = new TemplateModel({ longTermMemory: seed });
  const first = createBookMemoryFromTemplate(template.longTermMemory);
  const second = createBookMemoryFromTemplate(template.longTermMemory);
  expect(first).toEqual({ ...createEmptyLongTermMemoryState(), content: seed.content });
  (first.content.entries.mara.attributes.aliases as string[]).push('Sailor');
  (first.content.entries.mara.attributes.home as { city: string }).city = 'Forest';
  expect(second.content).toEqual(seed.content);
  expect(template.toObject().longTermMemory.content).toEqual(seed.content);
});

it('rejects a content-only payload and unsafe memory instead of silently clearing it', () => {
  expect(validateTemplateLongTermMemory({ schemaVersion: 1, entries: {} }).ok).toBe(false);
  const unsafe = JSON.parse('{"content":{"schemaVersion":1,"entries":{"mara":{"category":"character","title":"Mara","attributes":{"__proto__":"unsafe"}}}}}');
  expect(validateTemplateLongTermMemory(unsafe).ok).toBe(false);
});
