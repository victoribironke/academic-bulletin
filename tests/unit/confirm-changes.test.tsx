// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const me = vi.hoisted(() => ({ role: "SUPER_ADMIN" }));
vi.mock("next/navigation", () => {
  const router = { push: vi.fn(), replace: vi.fn() };
  return { useRouter: () => router };
});
vi.mock("@/contexts/user-context", () => {
  const permission = { hasPermission: () => true };
  return {
    useUser: () => ({ currentUser: { id: "me", role: me.role }, isLoading: false }),
    usePermission: () => permission,
  };
});

// Its server actions pull in sign-in; adding people isn't what this tests.
vi.mock("@/components/users/create-user-dialog", () => ({ CreateUserDialog: () => null }));

import UsersPage from "@/app/(main)/users/page";
import ReviewCyclesPage from "@/app/(main)/review-cycles/page";

// User-friendliness review, December 2026: a slip on these pages used to
// deactivate someone, or close the running cycle, with one click.

let writes: Array<{ url: string; method: string; body: Record<string, unknown> }>;
const person = (id: string, role: string, firstName: string) => ({
  id, role, firstName, lastName: "Test", email: `${id}@babcock.edu.ng`, isActive: true, mfaEnabledAt: "2026-12-01T00:00:00Z",
  invitedAt: null, firstSignInAt: null, lastActiveAt: null, schoolId: null, departmentId: null, programmes: [], signInExceptionUntil: null,
});
const cycle = (id: string, name: string, isActive: boolean) => ({
  id, name, isActive, description: null, startedAt: "2026-12-01T00:00:00Z", closedAt: null, createdBy: { firstName: "A", lastName: "B" }, _count: { submissions: 66 },
});

beforeEach(() => {
  me.role = "SUPER_ADMIN";
  writes = [];
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method && init.method !== "GET") {
        writes.push({ url, method: init.method, body: JSON.parse(String(init.body ?? "{}")) });
        return new Response("{}", { status: 200 });
      }
      const body =
        url === "/api/users/full"
          ? [person("head", "HOD", "Ada"), person("officer", "ADMIN", "Bola")]
          : url === "/api/cycles"
            ? [cycle("now", "Running cycle", true), cycle("old", "Older cycle", false)]
            : [];
      return new Response(JSON.stringify(body), { status: 200 });
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("People", () => {
  it("asks before deactivating someone", async () => {
    render(<UsersPage />);
    const buttons = await screen.findAllByRole("button", { name: "Deactivate" });
    fireEvent.click(buttons[0]);
    expect(await screen.findByRole("dialog", { name: /Deactivate Ada Test\?/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(writes).toEqual([]);
    fireEvent.click(screen.getAllByRole("button", { name: "Deactivate" })[0]);
    const dialog = await screen.findByRole("dialog");
    fireEvent.click([...dialog.querySelectorAll("button")].find((button) => button.textContent === "Deactivate")!);
    await waitFor(() => expect(writes).toEqual([{ url: "/api/users/head", method: "PATCH", body: { isActive: false } }]));
  });

  it("offers an officer the two-step reset for a Head, not for an administrator", async () => {
    me.role = "ADMIN";
    render(<UsersPage />);
    expect(await screen.findByRole("button", { name: "Reset two-step verification for Ada Test" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reset two-step verification for Bola Test" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Deactivate" })).toBeNull();
  });
});

describe("Review cycles", () => {
  it("asks before one cycle replaces the active one", async () => {
    render(<ReviewCyclesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Reopen" }));
    expect(await screen.findByRole("dialog", { name: "Close Running cycle?" })).toBeTruthy();
    expect(writes).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Close it and make Older cycle active" }));
    await waitFor(() => expect(writes).toEqual([{ url: "/api/cycles/old", method: "PUT", body: { isActive: true, replaces: "now" } }]));
  });

  it("creates a new cycle closed while another is running", async () => {
    render(<ReviewCyclesPage />);
    fireEvent.click(await screen.findByRole("button", { name: "New cycle" }));
    fireEvent.change(screen.getByPlaceholderText("e.g. 2025/2026 Bulletin Review"), { target: { value: "Next" } });
    fireEvent.click(screen.getByRole("button", { name: "Create Cycle" }));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0].body).toMatchObject({ name: "Next", isActive: false });
  });
});
