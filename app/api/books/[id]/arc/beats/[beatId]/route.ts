import { getActor, guardGuestMutation } from '@/lib/guest';
import { errorResponse, errorResponseFromMessage } from '@/lib/apiError';
import { applyArcBeatAction, parseArcBeatAction, parseArcDraftRef } from '@/lib/storyArc';
import { mutateArcDraft } from '@/lib/storyArcStore';

// One beat of the draft: start/abort writing, add a version, select or edit a
// version, edit the direction, or keep a stale beat. Changing a beat's
// selected prose marks later written beats stale.
async function patchHandler(
  request: Request,
  { params }: { params: Promise<{ id: string; beatId: string }> },
) {
  try {
    const actor = await getActor();
    if (!actor) return errorResponseFromMessage('Unauthorized', 401);

    const body = await request.json().catch(() => null);
    const ref = parseArcDraftRef(body);
    const action = parseArcBeatAction(body);
    if (!ref || !action) return errorResponseFromMessage('Invalid arc segment action.', 400);

    const { id, beatId } = await params;
    return mutateArcDraft(id, actor, ref, (draft) => applyArcBeatAction(draft, beatId, action));
  } catch (error) {
    return errorResponse(error);
  }
}

export const PATCH = guardGuestMutation(patchHandler);
