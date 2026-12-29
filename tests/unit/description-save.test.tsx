// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const user = vi.hoisted(() => ({ role: "HOD" }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/contexts/user-context", () => ({
  useUser: () => ({ currentUser: { id: "u1", role: user.role }, isLoading: false }),
}));
vi.mock("@/hooks/use-national-list", () => ({ useNationalList: () => null }));
vi.mock("@/components/courses/innovation-fields", () => ({ InnovationFields: () => null }));
vi.mock("@/components/courses/grace-exemption", () => ({ GraceExemption: () => null }));
vi.mock("@/components/courses/ai-first-draft", () => ({ AiFirstDraft: () => null }));

import { CourseDescriptionForm } from "@/components/forms/course-description-form";
import MyCoursesPage from "@/app/(main)/my-courses/page";
import { descriptionPrint, deviceCopyDecision, deviceCopyKey, sendDescription } from "@/lib/courses/description-save";

// User-friendliness review, December 2026: typing in Course Details could be
// lost without a word when a save failed, or when typing went on during one.

type Reply = { status: number; body?: unknown } | "offline";
const KEY = deviceCopyKey("u1", "c1");
let content: string;
let sent: Array<{ courseContent: string; labWork?: string }>;
let reply: (body: { courseContent: string }) => Reply | Promise<Reply>;
let listStatus: number;

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  user.role = "HOD";
  content = "Saved text";
  sent = [];
  listStatus = 200;
  reply = () => ({ status: 200 });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        sent.push(body);
        const answer = await reply(body);
        if (answer === "offline") throw new TypeError("Failed to fetch");
        if (answer.status === 200) content = body.courseContent;
        return json(answer.body ?? { gracePass: false, graceResult: null, graceStatus: "PENDING" }, answer.status);
      }
      if (url.startsWith("/api/courses?")) {
        return json(
          [
            {
              id: "c1",
              code: "COS 301",
              title: "Algorithms",
              units: 3,
              level: 300,
              semester: 1,
              description: { learningOutcomes: ["One"], courseContent: content, labWork: "Lab", entrepreneurialAspect: "" },
            },
          ],
          listStatus,
        );
      }
      if (url === "/api/lecturer/courses") {
        return json({
          courses: [
            {
              id: "a1",
              status: "ASSIGNED",
              note: null,
              programme: "Computer Science",
              canEdit: true,
              course: { id: "c1", code: "COS 301", title: "Algorithms", units: 3, level: 300, learningOutcomes: ["One"], courseContent: content, graceStatus: null, gracePass: false, graceResult: null },
            },
          ],
        });
      }
      return json({ progress: null, processed: 0 });
    }),
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const box = () => screen.getByLabelText(/^Course (Description|content)$/) as HTMLTextAreaElement;
const type = (value: string) => fireEvent.change(box(), { target: { value } });
async function openCourse() {
  render(<CourseDescriptionForm submissionId="s1" />);
  await wait(10);
  fireEvent.click(screen.getByRole("button", { name: "Edit Details" }));
}

describe("Course Details keeps what is typed", () => {
  it("saves after a pause and says so", async () => {
    await openCourse();
    type("New text");
    expect(screen.getAllByText("Saving shortly…").length).toBeGreaterThan(0);
    expect(JSON.parse(localStorage.getItem(KEY)!).text.courseContent).toBe("New text");
    await wait(3100);
    expect(sent.map((body) => body.courseContent)).toEqual(["New text"]);
    expect(screen.getAllByText(/^Saved at/).length).toBeGreaterThan(0);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("saves text typed while a save was on its way", async () => {
    let finish: (value: Reply) => void = () => {};
    reply = () => new Promise<Reply>((resolve) => (finish = resolve));
    await openCourse();
    type("First");
    await wait(3100);
    type("First and second");
    reply = () => ({ status: 200 });
    await act(async () => finish({ status: 200 }));
    expect(localStorage.getItem(KEY)).not.toBeNull();
    await wait(3100);
    expect(sent.map((body) => body.courseContent)).toEqual(["First", "First and second"]);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("tries again after a dropped connection", async () => {
    reply = () => "offline";
    await openCourse();
    type("New text");
    await wait(3100);
    expect(screen.getAllByText("Not saved yet. Trying again…").length).toBeGreaterThan(0);
    expect(localStorage.getItem(KEY)).not.toBeNull();
    reply = () => ({ status: 200 });
    await wait(15_100);
    expect(sent).toHaveLength(2);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("gives the server's reason for a refusal and doesn't keep sending", async () => {
    reply = () => ({ status: 403, body: { error: "This draft is with the Dean." } });
    await openCourse();
    type("New text");
    fireEvent.click(screen.getByRole("button", { name: /Save & Close/ }));
    await wait(10);
    await wait(60_000);
    expect(sent).toHaveLength(1);
    expect(screen.getByRole("alert").textContent).toContain("This draft is with the Dean.");
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(localStorage.getItem(KEY)).not.toBeNull();
  });

  it("sends what is left when the course is closed", async () => {
    await openCourse();
    type("New text");
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
    await wait(10);
    expect(sent.map((body) => body.courseContent)).toEqual(["New text"]);
  });

  it("doesn't put the server's older text over unsaved typing", async () => {
    await openCourse();
    type("New text");
    window.dispatchEvent(new CustomEvent("bulletin:courses-changed", { detail: { submissionId: "s1" } }));
    await wait(1000);
    expect(box().value).toBe("New text");
  });

  it("puts unsaved text back on the next visit, and saves it", async () => {
    const saved = { learningOutcomes: ["One"], courseContent: "Saved text", labWork: "Lab", entrepreneurialAspect: "" };
    localStorage.setItem(KEY, JSON.stringify({ text: { ...saved, courseContent: "Kept text" }, base: descriptionPrint(saved), at: "2026-12-29T09:00:00Z" }));
    await openCourse();
    expect(box().value).toBe("Kept text");
    await wait(3100);
    expect(sent.map((body) => body.courseContent)).toEqual(["Kept text"]);
  });

  it("asks when the course changed since, and changes nothing by itself", async () => {
    const text = { learningOutcomes: ["One"], courseContent: "Kept text", labWork: "Lab", entrepreneurialAspect: "" };
    localStorage.setItem(KEY, JSON.stringify({ text, base: "something older", at: "2026-12-29T09:00:00Z" }));
    await openCourse();
    await wait(20_000);
    expect(box().value).toBe("Saved text");
    expect(sent).toHaveLength(0);
    expect(localStorage.getItem(KEY)).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Use my text" }));
    expect(box().value).toBe("Kept text");
    await wait(3100);
    expect(sent.map((body) => body.courseContent)).toEqual(["Kept text"]);
  });

  it("says when the courses couldn't load, not that there are none", async () => {
    listStatus = 500;
    render(<CourseDescriptionForm submissionId="s1" />);
    await wait(10);
    expect(screen.getByText("Couldn't load the courses.")).toBeTruthy();
    expect(screen.queryByText(/No courses found/)).toBeNull();
  });
});

describe("a lecturer's My Courses", () => {
  it("saves as they type, without the fields they can't see", async () => {
    user.role = "LECTURER";
    render(<MyCoursesPage />);
    await wait(10);
    type("Lecturer's text");
    await wait(3100);
    expect(sent).toHaveLength(1);
    expect(sent[0].courseContent).toBe("Lecturer's text");
    expect("labWork" in sent[0]).toBe(false);
    expect(screen.getByText(/^Saved at/)).toBeTruthy();
  });
});

describe("the save helper", () => {
  it("ignores blank lines and spaces at the ends", () => {
    const text = { learningOutcomes: ["One", ""], courseContent: " A " };
    expect(descriptionPrint(text)).toBe(descriptionPrint({ learningOutcomes: ["One"], courseContent: "A" }));
    expect(descriptionPrint(text)).not.toBe(descriptionPrint({ learningOutcomes: ["One"], courseContent: "B" }));
  });

  it("knows which failures are worth sending again", async () => {
    for (const [status, retry] of [[500, true], [429, true], [403, false], [401, false]] as const) {
      reply = () => ({ status, body: { error: "Reason" } });
      expect(await sendDescription("c1", { learningOutcomes: [], courseContent: "x" })).toEqual({ ok: false, retry, message: "Reason" });
    }
  });

  it("drops a copy the server already has", () => {
    const text = { learningOutcomes: ["One"], courseContent: "A" };
    expect(deviceCopyDecision({ text, base: "old", at: "" }, descriptionPrint(text))).toBe("drop");
  });
});
