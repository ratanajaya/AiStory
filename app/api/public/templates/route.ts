import { NextResponse } from 'next/server';
import { errorResponse } from '@/lib/apiError';
import { getPublicTemplates } from '@/lib/publicTemplates';

export async function GET() {
  try {
    return NextResponse.json(await getPublicTemplates());
  } catch (error) { return errorResponse(error); }
}
