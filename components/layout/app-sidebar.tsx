"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import {
  Archive,
  Newspaper,
  FlaskConical,
  Inbox,
  BellRing,
  MessageCircleQuestion,
  BookOpen,
  CalendarClock,
  ChevronsUpDown,
  FileText,
  LayoutDashboard,
  LibraryBig,
  ScrollText,
  LogOut,
  ShieldCheck,
  Network,
  UserCog,
  Users,
  BookOpenText,
  BookMarked,
  ClipboardList,
  UsersRound,
  RadioTower,
  School,
  SearchX,
  GitPullRequestArrow,
  ListChecks,
} from "lucide-react";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Skeleton } from "@/components/ui/skeleton";
import { usePermission, useUser } from "@/contexts/user-context";
import { getRoleDisplayName, type Permission } from "@/lib/auth";
import { logOut } from "@/app/actions/auth";
import { TwoStepSettingsDialog } from "@/components/auth/two-step-settings-dialog";
import type { UserRole } from "@prisma/client";
import { BabcockLogo } from "@/components/brand/babcock-logo";
import { useActiveCycle } from "@/hooks/use-active-cycle";

type NavItem = {
  title: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  permission?: Permission;
  roles?: UserRole[];
  /** G2, D8, D10: the lecturer, committee, Press and Registry roles see only items that name them here. */
  limitedRoles?: UserRole[];
  /** Extra path prefixes that should mark this item as active. */
  matches?: string[];
};

type NavGroup = { label: string; items: NavItem[] };

/** G2, D8, D10: these roles see only the items that name them. */
const LIMITED_ROLES: UserRole[] = ["LECTURER", "COMMITTEE_MEMBER", "PRESS", "REGISTRY"];

const NAV_GROUPS: NavGroup[] = [
  {
    label: "Workspace",
    items: [
      {
        title: "Dashboard",
        href: "/dashboard",
        icon: LayoutDashboard,
        permission: "view:dashboard",
      },
      // G2: a lecturer's only page: the courses their Head gave them.
      {
        title: "My Courses",
        href: "/my-courses",
        icon: BookOpenText,
        roles: ["LECTURER"],
        limitedRoles: ["LECTURER"],
      },
      {
        title: "Submissions",
        href: "/submissions",
        icon: FileText,
        permission: "view:submissions",
        matches: ["/submissions"],
        limitedRoles: ["COMMITTEE_MEMBER"],
      },
      // L2: Academic Planning's view of the whole cycle.
      {
        title: "Control Tower",
        href: "/control-tower",
        icon: RadioTower,
        roles: ["ADMIN", "SUPER_ADMIN"],
      },
      // N1: programmes waiting for vetting, and those in revision.
      {
        title: "Vetting Queue",
        href: "/vetting",
        icon: ListChecks,
        roles: ["ADMIN", "SUPER_ADMIN"],
      },
      {
        title: "Schools",
        href: "/school",
        icon: School,
        roles: ["ADMIN", "SUPER_ADMIN"],
      },
      // N4: Senate Approval and the Babcock Press phases, once for the whole bulletin.
      {
        title: "Bulletin Edition",
        href: "/edition",
        icon: Newspaper,
        roles: ["ADMIN", "SUPER_ADMIN", "PRESS", "REGISTRY"],
        limitedRoles: ["PRESS", "REGISTRY"],
      },
      {
        title: "Bulletins",
        href: "/bulletins",
        icon: LibraryBig,
        roles: ["ADMIN", "SUPER_ADMIN"],
      },
      // H9: everyone can read the Academic Policy.
      {
        title: "Academic Policy",
        href: "/policy",
        icon: BookOpenText,
        limitedRoles: ["LECTURER", "COMMITTEE_MEMBER"],
      },
      // U6: a programme to try every action on; nothing is recorded.
      {
        title: "Practice Programme",
        href: "/practice",
        icon: FlaskConical,
        roles: ["ADMIN", "SUPER_ADMIN"],
      },
    ],
  },
  {
    label: "Records",
    items: [
      {
        title: "Academic Units",
        href: "/academic-units",
        icon: Network,
        permission: "view:schools",
      },
      {
        title: "Course Catalogue",
        href: "/master-courses",
        icon: BookOpen,
        permission: "view:schools",
      },
      // B6: the courses a department teaches for the university (W16).
      // B12: after sign-off, Catalogue changes go through a request DAP approves.
      {
        title: "Catalogue Changes",
        href: "/registry-changes",
        icon: GitPullRequestArrow,
        roles: ["ADMIN", "SUPER_ADMIN"],
      },
      {
        title: "Course Owners",
        href: "/courses-we-own",
        icon: BookMarked,
        roles: ["ADMIN", "SUPER_ADMIN"],
      },
      // B8: DAP's Catalogue completeness report.
      {
        title: "Catalogue Report",
        href: "/reports/registry",
        icon: ClipboardList,
        roles: ["ADMIN", "SUPER_ADMIN"],
      },
      {
        title: "Staff",
        href: "/staff",
        icon: UserCog,
        permission: "view:staff",
      },
    ],
  },
  {
    label: "Administration",
    items: [
      {
        title: "Review Cycles",
        href: "/review-cycles",
        icon: CalendarClock,
        permission: "manage:cycles",
      },
      {
        title: "Users",
        href: "/users",
        icon: Users,
        permission: "view:users",
      },
      {
        title: "Activity Log",
        href: "/activity-log",
        icon: ScrollText,
        permission: "view:audit",
      },
      {
        title: "Reminder Agent",
        href: "/agent",
        icon: BellRing,
        roles: ["ADMIN", "SUPER_ADMIN"],
      },
      {
        title: "DAP Questions",
        href: "/dap-questions",
        icon: MessageCircleQuestion,
        roles: ["ADMIN", "SUPER_ADMIN"],
      },
      // K7: searches that found nothing, so DAP can add synonyms.
      {
        title: "Failed Searches",
        href: "/search-misses",
        icon: SearchX,
        roles: ["ADMIN", "SUPER_ADMIN"],
      },
      {
        title: "Course Requests",
        href: "/course-requests",
        icon: Inbox,
        roles: ["ADMIN", "SUPER_ADMIN"],
      },
      {
        title: "Archive",
        href: "/archive",
        icon: Archive,
        roles: ["ADMIN", "SUPER_ADMIN"],
      },
    ],
  },
];

/**
 * Site restructure, Stage 1 (December 2, 2026): Heads, programme
 * coordinators, Deans and committee members each get a short menu of their
 * own. A Head's team and courses, and a Dean's school, are single entries
 * whose pages carry tabs (components/navigation/section-tabs.tsx).
 */
const WORKSPACE_ROLES: UserRole[] = ["HOD", "PROGRAMME_COORDINATOR", "DEAN", "COMMITTEE_MEMBER"];

function workspaceNav(role: UserRole): NavGroup[] {
  const home: NavItem = { title: "Home", href: "/dashboard", icon: LayoutDashboard };
  const policy: NavItem = { title: "Academic Policy", href: "/policy", icon: BookOpenText };
  const practice: NavItem = { title: "Practice Programme", href: "/practice", icon: FlaskConical };
  const programmes: NavItem = { title: "My Programmes", href: "/submissions", icon: FileText, matches: ["/submissions"] };
  if (role === "HOD") {
    return [
      {
        label: "Work",
        items: [
          home,
          programmes,
          { title: "Courses", href: "/courses-we-own", icon: BookMarked, matches: ["/courses-we-own", "/registry-changes"] },
          { title: "My Team", href: "/staff", icon: UsersRound, matches: ["/staff", "/coordinators", "/lecturers"] },
        ],
      },
      { label: "Guidance", items: [policy, practice] },
    ];
  }
  if (role === "PROGRAMME_COORDINATOR") {
    return [
      {
        label: "Work",
        items: [
          home,
          programmes,
          { title: "Courses", href: "/courses-we-own", icon: BookMarked },
          { title: "Staff", href: "/staff", icon: UserCog },
        ],
      },
      { label: "Guidance", items: [policy, practice] },
    ];
  }
  if (role === "DEAN") {
    return [
      {
        label: "Work",
        items: [
          home,
          { title: "My School", href: "/school", icon: School, matches: ["/school", "/courses-we-own", "/submissions"] },
          { title: "Staff", href: "/staff", icon: UserCog },
        ],
      },
      { label: "Guidance", items: [policy, { title: "Past Bulletins", href: "/bulletins", icon: LibraryBig }, practice] },
    ];
  }
  return [
    // A committee member's Home is the list of programmes to read.
    { label: "Work", items: [{ title: "Programmes to Review", href: "/submissions", icon: FileText, matches: ["/submissions"] }] },
    { label: "Guidance", items: [policy] },
  ];
}

function isItemActive(item: NavItem, pathname: string): boolean {
  const prefixes = item.matches ?? [item.href];
  return prefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

function initials(firstName?: string, lastName?: string): string {
  return `${firstName?.[0] ?? ""}${lastName?.[0] ?? ""}`.toUpperCase() || "?";
}

function NavUser() {
  const { currentUser, isLoading } = useUser();
  const { isMobile } = useSidebar();
  const [twoStepOpen, setTwoStepOpen] = useState(false);

  const handleLogout = async () => {
    await logOut();
  };

  if (isLoading || !currentUser) {
    return (
      <div className="flex items-center gap-2 p-2">
        <Skeleton className="size-8 rounded-lg" />
        <div className="flex-1 space-y-1.5 group-data-[collapsible=icon]:hidden">
          <Skeleton className="h-3.5 w-24" />
          <Skeleton className="h-3 w-16" />
        </div>
      </div>
    );
  }

  const fullName = `${currentUser.firstName} ${currentUser.lastName}`;

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              className="data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
            >
              <Avatar className="size-8 rounded-lg">
                <AvatarFallback className="rounded-lg bg-primary/10 text-xs font-semibold text-primary">
                  {initials(currentUser.firstName, currentUser.lastName)}
                </AvatarFallback>
              </Avatar>
              <div className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-medium">{fullName}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {getRoleDisplayName(currentUser.role)}
                </span>
              </div>
              <ChevronsUpDown className="ml-auto size-4" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-(--radix-dropdown-menu-trigger-width) min-w-56 rounded-lg"
            side={isMobile ? "bottom" : "right"}
            align="end"
            sideOffset={4}
          >
            <DropdownMenuLabel className="font-normal">
              <div className="grid text-sm leading-tight">
                <span className="truncate font-medium">{fullName}</span>
                <span className="truncate text-xs text-muted-foreground">
                  {currentUser.email}
                </span>
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            {(currentUser.role === "ADMIN" || currentUser.role === "SUPER_ADMIN") && (
              <DropdownMenuItem onSelect={() => setTwoStepOpen(true)}>
                <ShieldCheck className="size-4" />
                Two-step verification
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              onSelect={handleLogout}
              className="text-destructive focus:text-destructive"
            >
              <LogOut className="size-4" />
              Log out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <TwoStepSettingsDialog
          open={twoStepOpen}
          onOpenChange={setTwoStepOpen}
          email={currentUser.email}
        />
      </SidebarMenuItem>
    </SidebarMenu>
  );
}

export function AppSidebar(props: React.ComponentProps<typeof Sidebar>) {
  const pathname = usePathname();
  const { hasPermission } = usePermission();
  const { currentUser } = useUser();
  const { setOpenMobile } = useSidebar();
  const cycleName = useActiveCycle()?.name ?? null;
  const workspace = currentUser ? WORKSPACE_ROLES.includes(currentUser.role) : false;
  const groups = workspace && currentUser ? workspaceNav(currentUser.role) : NAV_GROUPS;

  const canSee = (item: NavItem) => {
    if (!currentUser) return false;
    if (workspace) return true;
    if (item.roles && !item.roles.includes(currentUser.role)) return false;
    if (LIMITED_ROLES.includes(currentUser.role) && !item.limitedRoles?.includes(currentUser.role)) return false;
    return !item.permission || hasPermission(item.permission);
  };

  // Departmental users may cover several programmes, so the submissions
  // list is their starting point rather than an arbitrary single record.
  const hrefFor = (item: NavItem) => item.href;

  return (
    <Sidebar collapsible="icon" variant="inset" {...props}>
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" asChild tooltip="Academic Bulletin">
              <Link href="/dashboard">
                <span className="flex size-8 items-center justify-center">
                  <BabcockLogo height={32} priority />
                </span>
                <div className="grid flex-1 text-left text-sm leading-tight">
                  <span className="truncate font-semibold">
                    Academic Bulletin
                  </span>
                  <span className="truncate text-xs text-muted-foreground">
                    Babcock University
                  </span>
                </div>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>

      <SidebarContent>
        {groups.map((group) => {
          const items = group.items.filter(canSee);
          if (items.length === 0) return null;
          return (
            <SidebarGroup key={group.label}>
              <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
              <SidebarMenu>
                {items.map((item) => (
                  <SidebarMenuItem key={`${item.href}:${item.title}`}>
                    <SidebarMenuButton
                      asChild
                      tooltip={item.title}
                      isActive={isItemActive(item, pathname)}
                    >
                      <Link
                        href={hrefFor(item)}
                        onClick={() => setOpenMobile(false)}
                      >
                        <item.icon />
                        <span>{item.title}</span>
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroup>
          );
        })}
      </SidebarContent>

      <SidebarFooter>
        {cycleName && (
          <div className="mx-2 rounded-md border bg-background px-3 py-2 text-xs group-data-[collapsible=icon]:hidden">
            <p className="flex items-center gap-1.5 font-medium text-foreground">
              <span className="size-1.5 rounded-full bg-brand-gold" aria-hidden="true" />
              Active review cycle
            </p>
            <p className="truncate text-muted-foreground">{cycleName}</p>
          </div>
        )}
        <NavUser />
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
