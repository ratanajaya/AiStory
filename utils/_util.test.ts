import type { SegmentSummary, StorySegment } from "@/types";
import { describe, expect, it } from "vitest";
import _constant from "./_constant";
import _util from "./_util";

const makeSegment = (overrides: Partial<StorySegment> = {}): StorySegment => ({
  id: "segment-1",
  day: 1,
  role: "assistant",
  content: "Segment content",
  ...overrides,
});

describe("_util", () => {
  describe("getStorySegmentAsString", () => {
    it("joins assistant content before the exclusive limit using summaries once", () => {
      const storySegments: StorySegment[] = [
        makeSegment({ id: "seg-1", content: "Opening" }),
        makeSegment({ id: "seg-2", role: "user", content: "Ignored user input" }),
        makeSegment({ id: "seg-3", content: "Raw content replaced by summary", segmentSummaryId: "sum-1" }),
        makeSegment({ id: "seg-4", content: "Second segment with same summary", segmentSummaryId: "sum-1" }),
        makeSegment({ id: "seg-5", content: "Excluded segment", excludeFromPrevStory: true }),
        makeSegment({ id: "seg-6", content: "Not included because of limit" }),
      ];
      const segmentSummaries: SegmentSummary[] = [
        { id: "sum-1", content: "Summary content" },
      ];

      const result = _util.getStorySegmentAsString(storySegments, segmentSummaries, "seg-6");

      expect(result).toBe(["Opening", "Summary content"].join(_constant.newLine2));
    });

    it("falls back to raw content when no summaries are provided", () => {
      const storySegments: StorySegment[] = [
        makeSegment({ id: "seg-1", content: "Segment one", segmentSummaryId: "sum-1" }),
      ];

      const result = _util.getStorySegmentAsString(storySegments, null, null);

      expect(result).toBe("Segment one");
    });

    it("includes excluded assistant segments when forceAllSegment is true", () => {
      const storySegments: StorySegment[] = [
        makeSegment({ id: "seg-1", content: "Included" }),
        makeSegment({ id: "seg-2", content: "Forced back in", excludeFromPrevStory: true }),
      ];

      const result = _util.getStorySegmentAsString(storySegments, null, null, " | ", true);

      expect(result).toBe("Included | Forced back in");
    });

    it("reports missing summaries explicitly", () => {
      const storySegments: StorySegment[] = [
        makeSegment({ id: "seg-1", segmentSummaryId: "missing-id" }),
      ];

      const result = _util.getStorySegmentAsString(storySegments, [], null);

      expect(result).toBe("[Missing summary with id missing-id]");
    });
  });
});
