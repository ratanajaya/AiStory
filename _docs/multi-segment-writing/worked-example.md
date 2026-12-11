# Worked example

Companion to the [proposal](README.md). All scenes and supporting details below are illustrative AI planning choices, not requirements to encode into the product.

## One prompt, one complete draft

> Robert gather all of his 20 men and they embark into the desert to hunt down Glanton. His party fight of several ambushes along the way. The journey take one month. Only 5 people remains when he come face to face with Glanton. (End with Robert approaching Glanton).

Interpret the explicit final instruction as the stopping point: Glanton is within reach and Robert approaches him; their interaction has not begun.

Two interpretations should be visible in the arc view:

- “His 20 men” means twenty followers plus Robert: twenty-one people at departure.
- “Only 5 people” means five survivors including Robert. “One month” is represented as thirty elapsed days in this example.

These are editable assumptions. If the book has a different calendar or the user means five followers plus Robert, adjust the plan rather than silently carrying forward a different count. Invention can proceed under displayed, noncritical assumptions. Contradictions with established canon or mutually incompatible user requirements need clarification before writing.

## An illustrative eight-segment plan

The planner should justify scene boundaries with changes in the story. It need not use eight segments for every journey, and every segment need not contain a battle.

| Segment | Elapsed days | People, start → end | Events and purpose | Boundary |
| --- | --- | --- | --- | --- |
| 1. The gathering | 0 | 21 → 21 | Robert assembles his twenty men. Establish why they follow him and the cost of turning back. They leave for the desert. | The expedition commits to the crossing. |
| 2. The ravine | 1–5 | 21 → 18 | A first ambush punishes their haste. Three men die. The attackers' route supplies a clue to Glanton's movements. | Robert chooses a slower route using what they learned. |
| 3. Water that is not there | 6–10 | 18 → 16 | Two men die from the crossing's conditions and earlier injuries. A dispute over water exposes the strain on Robert's command. | The survivors accept a dangerous detour toward a real well. |
| 4. The well | 11–15 | 16 → 12 | A second ambush exploits their need for water. Four die before the party secures the well. A previous tactical lesson helps them escape a worse loss. | They gain water and clearer information about their quarry. |
| 5. The false trail | 16–21 | 12 → 9 | A third ambush costs three lives. Robert sacrifices supplies to break contact, making the remaining march harder. | Their pursuers are shaken off, but retreat is no longer practical. |
| 6. The long march | 22–26 | 9 → 7 | Two die as deprivation and wounds catch up with the party. Quiet scenes show grief, doubt, and a changing relationship to Robert. | The remaining seven locate a credible final trail. |
| 7. The outer watch | 27–29 | 7 → 5 | A fourth ambush kills two. Earlier route knowledge lets the survivors outmaneuver the attackers rather than repeating the same escape. | Five remain, with Glanton's position confirmed. |
| 8. The approach | 30 | 5 → 5 | The cost of the month is present in the five survivors. Glanton is visible. Robert leaves his companions a few paces behind and advances toward him. | End during Robert's approach, before conversation or confrontation. |

The arithmetic is 21 − 3 − 2 − 4 − 3 − 2 − 2 = 5. The final five include Robert. Elapsed time reaches thirty days. The plan contains four distinct ambushes and space for consequences between them.

Counts alone do not make this coherent. The ravine changes the route; thirst creates the vulnerability at the well; lost supplies make the later march deadly; acquired knowledge shapes the final escape. The losses must alter the survivors' behavior, not just shrink a number in a table.

Use stable internal person IDs for the twenty followers. The prose can name only those who matter dramatically, but casualties must resolve to roster entries or unambiguously identified background members. Survivors cannot die twice, reappear later, or become unnamed replacements. Do not require the user to supply this roster.

## What one writing step receives

For segment 4, the writer's context would contain:

```text
CANON: The book's existing background, style, previous chapters,
accepted story, and character-profile memory.

ARC REQUIREMENTS: A thirty-day pursuit, several ambushes,
five final survivors including Robert, stop during his approach.

OBSERVED THROUGH SEGMENT 3:
Day 10. Sixteen living members including Robert.
Specific casualty IDs and supporting prose references.
Water low. Robert's judgment is openly questioned.
The chosen detour leads toward a well.

WRITE NOW:
Start with the detour nearing its destination.
Write the well ambush, including four distinct established losses.
Use the lesson from the ravine in the escape.
End after securing water and finding the next lead.

DO NOT ADVANCE YET:
The later march, final reduction to five, or Robert's approach.

REFERENCE PROSE:
Recent completed draft segments, with earlier draft summaries
and a compact state ledger where the context budget requires it.
```

This becomes a segment direction and supplementary arc context for the existing narration request builder. It does not become an extra story scene or a replacement template.

## A failure and its repair

Suppose the well segment says three people die and a fourth is badly wounded. A reviewer that simply copies “four deaths” from the plan would corrupt every later count.

The reviewer instead reports three confirmed deaths, one living wounded member, and an observed end count of thirteen. The deterministic check finds that the intended transition to twelve is unsupported. It requests one focused rewrite of this segment, preserving the successful portions and making the intended fourth death explicit and causally plausible. It then reviews the rewrite.

If the prose remains ambiguous or the correction budget is exhausted, pause. Keep the draft and show the specific conflict. Do not continue writing against an invented count, silently relax the user's final requirement, or repeatedly rewrite until a model gives a passing grade.

## Visual walkthrough

The diagrams and interface illustrations are now in formats designed for viewing:

- [Interactive visual guide](visual-guide.html): three views covering the writing loop, an explorable eight-scene journey, and continuity checks followed by whole-draft review.
- [Standalone workflow diagram](workflow-overview.svg): a scalable overview you can open directly, zoom, print, or embed in another document.

The guide is a local design illustration. It makes no AI calls or book changes. Open `visual-guide.html` in a browser; it needs no server or installation.

Only the user makes the completed draft part of the book. Editing an earlier segment invalidates dependent checks and later scenes; all current checks must pass before adding the arc.
