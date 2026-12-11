# Implementation plan

Status: proposed future work only. See the [product proposal](README.md), [example](worked-example.md), and [visual walkthrough](visual-guide.html).

## Architecture and scope

Build a persisted writing-run controller with explicit operations: plan, write, review, repair, final audit, accept. The browser requests one bounded operation at a time; the server owns the plan, state transitions, budgets, and book mutations. Use the current provider layer and narration request builder. Do not automate the current SEND and Accept buttons.

V1 can return each completed segment as JSON and show progress between operations. Token-level streaming in the arc view is optional follow-up work, not necessary to reuse the narrator. This keeps the first implementation's persisted completion boundary clear. Existing manual narration continues to stream through `streamAiRequest()` and `/api/ai` with their current contracts.

No queue or background service is needed for this runtime. A tab closing or a request failing leaves the last completed operation saved. An already-started operation may finish, but nothing schedules further steps without an active client. Do not advertise uninterrupted background writing.

## Proposed records

Use a separate owner-scoped `WritingRun` collection. Keep run history and rejected drafts out of the embedded book arrays. Apply explicit maximum sizes to every field, prose segment, roster, and run; a separate collection still has MongoDB document limits.

| Record area | Proposed contents |
| --- | --- |
| Identity and ownership | Run ID, book ID, exactly one of `ownerEmail` or `guestId`, guest expiry, schema version, timestamps |
| Source | Fingerprint and bounded snapshot of generation-relevant book fields, source tail segment ID, immutable template/prompt/style snapshot, selected provider/model identity; no credentials |
| Request | Original prompt, explicit requirements, displayed interpretations, segment cap, run-call budget |
| Plan | Ordered segment IDs, intent, local direction, planned opening/ending, time span, required events, expected state transitions, future-event boundaries |
| Draft output | Direction and prose per segment, selected version, narration mode/model, completion state, review findings, observed changes, evidence references |
| Working continuity | Stable entity IDs, living/dead/missing status, elapsed time, location, injuries, resources, open threads, compact summaries of completed draft prose |
| Execution | Run revision, next operation, operation ID, lease token/deadline, attempt ledger, pause/error reason, invalidated suffix |
| Acceptance | Accepted run revision, commit ID, generated book segment IDs, accepted timestamp |

Keep **planned state** and **observed state** separate. A review response proposes observations with supporting passages or segment references. Validate them and reconcile them with the previous ledger before they become the next segment's working state. Unsupported or ambiguous observations remain warnings or blockers, rather than facts.

Do not repurpose `Book.draftOutline`, `StorySegment.day`, or long-term character-profile memory as arc state. The example's thirty-day clock is explicit run data; normal segment fields retain their current meaning.

## Lifecycle and execution contract

Run statuses: `created`, `running`, `paused`, `needsInput`, `readyForReview`, `stale`, `accepted`, `discarded`. Keep the current operation separate from status, such as `write` at segment 3 or `audit`. Completed output has per-segment review state; streamed or truncated text never counts as completed prose.

The following routes are illustrative new subresources; they do not exist today.

| Route | Purpose |
| --- | --- |
| `POST /api/books/:id/writing-runs` | Validate prompt and limits, capture authorized source context, create run; support a creation idempotency key |
| `GET /api/books/:id/writing-runs` | Discover resumable runs for this owned book |
| `GET /api/books/:id/writing-runs/:runId` | Retrieve owned draft, progress, findings, and current revision |
| `POST .../:runId/advance` | Execute exactly the next allowed operation, using expected revision and operation ID |
| `PATCH .../:runId` | Narrow validated actions: pause, resume, edit draft, amend interpretation, discard; reject arbitrary field replacement |
| `POST .../:runId/regenerate` | Invalidate a selected segment and its suffix, retain old versions, restart from the last valid checkpoint |
| `POST .../:runId/accept` | Append a fully checked draft to its unchanged source book, once |

For each advance:

1. Resolve the actor and load the book and run through ownership filters. Validate expected revision, allowed operation, source currency, and remaining budget.
2. Acquire a short lease atomically for that operation and reserve its permitted usage before making a provider call. Store an attempt ID and debit status. Guest workspace guards apply to these short database mutations.
3. Release database transactions before the provider call. Never hold a MongoDB transaction across model generation or call a provider from a transaction callback that MongoDB may retry.
4. Run a single bounded provider attempt. On completion, validate output shape, emptiness, truncation, and operation-specific constraints.
5. In a short transaction, re-resolve current ownership/workspace validity and conditionally checkpoint using the operation ID, lease token, and run revision. Late results from obsolete attempts cannot overwrite newer work.
6. Return the persisted result; the client requests the next operation only while the run remains active.

Duplicate advance requests return the completed result or current in-flight status, rather than start another call. A second tab cannot hold the same operation lease. On an expired lease with uncertain provider completion, mark the attempt interrupted; require an explicit retry and charge it as a new attempt. Network/provider execution cannot be guaranteed exactly once. Database completion and book acceptance must be idempotent.

Pause prevents the next operation from starting. An in-flight call may still finish and incur usage; checkpoint it if still valid, then remain paused. Immediate provider cancellation is best effort and not a promised refund. Discard prevents late output from reviving the run.

## Planning and writing

The planner returns validated structured data, not free-form Markdown to parse heuristically. Require a bounded segment array, a requirement-to-segment map, displayed interpretations, expected state transitions, and an explicit stopping rule. Validate the final state and time/count arithmetic before writing. If the constraints are mutually impossible, return a short clarification request.

For each segment:

- Construct a synthetic book view from the captured book plus **completed, checked draft prose**. Nothing is appended to the real book yet.
- Call `createNarrationRequest()` for the local direction. Prefer the template's existing Full outline mode for a complete generated beat list. Preserve the stored `narration2` behavior and current placeholder semantics.
- Add an arc-only context supplement containing original requirements, the validated observed ledger, local opening/ending, recent consequences, and explicit future-event boundaries. This supplement must reach the model even if a custom template omits a context placeholder. It is not a global change to the template or manual narration request.
- Preflight template compatibility. If its custom instructions conflict with required scene boundaries or cannot consume the generated direction, show the problem and offer the existing Start → End mode for this run. Record the user's choice rather than silently replacing custom prompts.
- Store the actual direction, selected mode, model identity, and completed prose for acceptance and ordinary last-segment regeneration later.

Use the established background, writing style, chapter summaries, exclusion flags, segment summaries, and character memory. Protect the context budget explicitly: keep the current direction, hard requirements, ledger, and recent prose; compact earlier draft segments into summaries within the existing review response. Never silently truncate requirements or assume the existing formatter implements a token budget. Pause if essential source context will not fit; do not introduce a general book-summary overhaul in this feature.

V1 uses one selected model for the run. Re-resolve the actor's authorized credentials on each call; store only provider/model identity in the run. A changed model or funding configuration pauses for a visible decision before further generation. Template/style settings are pinned to the run snapshot; later template edits do not silently change its voice. On resume, show that a newer template exists and offer restart or continuation with the captured version.

## Review and correction policy

The reviewer receives previous observed state, requirements, the current plan item, and generated prose. Return a bounded structured result: pass/block, specific violations, evidence, observed state delta, and a short continuity summary. Verify event coverage, identities, causality, repetition, time passage, premature future events, and local stopping boundary.

Code validates structure, monotonic elapsed time, roster transitions, casualty arithmetic, requirement coverage bookkeeping, and run limits. It cannot independently determine every semantic fact from prose. An ungrounded model report must not override contradictory text or become a blanket “consistent” score.

Allow one automatic rewrite of a failing segment and then review it again. The rewrite uses the same narrator with concrete corrections; it does not silently rewrite earlier checked segments or change the user's destination. Limit automatic repairs across the whole run as well as per segment. If the correction needs a different earlier scene, pause and propose regeneration from that point.

After all segments pass, audit the whole bounded draft against the source and original prompt. Give the auditor prose, not just summaries; reserve context for this when choosing the run cap. If it does not fit, pause rather than claim a complete audit. Check the actual ending paragraph. An audit failure pauses with a suggested repair range; no automatic whole-draft rewrite.

User edits invalidate review of the changed segment and all dependent state and prose after it. Keep old versions for comparison, but do not treat the old suffix as current. For v1, regeneration or rechecking proceeds sequentially from the changed segment; Add to book stays disabled until a new final audit passes. Editing only the last segment still requires re-review and final audit.

## Cost, funding, and stopping limits

For N segments, the baseline is **1 planning call + N writing calls + N review calls + 1 audit = 2N + 2 calls**. Eight segments take eighteen calls before repairs. A rewrite followed by another review adds two calls. This is an estimate of model work, not a price quote or an execution-time guarantee.

The current text trial limit is twenty, defined in `lib/guestLimits.ts`. An eight-segment run can nearly consume a fresh trial; prior use and IP limits may leave less. Show this implication before starting. After planning, show the actual baseline estimate. Do not automatically spend the remaining trial on endless repair attempts.

Proposed default run ceiling: twenty provider attempts, independent of personal-key funding. Reduce the chosen segment count to fit the available attempt budget without compressing away required events. If that is infeasible, ask the user to shorten the request, reduce its scope, or use an authorized key. Reserve funding before each call using existing provider-specific rules. Concurrent trial usage can still force a pause; a forecast is not a reservation of the entire run.

Count schema repairs, transport retries, rewrites, re-reviews, and audits against the attempt ceiling. Existing `chatObjectFull()` can perform an output-budget fallback, and existing profiles can enable provider retries. A naive wrapper would undercount calls. Add an explicit single-attempt policy for the new orchestrator, including structured output, or instrument every internal attempt and debit it. Preserve the existing callers' behavior. Prefer the single-attempt policy for v1.

Set per-operation output/time limits, maximum accumulated run prose size, and an active-run limit per book/actor. Enforce limits on the server. Derive the run wall-time budget from the bounded number of per-call timeouts; do not put the entire arc in one long HTTP request. Reserve space for the final audit when deciding whether an automatic repair can start. Exhausted usage, malformed output, truncation, provider refusal/error, or repeated continuity failure pauses with saved work and a concrete explanation.

## Whole-draft acceptance

Acceptance is a new narrow operation; repeated calls to the existing one-segment append route would expose a partial arc and make recovery ambiguous.

1. Require the expected run revision, current final-audit pass, and no incomplete or invalidated segments. Resolve the book and run using the actor's ownership filter.
2. Validate the source fingerprint against all generation-relevant book state: ordered segment contents and context flags, summaries, chapters, character memory, and template association. A tail ID alone misses edits to earlier prose. Existing Book has no general revision counter, so do not assume one exists.
3. Build ordinary user/assistant pairs for each generated direction and prose segment, validated with `parseStorySegment()` from `lib/bookMutationValidation.ts`. Set narration mode on the direction and actual model metadata on prose. Allocate stable unique IDs once; retain them across retries. Do not append the global arc prompt as a separate narration-triggering direction. The source run retains it as provenance.
4. In a short transaction, conditionally append all pairs with one `$push/$each`, and mark the run accepted with its segment IDs and commit ID. The book mutation must compare the same generation-relevant source fields atomically, not just recheck a fingerprint before an unguarded write. Exact field equality is a v1 option for bounded snapshots; a dedicated story revision is an alternative only if every relevant mutation increments it.
5. Check resulting book size before commit. Preserve unrelated book fields, chapter membership, summaries, draft input, and long-term memory. A duplicate accept returns the existing commit result; a concurrent story edit returns a stale-source conflict with no partial append.

Template settings intentionally use the captured snapshot. Book changes invalidate acceptance; provider-key changes never alter already-generated text. A renamed book or an independently edited manual direction draft need not invalidate story context. Define the fingerprint's canonical serialization and fields explicitly during implementation.

After acceptance, the normal editor sees ordinary segment pairs. Existing redo remains available for the last assistant segment because its preceding direction and mode are present. Whole-run regeneration is no longer an action on accepted book prose. Normal audio generation runs when requested; no speculative audio or character-memory update is created for a draft.

## Ownership and guest lifecycle

Every new handler resolves its own actor; middleware alone is insufficient. Derive `ownerEmail` or `guestId` server-side. Use 401 for no actor and ownership-safe not-found responses for inaccessible records. Do not accept client-supplied ownership, credentials, arbitrary book patches, or arbitrary state transitions. Use `lib/apiError.ts` envelopes and validated payloads.

Add run records to guest sign-in claims and cleanup in the same workspace coordination scheme as books/templates. On sign-in, pause new advances, flush pending run edits and existing manual drafts through `aistory:before-signin`, then transfer ownership transactionally. A late guest attempt cannot checkpoint with obsolete ownership; an interrupted operation may need explicit retry after the account reloads the transferred run. Cleanup must make late guest output ineligible for saving.

Use transaction-capable MongoDB for whole-run acceptance and workspace coordination. Do not treat TTL deletion alone as sufficient cleanup or guest lifecycle synchronization. Account drafts are retained until discarded in v1; guest drafts follow workspace expiry. Book deletion must clean up its runs. Retain bounded operational diagnostics and usage counts; never put keys in run documents, public responses, or logs. Drafts remain private and are excluded from releases and public template data.

## Suggested code boundaries

These are prospective modules, not files created in this planning session.

| Area | Proposed responsibility |
| --- | --- |
| `lib/writingRunValidation.ts` | Payload and model-output schemas, limits, state transition validation |
| `lib/writingRunContext.ts` | Source snapshot/fingerprint, synthetic book construction, token-budgeted arc supplement |
| `lib/writingRunController.ts` | Lease, checkpoint, next operation, funding, repair policy |
| `lib/writingRunPrompts.ts` | Planner/reviewer/auditor prompts, separate from existing template prompts |
| `lib/writingRunAcceptance.ts` | Ordinary pair materialization, source comparison, atomic idempotent commit |
| New writing-run model and routes | Private persistence and narrow owned subresources |
| `app/book/_components/StoryArcPanel.tsx` and hook | Prompt, progress, review, edits, resume, accept |
| Existing page | Small entry-point and result-refresh integration only |

Use `FetcherProvider` for the new JSON routes. If token streaming is added later, keep raw stream handling local and sentinel-safe; do not change `/api/ai`'s text-stream or JSON contracts. Add explicit `arcPlanner`, `arcReviewer`, and `arcAudit` generation profiles; keep prose on `narration`. Synchronize new feature IDs across types, defaults, normalization, validators, schemas where persisted, settings routes/UI, and endpoint selection. Legacy settings must normalize to valid defaults.

## Delivery sequence and validation

1. **Evaluate the design with representative prompts.** Compare a single large response, plan/write without review, and the proposed reviewed loop. Use the desert example plus dialogue, mystery, and quiet relationship arcs. Record requirement failures, premature endings, repetition, corrections, call count, and author preference. This can change review frequency before building a general agent system.
2. **Implement the bounded draft engine.** Add validated records, source snapshots, operation leases, provider-attempt accounting, planner, sequential narrator, observed-state review, and audit. Persist drafts without changing books. Test meaningful failures: ambiguous casualties, missing events, invalid JSON, truncation, impossible requirements, and insufficient repair/audit budget.
3. **Implement review and atomic acceptance.** Add the separate arc panel, whole-draft review, edit invalidation, and acceptance transaction. Verify output is ordinary segment pairs and existing manual SEND/retry/accept/reject still work. Test duplicate accept, concurrent story edits, book-size rejection, and failure midway through a transaction.
4. **Complete resume and workspace behavior.** Test duplicate advances, lease expiry and late results, closing/reopening a tab, cross-tab contention, pause/discard during a call, model changes, guest expiry, and claim/cleanup races. Include private-record access checks for both account and guest actors.
5. **Release as an optional feature.** Review real coherence and cost results before adding background jobs, selective review, role-specific models, or adaptive replanning.

For implementation, run the narrow relevant utility/endpoint/client tests first, then `npm test`, `npm run lint`, and `npm run build` because routes and shared contracts will change. Add tests for the interactions and failure modes above, not trivial record getters or constant values.

Browser verification must use background CDP, the installed browser extension, or another method that preserves the desktop. Ask before any test method that takes foreground focus or controls the user's mouse/keyboard, per this workspace's instructions.

Release acceptance requires that one high-level prompt can produce multiple sequential segments without intermediate user directions; draft generation leaves the book unchanged; a reviewed run appends exactly once as ordinary segment pairs; stale or incomplete runs cannot append; interrupted work can resume from its last valid checkpoint; and the existing manual writing flow still works. For the desert example, author review must confirm an earned thirty-day progression, distinct ambushes, consistent losses, five survivors under the displayed interpretation, and an ending during Robert's approach. Automated count checks supplement that reading.

This documentation-only work requires no application test, build, or provider call. Validate artifact links, example arithmetic, consistency between documents, and changes restricted to `_docs/`. Check the visual guide in a headless browser, including its interactions and narrow layout, without taking desktop focus.
