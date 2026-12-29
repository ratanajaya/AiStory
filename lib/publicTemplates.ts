import dbConnect from '@/lib/mongodb';
import { TemplateModel } from '@/models';
import type { PublicCard } from '@/lib/anthology';

// Keep both the server-rendered collection and the public JSON response on the same allowlist.
export async function getPublicTemplates(): Promise<PublicCard[]> {
  await dbConnect();
  const templates = await TemplateModel.find({ isPublic: true, isActive: { $ne: false }, ownerEmail: { $exists: true } })
    .select('templateId name storyBackground imageUrl').sort({ createdAt: -1 }).lean();
  return templates.map(({ templateId, name, storyBackground, imageUrl }) => ({ templateId, name, storyBackground, imageUrl }));
}
