# Story Arcs: many segments from one prompt

Status: Phases 1–3 implemented (§9) · rev 3 · 2026-12-12

> **Phase 1 implementation notes** (where the code differs from or refines this design)
> - The planner schema omits `maxLength`, because strict structured-output modes reject some string-length keywords. Lengths are enforced by server validation.
> - `POST /arc/plan` calls the planner outside the guest-mutation transaction and persists inside it, because a planner call can outlast a MongoDB transaction.
> - Redraft is available until the first segment has prose. After that, Replan from here (Phase 2) is the tool. The plan editor and `PUT /arc/plan` lock beats that have prose, and those beats always form a prefix of the plan.
> - The beat route also takes `start`, `abort` and `keep` (clear a stale badge) actions, so a lost stream can be recovered on reload.
> - Chapter summary edits are locked while a draft exists, because they feed the narration context.
>
> **Phase 2–3 implementation notes**
> - Check results are stored per version (`ArcBeatVersion.check`: `verdict`, `issues`, `observedState`, `adjusted`), not as beat-level `observedState`/`checkIssues`. After an off_track retry both versions keep their own verdict, and the card shows the selected one's. Editing a version's prose clears its check. Wherever the code needs the ledger values a beat ended with (the strip, a replan's start, the checker's state before the next beat), it uses the checked values when present and the planned values otherwise.
> - The checker schema requires `remainingBeats` (an empty array unless the verdict is drift), as the planner schema requires `plannerNote`, because strict modes require every property. It omits `maxLength`, like the planner schema.
> - `POST /arc/checkpoint` checks only the selected version of a written beat whose earlier beats are all written, and returns `{ verdict, issues, observedState, adjusted, draft }`. Like the planner, the check runs outside the guest-mutation transaction and the write is revision-guarded. A draft that changed during the check returns 409, and the reserved trial unit stays spent.
> - Drift revises the plan only when every beat after the checked one is unwritten. If later beats are already written, for example after Try again on an earlier beat, the verdict is recorded and the plan is not changed (`adjusted: false`). A drifting final segment whose observed values miss the targets is downgraded to off_track with "The final segment does not reach the ledger targets.", and the checker prompt says the same. A revised beat that keeps its id keeps its earlier versions (left by Rewrite from here) up to the first inserted beat, so beats with prose still form a prefix.
> - Replan from here is `POST /arc/plan` with `{ draftId, revision, fromBeatId, note? }`, and every beat before `fromBeatId` must be written. The planner receives the written beats (title and end state), a `<start_state>` and only the unwritten rest of the plan as `<current_plan>`, and it returns only the new beats. The server keeps the written beats as stored and keeps the ledger ids and start values; labels and targets may change. It re-keys ids that collide with written beats and counts the written beats toward the cap of 12. The replanned beats start fresh, so their earlier prose is dropped. The plan editor then opens for review instead of writing straight away. Replanning from segment 1 replans everything, ledger included. The first pending segment offers Replan only once prose exists; before that, Redraft covers it.
> - The checks setting can also be changed in the plan editor (`PATCH /arc` `{ action: 'setChecks' }`), because the cost estimate first appears there. The composer defaults it to off for trial-funded actors and on otherwise.
> - Pause does not abort a check in flight; the draft pauses once the check returns. A failed check, including a 429, pauses the draft with the reason. Written cards that have no check show a Check button, which never retries automatically. With checks on, Try again also checks the new version and retries once if it is off track.
> - Enhance on a draft segment edits its selected version: later written segments are marked stale and its check is cleared. The enhancer's context is `buildBeatContextBook()` (the draft book before the beat, plus its direction) with the prose being edited appended.

Companion files:
- [prompts.md](prompts.md): draft planner and checker prompts, JSON schemas, validation rules
- [sketches/](sketches/): architecture and UI wireframes

> **Revisions**
> - **Rev 2.** The arc is now a **draft**: nothing reaches `book.storySegments` until the user accepts the arc, and after that the arc no longer exists. The user's prompt now decides the arc length; there is no Length field. The Supervised/Autopilot setting is gone, because a draft makes every step reversible.
> - **Rev 3.** The arc prompts stay app-owned, with no Settings field or template override (§6.4). Committed segments stay fully locked while a draft exists. The 12-segment cap is confirmed. All open questions are resolved (§11).

---

## 1. Summary

The user writes one high-level prompt, called an **arc**. The AI drafts a **plan**: an ordered list of segment directions (beats), plus a small **ledger** of facts the arc promises to change. The app then writes each beat through the narration step, **unchanged**, into a **draft** that sits apart from the book's segments. The user reviews, rewrites and edits the draft. When they **accept** it, the draft turns into ordinary user/AI segment pairs in one atomic write, and the arc ends.

Two ideas carry the design:

1. **The arc plays the author, not the narrator.** Today the user writes a direction (a `role: 'user'` segment) and the narrator turns it into prose (a `role: 'assistant'` segment). An arc writes those directions for the user. The narrator, its prompts and its modes don't change.
2. **The draft is a workspace; accepting it commits it.** Until the user accepts, the arc is like one large open candidate. Nothing in the book changes, and the whole draft can be discarded. After accepting, the book holds normal segment pairs and nothing records that an arc made them. Redo, Enhance, Summarize, Wrap chapter, memory, audio and Release work as they always have.

![Architecture](sketches/01-architecture.svg)

## 2. Goals and non-goals

**Goals**
- One prompt produces several coherent segments that reach the stated end point and stop there.
- The AI decides the segment count, the pacing and the invented events, guided by whatever the prompt says about length.
- The book is untouched until the user accepts the arc.
- No change to the current single-segment workflow.
- A draft survives a reload, works for guests and accounts, and respects trial limits and personal keys.

**Non-goals**
- A free-form, tool-calling agent (see §3).
- Changes to the narration prompts, the `StorySegment` schema or any existing route contract.
- Writing a whole arc in a single LLM call.
- Any trace of the arc in the book after it is accepted or discarded.

## 3. Options considered

| Option | How it works | Verdict |
|---|---|---|
| **A. One-shot** | One call writes all the prose for the arc. | ✗ `maxOutputTokens` is capped at 4,096 by `validateGenerationProfileConfig`, about 3k words. Nothing can be reviewed along the way, and the existing narrator is bypassed. |
| **B. Outline generator** | The AI writes N directions; the user sends them one by one. | ~ Simplest, but the user still clicks through N times and nothing feeds back on coherence. |
| **C. Plan → draft → accept** | A code-driven state machine calls the LLM at fixed steps. The output collects in a draft that is committed atomically. | ✓ **Recommended.** |
| **D. Agentic tool loop** | The LLM picks its own tools until it decides it is done. | ✗ For now. The call count is unpredictable against a 20-unit text trial (`TRIAL_LIMITS.text`), tool calling is uneven across Together and Refuseless models, and a run is hard to resume. C captures most of the value. |

## 4. How it works

### 4.1 Three roles

| Role | Runs | Mechanism | New? |
|---|---|---|---|
| **Planner** | Once per arc, and again on a redraft or replan | Structured JSON from a server route, using `chatObjectFull` | New |
| **Narrator** | Once per beat (and on each Try again) | `createNarrationRequest(template, draftBook, beat.direction, null, 'outline')` → `/api/ai` stream | **Unchanged** |
| **Checker** | Once per beat, optional (Phase 2) | Structured JSON from a server route | New |

`draftBook` is the real book plus the draft's earlier beats, appended in memory as user/assistant pairs (§6.3). That is how beat 4 "sees" beats 1–3 even though they aren't saved to the book yet. The narration code itself is untouched.

### 4.2 The plan

```ts
interface ArcPlan {
  title: string;            // "The hunt for Glanton"
  destination: string;      // what must be true when the arc ends
  stopAt: string;           // exact final moment; nothing after it is written
  ledger: ArcLedgerItem[];  // tracked facts with start → target
  beats: ArcBeat[];         // one per segment, in order
  plannerNote?: string;     // e.g. "You asked for 20 segments; arcs are capped at 12."
}
interface ArcLedgerItem { id: string; label: string; start: string; target: string }
```

The **ledger** holds the promises in the prompt that span several segments and are easy to lose: "20 men → 5", "day 1 → day 30", "Glanton: unseen → approached". Every beat records the ledger values it ends with. Code validates the ledger: every beat has a value for every item, and the final beat equals the targets. If a plan fails, the planner is retried once with the validation errors.

**Worked example.** Prompt: *"Robert gathers all of his 20 men and they embark into the desert to hunt down Glanton. His party fights off several ambushes along the way. The journey takes one month. Only 5 people remain when he comes face to face with Glanton. (End with Robert approaching Glanton.)"*

Ledger: `riders 20 → 5` · `day 1 → 30` · `glanton unseen → approached`

| # | Beat | Ends with | Purpose |
|---|---|---|---|
| 1 | **Muster.** Robert calls his twenty men together at the edge of town, names Glanton as the quarry, and they ride out at dusk. | riders 20 · day 1 | setup |
| 2 | **The dry well.** Day 5: raiders ambush them at a dry well. They drive the raiders off, but three men fall. | riders 17 · day 5 | first action |
| 3 | **Graves and a trail.** The burial. Dissent over turning back. A scout finds Glanton's tracks heading south. | riders 17 · day 6 | aftermath, motive |
| 4 | **Night raid.** Day 11: the horses are run off in the dark and four men die in the chase. | riders 13 · day 11 | escalation |
| 5 | **The long dry.** Days 12–20 in montage: thirst, one man deserts, two die of the heat. | riders 10 · day 20 | compress time |
| 6 | **The canyon.** Day 22: Glanton's own men spring the largest ambush, and four riders die. | riders 6 · day 22 | climax of the journey |
| 7 | **Last water.** Days 23–29: a wounded man dies. Robert hardens. Smoke rises on the horizon. | riders 5 · day 29 | lull before the end |
| 8 | **Glanton.** Day 30: the five find the camp. Robert dismounts and walks toward Glanton. **Stop.** | riders 5 · day 30 · approached | arrival |

The losses add up (3 + 4 + 3 + 4 + 1 = 15), so 5 riders remain. Nobody asked for 8 segments. The planner chose that number because the prompt holds about six scenes plus two stretches of compressed time.

### 4.3 Directions are self-contained outlines

Each `beat.direction` is written as a **Full outline** direction: 3–6 short beats in order, stating the time, the place, who is present and the current ledger values. This is deliberate:

- **Full outline is the highest-fidelity mode.** `narrationSystem` requires every beat in order and an ending right after the last one. The narrator cannot run ahead to Glanton in beat 4.
- **The direction becomes the committed user segment, word for word.** After the arc is accepted, Redo on the last segment reproduces it with no arc involved.
- **The narrator never sees the rest of the plan.** That prevents premature resolution. When foreshadowing is wanted, the planner writes it into the direction.
- **Writing-style rules still hold.** The production Writing Style forbids inventing *"named entities… outcomes that are not supplied in the context or outline"* (`_docs/PHASE_1_PROMPT_CONFIG.md`). Invention therefore moves to the planner, which names everything it invents. The narrator only renders.

### 4.4 Length comes from the prompt

There is no Length control. The planner reads length from the prompt itself ("a short arc", "in about five segments", "a long, slow journey") and otherwise reasons from the content:
- One segment holds one scene, or one compressed passage of time, sized for the narrator's existing 500–700-word output contract.
- Use as many segments as the events need. Compress repetitive stretches into a montage instead of padding.
- Vary the rhythm and give every beat a distinct opening.
- **System cap: 12 segments.** This keeps the plan JSON within the 4,096-token structured-output budget and keeps cost bounded. If the prompt asks for more, the planner plans 12 and says so in `plannerNote`. The user can start a second arc once this one is accepted.

The word count *within* a segment stays set by the narrator's output contract, because narration is unchanged. A prompt like "short punchy segments" can change how much happens in each segment, but not its word count.

### 4.5 Writing the draft

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant C as Client (useArcDraft)
  participant P as /arc/plan
  participant D as /arc (draft)
  participant AI as /api/ai (existing)
  participant K as /arc/checkpoint (Phase 2)
  participant B as /arc/commit

  U->>C: Arc prompt
  C->>P: POST prompt
  P-->>C: plan saved as book.arcDraft (status=planned)
  U->>C: edit plan / redraft → Start writing
  loop each pending beat
    C->>C: draftBook = book + accepted-so-far draft beats
    C->>AI: createNarrationRequest(template, draftBook, beat.direction) stream
    AI-->>C: prose chunks → draft segment card (live)
    C->>D: PATCH beat: add version {content, narrationModel}
    opt checks enabled
      C->>K: POST {beatId, version}
      K-->>C: verdict, observed ledger, revised remaining beats?
    end
  end
  U->>C: review draft · Try again · Edit · Rewrite from here
  U->>B: Accept arc (or Accept through beat k)
  B-->>C: segments appended to book, arcDraft removed
```

The draft writes continuously, beat after beat. The user watches it stream and can **Pause** at any moment. Because nothing is committed, there is no need to approve each segment along the way: every beat can still be retried, edited or rewritten until the user accepts.

### 4.6 Working on the draft

Each draft segment works like today's candidate card:
- **Versions**: Try again adds a version, and the selected version is the one that counts. Versions are capped at 5 per beat.
- **Edit** the prose of the selected version in place.
- **Edit direction**: change the beat's direction, then Try again.
- **Rewrite from here**: regenerate this beat and every beat after it, keeping their directions.
- **Replan from here** (with an optional note): the planner rewrites the directions from this beat on, starting from the ledger values that the beats before it observed. Then those beats are rewritten.

**Stale beats.** When beat *k*'s selected prose changes (Try again, a version switch or an edit) and later beats are already written, those later beats are marked **stale**: they were written against prose that no longer exists. The badge reads *"Written before beat 3 changed"*. The user can rewrite from the first stale beat or keep the beats as they are. Accepting with stale beats asks for confirmation once.

### 4.7 Check and adapt (Phase 2)

After each beat's prose arrives, the **checker** compares it with the beat's direction and the ledger. It returns a `verdict` (`on_track` | `drift` | `off_track`), `issues[]`, the `observedState`, and for `drift`, `remainingBeats`: the unwritten beats, minimally revised so they still land exactly on the targets.

| Verdict | Behaviour while writing |
|---|---|
| `on_track` | ✓ badge, continue |
| `drift` | Badge "plan adjusted"; the revised **unwritten** beats are applied immediately; continue |
| `off_track` | Try again once automatically. If it is still off track, keep both versions, pause, and show the issues on the card |

Applying drift fixes immediately is safe because only unwritten beats change, and nothing reaches the book until it is accepted.

### 4.8 Accepting and discarding

- **Accept arc** commits every beat's selected version. **Accept through beat k** commits beats 1–k and throws away the rest, for when the later beats went wrong and the user would rather continue by hand.
- The commit route builds the segment pairs on the server from the stored draft. Each beat becomes one `user` segment (`content: direction`, `narrationMode: 'outline'`) followed by one `assistant` segment (`content: selected version`, `narrationModel` kept). The route pushes them all and unsets `arcDraft` in **one atomic update**. After that, the arc is gone.
- **Discard** removes `arcDraft`. The book never changed.

The book receives exactly the pairs a user would have produced by sending eight Full outlines by hand.

## 5. UX

**Entry point.** A new **Write an arc** button sits beside **SEND**. The mode buttons, the direction editor, autocomplete and draft saving are untouched.

![Composer](sketches/02-composer.svg)

The composer is just the prompt, a hint about stating length and the end point, and a **Continuity checks** toggle (Phase 2).

![Plan review](sketches/03-plan-review.svg)

**Plan review** comes before any prose is written, and editing there is free:
- Edit beats, insert, delete or move them. The plan is re-validated locally, with no AI call.
- **Redraft with a note**, for example "fewer ambushes, more desertion" or "make it shorter".
- Ledger warnings block **Start writing**.
- The **cost estimate** is shown here, since the segment count is only known once the plan exists.

![Draft](sketches/04-draft.svg)

**The draft view.** Draft segments appear under the committed story with a dashed border and a DRAFT tag. A strip above the input panel shows progress and the arc controls: **Plan**, **Pause/Resume**, **Discard** and **Accept arc**.

**While a draft exists, the committed book is locked.** This is the same `disableStoryAction` rule that applies while a candidate is open. SEND, editing or deleting committed segments, Redo, Enhance, Summarize, Wrap chapter, chapter edits, Memory and Release are all disabled, and Chat stays available. The lock keeps every draft beat consistent with the committed prose it was written against, and protects the point where the draft will attach. The strip says why and offers Accept or Discard. The `aistory:before-signin` handoff blocks only while a beat is streaming. A paused or finished draft is already saved, so sign-in can go ahead.

## 6. Data, API, code

### 6.1 `Book.arcDraft`

```ts
type ArcDraftStatus = 'planned' | 'writing' | 'paused' | 'ready';
type ArcBeatStatus  = 'pending' | 'writing' | 'written' | 'stale';

interface ArcDraft {
  id: string;
  revision: number;                    // optimistic concurrency
  status: ArcDraftStatus;
  prompt: string;
  checks: boolean;
  anchorSegmentId: string | null;      // last book segment when the draft began
  plan: ArcPlan;
  pausedReason?: string | null;
  createdAt: string; updatedAt: string;
}
interface ArcBeat {
  id: string;
  title: string;
  purpose: string;
  direction: string;
  stateAfter: { ledgerId: string; value: string }[];
  status: ArcBeatStatus;
  versions: { content: string; narrationModel: LlmConfig | null }[];   // ≤ 5
  selectedVersion: number;
  observedState?: { ledgerId: string; value: string }[];
  checkIssues?: string[];
}
```

- `arcDraft: ArcDraft | null` is embedded in the book (Mongo `default: null`) and is **separate from `storySegments`**. It moves with the book through guest claims and cleanup, the existing `GET /api/books/[id]` returns it, and it survives reloads and device changes. Its size is bounded: 12 beats × 5 versions × about 5 KB is roughly 300 KB.
- **No change to `StorySegment`**, and nothing arc-related remains after commit or discard.
- Alternative considered: keeping the draft client-side in IndexedDB. It was rejected because it would be lost on device switch and guest sign-in claim, and because the checker and commit routes would then have to trust prose sent from the client.

### 6.2 Routes

All routes resolve the actor with `getActor()` and scope with `actor.filter`. Mutations use `guardGuestMutation`, `lib/apiError.ts` envelopes and validation before side effects. Every draft mutation filters on `'arcDraft.id'` and `'arcDraft.revision'` and increments the revision.

| Route | Purpose | Notes |
|---|---|---|
| `POST /api/books/[id]/arc/plan` | Create a draft from a prompt, redraft with a note, or replan from beat *k* | Reads the book, the template and any existing draft server-side. Persists `arcDraft`. Returns 409 if a beat is currently `writing`. Reserves 1 trial text unit. `maxDuration = 300`. |
| `PUT /api/books/[id]/arc/plan` | Save the user's plan edits | Only for unwritten beats. Validated with the same rules the planner output follows. |
| `PATCH /api/books/[id]/arc/beats/[beatId]` | Add a version, select one, edit its prose, edit the direction, set status | Selecting or editing a version marks later written beats `stale` on the server. |
| `PATCH /api/books/[id]/arc` | Draft status (pause, resume, ready) | |
| `POST /api/books/[id]/arc/checkpoint` | Phase 2: check `{ beatId, versionIndex }` | Reads the prose **from the stored draft**, not from the client. Applies drift fixes to unwritten beats. Reserves 1 trial unit. |
| `POST /api/books/[id]/arc/commit` | Accept, optionally `{ throughBeatId }` | Builds the segments server-side and validates each with `parseStorySegment`. One `updateOne`: the filter adds `arcDraft.id`, `arcDraft.revision` and an anchor check (`$expr`: the last `storySegments.id` equals `anchorSegmentId`); the update is `$push: { storySegments: { $each } }` and `$unset: { arcDraft: '' }`. Returns 409 on any mismatch. |
| `DELETE /api/books/[id]/arc` | Discard | |

Segment IDs follow the existing timestamp-string convention. The server issues increasing IDs starting at `max(Date.now(), lastId + 1)`, the same guard `useStarterNarration` uses.

### 6.3 Shared helpers (`lib/storyArc.ts`)

These are pure functions used on both client and server:
- `validateArcPlan(plan, { fromBeatIndex? })`: the ledger and beat rules in prompts.md §1.4.
- `buildDraftBook(book, draft, beforeBeatIndex)`: returns `{ ...book, storySegments: [...book.storySegments, ...pairs] }`, made from the selected versions of earlier written beats. The narrator (client), checker and planner (server) all build context this way, so all three see the same story.
- `markStaleAfter(draft, beatIndex)`, `nextPendingBeat(draft)`, `estimateArcCalls(draft)`.
- `buildCommitSegments(draft, throughBeatId, lastSegmentId)`.

`lib/storyArcGeneration.ts` (server) holds the app-owned prompts, the output schemas, `planArc()` and `checkArcBeat()`.

### 6.4 Generation settings and prompts

- Add the `AiGenerationFeature` `'storyArc'` for both the planner and the checker. Default profile: temperature `null`, maxOutputTokens 4,096, timeout 120,000 ms, retries 1. As AGENTS.md requires, keep it in sync across `types`, `aiGenerationFeatures`, `_constant.defaultGenerationProfiles`, the validators and the `GenerationProfilesSection` labels.
- `chatObjectFull` hardcodes `name: 'long_term_memory_patch'`. Add optional `{ name, description }` parameters that default to the current values.
- **The prompts are app-owned**, like the long-term-memory updater's. They are not Prompt Builder fields: they don't appear in Settings and can't be overridden on a template. Planning is hard to get right, and the prompts are tightly coupled to the plan schema, the ledger validation and the narrator's Full outline contract, so they are tuned and versioned with the code. Drafts are in [prompts.md](prompts.md).
- **Context still follows the narration pattern.** The planner and checker receive the template's own `narration1` context (rendered with `craftBookPrompt` on `buildDraftBook(...)`, plus long-term memory) and its `{writingStyle}`. Template authors therefore still shape what the planner knows about the story and what the narrator may invent; they just can't change the planning instructions. Because `narration1` may fall back to the global setting, the plan and checkpoint routes need the **merged** template. Extract the merge in `app/api/templates/[id]/merged/route.ts` (template plus the `keyvalues.defaultValue` prompt builder through `mergePromptBuilderWithDefaults`) into a `getMergedTemplate(templateId, actor)` helper and use it in both places.
- Credentials resolve through `getDynamicAiEndpoint()` → `getActorGenerationSettings()`. A personal key bypasses the trial for its own provider, as today.

### 6.5 Client structure

Draft mode keeps the arc out of the existing candidate flow, so **`page.tsx`'s candidate code needs no refactor**:
- `app/book/_components/arc/useArcDraft.ts` is the runner. It calls `streamAiRequest(createNarrationRequest(template, buildDraftBook(...), ...))` directly, as `useStarterNarration` does, and persists each version through the beat route.
- `ArcComposerModal.tsx`, `ArcPlanEditor.tsx`, `ArcDraftSegment.tsx` and `ArcDraftStrip.tsx` are the UI pieces. `ArcDraftSegment` reuses `NarrationModelLabel` and the version-selector pattern from `SegmentCandidateDisplay`.
- `page.tsx` mounts the hook, renders the draft segments after the committed ones, adds the button and the strip, and adds `arcDraft !== null` to `disableStoryAction`, the sign-in guard and the Release guard. After a commit, it appends the returned segments to `bookUiModel` and clears the draft.

```mermaid
stateDiagram-v2
  [*] --> Composing
  Composing --> Planning: Draft plan
  Planning --> PlanReview: plan saved
  Planning --> Composing: error
  PlanReview --> Planning: Redraft with note
  PlanReview --> Writing: Start writing

  state Writing {
    [*] --> Narrating
    Narrating --> Saving: stream done
    Saving --> Checking: checks on
    Saving --> Next: checks off
    Checking --> Narrating: off_track, first time
    Checking --> Next: on_track / drift
    Next --> Narrating: pending beats remain
  }

  Writing --> Paused: Pause · error · 429 · off_track twice · reload
  Paused --> Writing: Resume / Rewrite from here
  Paused --> Planning: Replan from here
  Writing --> Ready: all beats written
  Ready --> Writing: Rewrite from here
  Ready --> Planning: Replan from here
  Ready --> [*]: Accept arc → segments committed, draft gone
  Paused --> [*]: Accept through beat k
  Ready --> [*]: Discard
  Paused --> [*]: Discard
```

**Resuming after a reload.** A beat found as `writing` on load lost its stream, so it goes back to `pending` (keeping any earlier versions), and the draft opens `paused`. No reconciling with book segments is needed: the book can't have changed, because the draft locks it, and the anchor check at commit catches the rare second-tab case.

## 7. Cost and trial

| Arc of N beats | LLM calls | N = 8 |
|---|---|---|
| Plan + narrate (Phase 1) | 1 + N | 9 |
| With checks (Phase 2) | 1 + 2N (+ automatic retries) | 17+ |
| Each Try again, Rewrite, Redraft or Replan | +1 per call | |

A guest trial is 20 text units (`TRIAL_LIMITS.text`).
- The plan call happens before the count is known. After it, plan review shows the estimate next to the remaining trial.
- Trial-funded actors default to checks off.
- A 429 mid-run pauses the draft. All written beats are kept, and the user can accept the beats so far or resume with a personal key.

## 8. Risks

| Risk | Mitigation |
|---|---|
| Structured output is unreliable on some Together or Refuseless models | Same exposure as long-term memory today. Keep the schema small, retry once when validation fails, and show a clear error with Redraft available. |
| The book is locked while a draft exists | This is deliberate (decision 2): it is the same rule as an open candidate, and the strip always offers Accept or Discard. A forgotten draft is visible every time the book opens. |
| The context grows (8 × ~650 words ≈ 7k tokens on top of the book) | Acceptable for current models. After accepting, the existing Summarize and Wrap chapter tools apply as usual. |
| Segments repeat each other | The planner gives every beat a distinct opening, and the checker flags repetition. |
| The narrator ignores ledger numbers | The checker's observed state catches it, and drift is absorbed by revising the unwritten beats. |
| Stale beats are accepted unnoticed | A stale badge on each card, plus a one-time confirmation on Accept. |
| Two tabs edit the same draft | Revision checks return 409, the anchor check guards commit, and the losing tab reloads the draft. |
| The provider refuses violent arcs | Provider behavior, the same as single segments today. The draft pauses on the error. |

## 9. Phasing

1. **Phase 1: Plan, draft, accept.** `Book.arcDraft`, the plan, beat, commit and discard routes, the `storyArc` profile, the composer, plan review (edit and redraft), continuous writing with pause and resume, versions, Try again, Edit, Rewrite from here, stale marking, Accept arc and Accept through beat k. This alone solves the stated problem: one prompt, then one acceptance.
2. **Phase 2: Checks.** The checkpoint route, verdict badges, drift fixes to unwritten beats, the automatic retry on off_track, and Replan from here.
3. **Phase 3: Polish.** Enhance on draft segments (`SegmentEnhancerModal` with `buildDraftBook` context).

## 10. Testing

Following the value threshold in AGENTS.md:
- **`validateArcPlan`**: missing ledger values, a final beat that misses the targets, the 12-beat cap, replanning from beat *k* starting at the observed values.
- **`buildDraftBook`**: uses the selected versions only, stops at the right beat, and produces the same narration context as committed segments would (compare against `buildBookStoryContext`).
- **`markStaleAfter` and `buildCommitSegments`**: stale propagation on a version switch or edit; commit-through-*k* ordering, ID monotonicity and user/assistant pairing.
- **Commit route**: the ownership filter, revision and anchor 409s, atomicity (the draft is either fully committed or untouched), and per-segment validation.
- **Plan and checkpoint routes**: a trial reservation per call, and 409 while a beat is writing.
- Skip rendering-only UI tests.

Run `npm test`, `npm run lint`, and `npm run build` (the change adds routes and a shared contract).

## 11. Decisions

| # | Question | Decision |
|---|---|---|
| 1 | Can the planner prompts be edited? | No. The planner and checker prompts are app-owned, like the memory updater's, because planning is hard to get right and is coupled to the schema and validation. Templates still shape the planner's input through `narration1` and Writing Style (§6.4). |
| 2 | Can committed segments be edited while a draft exists? | No. The committed book is fully locked until the draft is accepted or discarded (§5). |
| 3 | What is the segment cap? | 12 segments per arc (§4.4). |
| 4 | Is there an arc history? | No. An arc exists only as a draft and leaves no trace once accepted or discarded (rev 2). |
| 5 | Is there a Length setting? | No. Length is stated in the prompt or decided by the planner (rev 2). |
