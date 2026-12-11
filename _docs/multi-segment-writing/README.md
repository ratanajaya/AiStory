# Multi-segment writing: Story Arc proposal

Status: design proposal; no application changes implemented. Written December 11, 2026.

## Recommendation

Add **Write an arc**, an optional layer above the current segment workflow. The user describes where the story should go; the AI chooses a bounded number of segments, plans their progression, writes them sequentially using the existing narration mechanism, and checks what it actually wrote before continuing.

**The entire result remains a separate draft until the user reviews it and chooses Add to book.** This is the user's confirmed preference for this design. Generating the arc requires one creative prompt, not a prompt or approval for every segment.

Implement this as a small, explicit controller with planner, writer, and reviewer calls. These are responsibilities, not separate autonomous agents or services. The same selected model can perform all three. Start with a fixed plan and bounded corrections; consider adaptive replanning only after evaluating the simpler version.

Start with the [interactive visual walkthrough](visual-guide.html) or the [standalone workflow diagram](workflow-overview.svg). Read the [worked example](worked-example.md) for the intended experience and the [implementation plan](implementation-plan.md) for proposed contracts, persistence, and delivery steps.

## Problem and success condition

The current editor helps the user turn a direction into one segment. Even the existing Start → End mode connects endpoints within a single segment. A month-long journey involving repeated battles and progressive losses still makes the user invent and submit every intermediate direction.

The new layer should make those intermediate creative decisions while respecting established canon, the user's required events, and the exact requested stopping point. The user should be able to read the finished arc, make an occasional correction, and add it as ordinary story segments.

Success is a coherent progression from A to B, rather than several independently plausible passages. Scenes should change the situation, characters should remember earlier events, time should advance convincingly, and the final segment should stop where requested.

## What exists today

These observations come from the repository, not assumptions about a future implementation.

| Existing capability | Evidence and design implication |
| --- | --- |
| Four single-segment direction modes | [`lib/narrationModes.ts`](../../lib/narrationModes.ts) defines Full outline, Start → End, Start only, and Events. The arc sits above these modes. |
| Shared narration request builder | [`lib/narrationRequest.ts`](../../lib/narrationRequest.ts) combines a template, book context, direction, and mode. Reuse it for each planned segment. |
| Context assembled from the book | [`lib/bookStoryContext.ts`](../../lib/bookStoryContext.ts) and [`utils/_promptUtil.ts`](../../utils/_promptUtil.ts) include background, chapter summaries, current prose or summaries, and long-term memory. |
| Candidate generation and acceptance | [`app/book/[bookId]/page.tsx`](../../app/book/%5BbookId%5D/page.tsx) saves a user direction, streams a candidate, and saves assistant prose on acceptance. Candidates currently live in page state. Reuse the narration behavior, not repeated clicks through this UI. |
| Narrow segment mutations | [`app/api/books/[id]/segments/route.ts`](../../app/api/books/%5Bid%5D/segments/route.ts) appends one segment and prevents duplicate IDs. It does not implement atomic whole-arc acceptance. |
| Character-profile memory | [`lib/bookMemoryGeneration.ts`](../../lib/bookMemoryGeneration.ts) intentionally excludes chronology, injuries, current status, locations, and unresolved threads. Arc continuity needs a separate temporary ledger. |
| Existing provider and usage plumbing | [`lib/actorSettings.ts`](../../lib/actorSettings.ts), [`lib/aiEndpointDynamic.ts`](../../lib/aiEndpointDynamic.ts), and [`lib/trial.ts`](../../lib/trial.ts) resolve credentials, call providers, and enforce generation funding. Preserve those rules. |

The context formatter currently includes assistant prose, not user directions, as previous story. Generated directions must therefore be saved for ordinary retry behavior, while continuity must come from generated prose and the arc's explicit context.

## User experience

1. The existing writing modes and SEND action continue working as they do now. Add a separate **Write an arc** entry point in the book actions.
2. The user supplies a destination and any required events in a dedicated prompt field. This field does not replace or clear the existing segment draft.
3. Optional controls offer a maximum segment count and an approximate length preference. The AI chooses the actual count within the limit. Default maximum: eight segments for the first version.
4. **Write draft** starts planning and writing automatically. Show the proposed scene list, interpretations of ambiguous details, and progress as they become available. Reviewing the outline is optional, not a mandatory stop before prose generation.
5. The arc view shows complete prose, a compact outline, continuity warnings, and progress such as “Checking segment 3 of 8.” No approval is required between segments.
6. The user can pause, resume, discard, edit prose, or regenerate from a chosen segment. Existing draft prose is retained when later work fails.
7. When checks pass, **Add to book** appends the whole arc in one operation. The resulting segments support the ordinary editor, summarization, chapters, narration model labels, and audio behavior.

The arc view may temporarily disable conflicting controls while open, as existing candidate views do. Closing or pausing it restores ordinary writing. If the user then changes the book, the arc becomes stale; the system does not silently append a continuation based on an older story.

## How much autonomy?

| Approach | Benefit | Main limitation | Decision |
| --- | --- | --- | --- |
| One large prose response, split afterward | Few calls and little orchestration | Weak scene boundaries, output-limit risk, and difficult repairs; splitting does not ensure an earned progression | Useful baseline for quality comparison only |
| Plan once, generate sequentially | Simple controller; existing narrator remains the writer | Errors can accumulate without checking actual prose | Foundation of the proposal |
| Plan, sequential generation, bounded review | Catches drift while keeping behavior understandable | More calls and latency | Recommended first version |
| Open-ended tool-using author agent | Can revise its own strategy extensively | More moving parts, less predictable cost and stopping behavior | Defer until evaluation demonstrates a need |

This is agentic in the useful sense: the AI decides intermediate actions and checks outcomes. It does not require a general agent framework, tool marketplace, parallel writers, or an unbounded reflection loop.

## Coherence contract

Separate three kinds of information:

- **Required facts:** explicit user requirements and established book facts. For example: Robert leads the expedition, there are several ambushes, a month passes, and the arc ends with his approach to Glanton.
- **Interpretations:** choices needed to resolve ambiguity. For example: whether “five people” includes Robert. Show these choices; let the user change them without having to invent scenes.
- **Creative choices:** route, supporting characters, individual battles, dialogue, and the distribution of setbacks. The AI owns these unless the user constrains them.

The plan assigns each segment an opening situation, events, an ending situation, a time span, and facts that must remain true. Later goals are given to the writer as boundaries, not as events to include immediately. The reviewer checks causal links and repetition as well as numeric constraints.

After each segment, extract **observed** changes from the prose. Never advance the ledger solely because the outline said an event should happen. For example, a planned casualty is not a confirmed death if the prose only says the person vanished.

Use deterministic validation for schema shape, count arithmetic, allowed transitions, and budgets. Use AI review for what the prose establishes and whether a scene earns its ending. A model's count report is evidence to check, not proof that the prose has no contradictions. Surface uncertainty and pause on unresolved hard conflicts.

The final audit checks the assembled arc against the original request, including the last paragraph. “Approaching Glanton” must not drift into dialogue, combat, or the outcome of their confrontation.

## Bounded first release

Proposed defaults, to tune with real examples:

- Two to eight segments per run, chosen by the planner. If the request fits one segment, offer the existing workflow; if it needs more than the cap, propose a shorter arc or a later continuation.
- One planned direction per segment, sequential generation, and one review per segment, followed by one final audit.
- At most one automatic rewrite of a failing segment, and a shared run budget that can be exhausted earlier. No repeated polishing of stylistic preferences.
- No automatic full-arc rewrite after the final audit. Pause with a repair suggestion; regenerate a suffix only after the user requests it.
- Append at the current book end only. No insertion into earlier chapters, branching, automatic chapter wrapping, or automatic long-term-memory updates.
- A saved, resumable run driven by an open browser tab. Continuous writing after the tab closes is a later background-worker feature.

Length follows the existing narration configuration. The built-in creative modes request 500–700 words per segment; templates can differ. Segment count and word estimates are planning guidance, not output guarantees.

## Tradeoffs and decisions to revisit

The user's whole-draft review preference is settled. Other decisions below are proposed defaults, not additional approval requirements:

| Decision | Initial choice | Revisit when |
| --- | --- | --- |
| Review frequency | Every segment plus a final audit | Measurements show selective review preserves coherence at lower cost |
| Plan flexibility | Fixed segment sequence; local repairs | Fixed outlines repeatedly trap the writer in implausible transitions |
| Model selection | Current selected story model for all roles | Measured cost or quality justifies role-specific models |
| Runtime | One persisted step per request, browser drives next step | Users need writing to continue while away |
| Accepting partial work | Whole draft only | Users frequently want a coherent prefix; this needs explicit dependency checks |
| Draft editing | Allowed; invalidate checks and dependent suffix | Experience supports more precise dependency analysis |

The principal risk is plausible prose that violates a global requirement. Structured planning, observed-state review, exact endpoint checks, and human review reduce that risk; they do not guarantee literary quality or factual consistency.
