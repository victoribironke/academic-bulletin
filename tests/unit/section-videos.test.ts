import { describe, expect, it, vi } from "vitest";

// Task H5: a section shows its video link only once DAP has recorded it.

describe("section videos (H5)", () => {
  it("lists a slot for every section of a draft, empty until DAP records the video", async () => {
    const { VIDEO_SECTIONS, sectionVideo } = await import("@/lib/help/section-videos");
    const file = (await import("@/data/help/section-videos.json")).default as Record<string, unknown>;
    expect(VIDEO_SECTIONS.sort()).toEqual(Object.keys(file).filter((key) => key !== "_about").sort());
    for (const section of VIDEO_SECTIONS) expect(sectionVideo(section)).toBeNull();
  });

  it("shows a recorded video with its length, and ignores a link that isn't https", async () => {
    vi.resetModules();
    vi.doMock("@/data/help/section-videos.json", () => ({
      default: { overview: { url: "https://youtu.be/example", seconds: 80 }, staff: { url: "http://insecure.example" }, admission: { url: "https://drive.google.com/file/d/x" } },
    }));
    const { sectionVideo } = await import("@/lib/help/section-videos");
    expect(sectionVideo("overview")).toEqual({ url: "https://youtu.be/example", seconds: 80, label: "Watch the 1-minute guide" });
    expect(sectionVideo("staff")).toBeNull();
    expect(sectionVideo("admission")?.label).toBe("Watch the short guide");
    vi.doUnmock("@/data/help/section-videos.json");
  });
});
