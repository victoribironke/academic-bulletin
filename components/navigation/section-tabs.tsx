"use client";

/**
 * Sibling pages shown as one page with tabs (site restructure, December 2,
 * 2026): a Head's team and courses, a Dean's school, and a Head's programmes.
 * Each tab is a link, so every page keeps its own address.
 */
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useUser } from "@/contexts/user-context";
import { useActiveCycle } from "@/hooks/use-active-cycle";
import { cn } from "@/lib/utils";

export type SectionTab = { label: string; href: string; matches?: string[] };

export function SectionTabs({ label, tabs, className }: { label: string; tabs: SectionTab[]; className?: string }) {
  const pathname = usePathname();
  if (tabs.length < 2) return null;
  return (
    <nav aria-label={label} className={cn("mb-6 border-b", className)}>
      <ul className="-mb-px flex flex-wrap gap-x-6 gap-y-1">
        {tabs.map((tab) => {
          const active = tab.matches
            ? tab.matches.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))
            : pathname === tab.href;
          return (
            <li key={tab.href}>
              <Link
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex border-b-2 px-0.5 pb-2.5 text-sm font-medium transition-colors",
                  active
                    ? "border-primary text-foreground"
                    : "border-transparent text-muted-foreground hover:border-border hover:text-foreground",
                )}
              >
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Which tab strip a page shows; each role sees only its own (or none). */
export type WorkspaceArea = "team" | "courses" | "school" | "programmes" | "desk" | "inbox" | "catalogue";

/** Academic Planning's tab strips (site restructure, Stage 2, December 2, 2026). */
const DAP_TABS: Record<"desk" | "inbox" | "programmes" | "catalogue", { label: string; tabs: SectionTab[] }> = {
  desk: {
    label: "My desk",
    tabs: [
      { label: "Overview", href: "/dashboard" },
      { label: "Vetting and drafting watch", href: "/vetting" },
    ],
  },
  inbox: {
    label: "Inbox",
    tabs: [
      { label: "Questions", href: "/dap-questions" },
      { label: "Course list requests", href: "/course-requests" },
      { label: "Catalogue changes", href: "/registry-changes" },
    ],
  },
  programmes: {
    label: "All Programmes",
    tabs: [
      { label: "By programme", href: "/submissions" },
      { label: "By school", href: "/school" },
    ],
  },
  catalogue: {
    label: "Course Catalogue",
    tabs: [
      { label: "Courses", href: "/master-courses" },
      { label: "Owners", href: "/courses-we-own" },
      { label: "Completeness report", href: "/reports/registry" },
    ],
  },
};

export function WorkspaceTabs({ area }: { area: WorkspaceArea }) {
  const { currentUser } = useUser();
  const cycle = useActiveCycle();
  const pathname = usePathname();
  const role = currentUser?.role;
  if (role === "ADMIN" || role === "SUPER_ADMIN") {
    // Catalogue changes are requests DAP answers, so they sit in the Inbox; Owners sit in the Course Catalogue.
    const dapArea =
      area === "courses" ? (pathname.startsWith("/registry-changes") ? "inbox" : "catalogue")
      : area === "school" ? "programmes"
      : area === "team" ? null
      : area;
    if (!dapArea) return null;
    const set = DAP_TABS[dapArea];
    return <SectionTabs label={set.label} tabs={set.tabs} />;
  }
  if (role === "HOD" && area === "team") {
    return (
      <SectionTabs
        label="My Team"
        tabs={[
          { label: "Staff", href: "/staff" },
          { label: "Coordinators", href: "/coordinators" },
          { label: "Lecturers & committee", href: "/lecturers" },
        ]}
      />
    );
  }
  if (role === "HOD" && area === "courses") {
    // Catalogue changes only matter once Academic Planning has signed the Course Catalogue off.
    return (
      <SectionTabs
        label="Courses"
        tabs={[
          { label: "Courses we own", href: "/courses-we-own" },
          ...(cycle?.catalogueSignedOffAt ? [{ label: "Catalogue changes", href: "/registry-changes" }] : []),
        ]}
      />
    );
  }
  if (role === "DEAN" && (area === "school" || area === "courses")) {
    return (
      <SectionTabs
        label="My School"
        tabs={[
          { label: "Programmes", href: "/school" },
          { label: "Courses we own", href: "/courses-we-own" },
        ]}
      />
    );
  }
  if (role === "HOD" && area === "programmes") {
    return (
      <SectionTabs
        label="My Programmes"
        tabs={[
          { label: "My programmes", href: "/submissions" },
          { label: "Other programmes in my school", href: "/submissions/browse" },
        ]}
      />
    );
  }
  return null;
}
