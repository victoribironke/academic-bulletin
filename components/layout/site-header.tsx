"use client";

import { SearchCommand } from "@/components/layout/search-command";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Fragment } from "react";
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";
import { Separator } from "@/components/ui/separator";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { useUser } from "@/contexts/user-context";
import { HelpButton } from "@/components/layout/help-button";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { ViewAsBanner, ViewAsButton } from "@/components/layout/view-as";
import dynamic from "next/dynamic";
import { Skeleton } from "@/components/ui/skeleton";
import { DeadlineChip } from "@/components/calendar/countdown";
import { WelcomeTour } from "@/components/help/welcome-tour";

// The account menu (and its two-step settings) loads just after the page, so every page starts lighter.
const AccountMenu = dynamic(() => import("@/components/layout/account-menu").then((module) => module.AccountMenu), {
  ssr: false,
  loading: () => <Skeleton className="size-8 rounded-full" />,
});

const SEGMENT_LABELS: Record<string, string> = {
  dashboard: "Home",
  submissions: "Submissions",
  me: "My Submission",
  browse: "Browse",
  new: "New Submission",
  bulletins: "Bulletins",
  "academic-units": "Academic Units",
  "system-changes": "System-wide Changes",
  "master-courses": "Course Catalogue",
  staff: "Staff",
  "review-cycles": "Review Cycles",
  users: "Users",
  "activity-log": "Activity Log",
  archive: "Archive",
  policy: "Academic Policy",
  practice: "Practice Programme",
  reports: "Reports",
  registry: "Catalogue Completeness",
  "courses-we-own": "Courses We Own",
  "course-requests": "Course Requests",
  "dap-questions": "DAP Questions",
  agent: "Reminder Agent",
  school: "My School",
  "control-tower": "Control Tower",
  vetting: "Vetting Queue",
  edition: "Bulletin Edition",
  "search-misses": "Failed Searches",
  "registry-changes": "Catalogue Changes",
  coordinators: "Programme Coordinators",
};

/** DAP sees every owner's list there, under another name (B6). */
const ADMINISTRATOR_LABELS: Record<string, string> = {
  "courses-we-own": "Course Owners",
  school: "Schools",
  submissions: "All Programmes",
  "review-cycles": "Calendar & Cycles",
  "search-misses": "Site Settings",
};

/** The menus' own names for each role's pages (site restructure, December 2, 2026). */
const DEPARTMENT_LABELS: Record<string, string> = { dashboard: "Home", submissions: "My Programmes", browse: "Other Programmes in My School", bulletins: "Bulletins & Copies" };
const ROLE_LABELS: Partial<Record<string, Record<string, string>>> = {
  HOD: DEPARTMENT_LABELS,
  PROGRAMME_COORDINATOR: DEPARTMENT_LABELS,
  DEAN: { dashboard: "Home", submissions: "My School", bulletins: "Bulletins & Copies" },
  COMMITTEE_MEMBER: { dashboard: "Home", submissions: "Programmes to Review" },
};

type Crumb = { label: string; href: string };

function buildCrumbs(pathname: string, role: string | undefined): Crumb[] {
  const isAdministrator = role === "ADMIN" || role === "SUPER_ADMIN";
  const roleLabels = (role && ROLE_LABELS[role]) || {};
  const segments = pathname.split("/").filter(Boolean);
  const crumbs: Crumb[] = [];
  let href = "";

  segments.forEach((segment, index) => {
    href += `/${segment}`;
    const known = roleLabels[segment] ?? (isAdministrator ? ADMINISTRATOR_LABELS[segment] : undefined) ?? SEGMENT_LABELS[segment];
    // An unknown segment after /submissions is a submission id.
    const label =
      known ?? (segments[index - 1] === "submissions" ? "Submission" : segment);
    // A Dean's programmes live on My School; a Head's on the My Programmes list.
    const target = href === "/submissions" && role === "DEAN" ? "/school" : href;
    crumbs.push({ label, href: target });
  });

  return crumbs;
}

export function SiteHeader() {
  const pathname = usePathname();
  const { currentUser } = useUser();
  const crumbs = buildCrumbs(pathname, currentUser?.role);

  return (
    <header className="sticky top-0 z-20 flex shrink-0 flex-col border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/80 md:rounded-t-xl">
      {/* "View as": whose view this is, while the Super Administrator looks. */}
      <ViewAsBanner />
      <div className="flex h-14 w-full items-center gap-2 px-4">
        <SidebarTrigger className="-ml-1" />
        <Separator orientation="vertical" className="mr-2 data-[orientation=vertical]:h-4" />
        <Breadcrumb>
          <BreadcrumbList>
            {crumbs.map((crumb, index) => {
              const isLast = index === crumbs.length - 1;
              return (
                <Fragment key={crumb.href + index}>
                  {index > 0 && <BreadcrumbSeparator className="hidden md:block" />}
                  <BreadcrumbItem className={isLast ? "" : "hidden md:block"}>
                    {isLast ? (
                      <BreadcrumbPage>{crumb.label}</BreadcrumbPage>
                    ) : (
                      <BreadcrumbLink asChild>
                        <Link href={crumb.href}>{crumb.label}</Link>
                      </BreadcrumbLink>
                    )}
                  </BreadcrumbItem>
                </Fragment>
              );
            })}
          </BreadcrumbList>
        </Breadcrumb>
        <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
          {/* C3: everyone's own deadline, once, on every page. */}
          <DeadlineChip />
          {/* K4: search everything, or press Ctrl or Cmd + K. */}
          <SearchCommand />
          <ThemeToggle />
          <ViewAsButton />
          <HelpButton />
          {/* Two-step, Low data (U4), Appearance, the tour and Sign out. */}
          <AccountMenu />
          <WelcomeTour />
        </div>
      </div>
    </header>
  );
}
