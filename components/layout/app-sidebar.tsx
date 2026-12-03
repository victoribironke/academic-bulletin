"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Wand2,
  Archive,
  Newspaper,
  FlaskConical,
  Inbox,
  BellRing,
  BookOpen,
  CalendarClock,
  FileText,
  LayoutDashboard,
  LibraryBig,
  ScrollText,
  Network,
  UserCog,
  Users,
  BookOpenText,
  BookMarked,
  UsersRound,
  RadioTower,
  School,
  SearchX,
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
import { useUser } from "@/contexts/user-context";
import type { UserRole } from "@prisma/client";
import { BabcockLogo } from "@/components/brand/babcock-logo";
import { useActiveCycle } from "@/hooks/use-active-cycle";

type NavItem = {
  title: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  /** Extra path prefixes that should mark this item as active. */
  matches?: string[];
};

type NavGroup = { label: string; items: NavItem[]; directorate?: boolean };

/**
 * Each role's own menu (site restructure, December 2, 2026). Stage 1 gave
 * Heads, programme coordinators, Deans and committee members theirs. Stage 2
 * gives Academic Planning's officers a desk, one inbox and the records they
 * work on, and the Super Administrator a Directorate group for every setting
 * that changes the cycle for everyone. Pages that belong together show as tabs
 * (components/navigation/section-tabs.tsx). Every page still checks who may
 * open it; the menu only decides what each person is shown.
 */
function navFor(role: UserRole): NavGroup[] {
  const home: NavItem = { title: "Home", href: "/dashboard", icon: LayoutDashboard };
  const policy: NavItem = { title: "Academic Policy", href: "/policy", icon: BookOpenText };
  const practice: NavItem = { title: "Practice Programme", href: "/practice", icon: FlaskConical };
  const myProgrammes: NavItem = { title: "My Programmes", href: "/submissions", icon: FileText, matches: ["/submissions"] };
  switch (role) {
    case "HOD":
      return [
        {
          label: "Work",
          items: [
            home,
            myProgrammes,
            { title: "Courses", href: "/courses-we-own", icon: BookMarked, matches: ["/courses-we-own", "/registry-changes"] },
            { title: "My Team", href: "/staff", icon: UsersRound, matches: ["/staff", "/coordinators", "/lecturers"] },
          ],
        },
        // DAP, December 2, 2026: Heads generate draft copies of their programmes and department.
        { label: "Guidance", items: [policy, { title: "Bulletins & Copies", href: "/bulletins", icon: LibraryBig }, practice] },
      ];
    case "PROGRAMME_COORDINATOR":
      return [
        {
          label: "Work",
          items: [
            home,
            myProgrammes,
            { title: "Courses", href: "/courses-we-own", icon: BookMarked },
            { title: "Staff", href: "/staff", icon: UserCog },
          ],
        },
        { label: "Guidance", items: [policy, practice] },
      ];
    case "DEAN":
      return [
        {
          label: "Work",
          items: [
            home,
            { title: "My School", href: "/school", icon: School, matches: ["/school", "/courses-we-own", "/submissions"] },
            { title: "Staff", href: "/staff", icon: UserCog },
          ],
        },
        { label: "Guidance", items: [policy, { title: "Bulletins & Copies", href: "/bulletins", icon: LibraryBig }, practice] },
      ];
    case "COMMITTEE_MEMBER":
      // A committee member's Home is the list of programmes to read.
      return [
        { label: "Work", items: [{ title: "Programmes to Review", href: "/submissions", icon: FileText, matches: ["/submissions"] }] },
        { label: "Guidance", items: [policy] },
      ];
    case "LECTURER":
      return [{ label: "Work", items: [{ title: "My Courses", href: "/my-courses", icon: BookOpenText }, policy] }];
    case "PRESS":
      return [{ label: "Bulletin", items: [{ title: "Bulletin Edition", href: "/edition", icon: Newspaper }] }];
    case "REGISTRY":
      // The Registry's desk on the Bulletin Edition was retired on December 2, 2026.
      return [{ label: "Guidance", items: [policy] }];
    case "ADMIN":
    case "SUPER_ADMIN": {
      const groups: NavGroup[] = [
        {
          label: "My desk",
          items: [
            { ...home, matches: ["/dashboard", "/vetting"] },
            { title: "Inbox", href: "/dap-questions", icon: Inbox, matches: ["/dap-questions", "/course-requests", "/registry-changes"] },
          ],
        },
        {
          label: "Programmes",
          items: [
            { title: "All Programmes", href: "/submissions", icon: FileText, matches: ["/submissions", "/school"] },
            { title: "Control Tower", href: "/control-tower", icon: RadioTower },
          ],
        },
        {
          label: "Records",
          items: [
            { title: "Course Catalogue", href: "/master-courses", icon: BookOpen, matches: ["/master-courses", "/courses-we-own", "/reports"] },
            { title: "Staff Lists", href: "/staff", icon: UserCog },
            // Officers resend invitations and correct names; the Super Administrator has People & Access.
            ...(role === "ADMIN" ? [{ title: "People", href: "/users", icon: Users }] : []),
          ],
        },
        {
          label: "Bulletin",
          items: [
            { title: "Bulletin Edition", href: "/edition", icon: Newspaper },
            { title: "Bulletins & Copies", href: "/bulletins", icon: LibraryBig },
          ],
        },
        { label: "Guidance", items: [policy, practice] },
      ];
      if (role === "SUPER_ADMIN") {
        groups.push({
          label: "Directorate",
          directorate: true,
          items: [
            { title: "Calendar & Cycles", href: "/review-cycles", icon: CalendarClock },
            { title: "People & Access", href: "/users", icon: Users },
            { title: "Academic Units", href: "/academic-units", icon: Network },
            // DAP, December 3, 2026: one change in every open draft, previewed first.
            { title: "System-wide Changes", href: "/system-changes", icon: Wand2 },
            { title: "Reminder Agent", href: "/agent", icon: BellRing },
            { title: "Activity Log", href: "/activity-log", icon: ScrollText },
            { title: "Archive", href: "/archive", icon: Archive },
            { title: "Site Settings", href: "/search-misses", icon: SearchX },
          ],
        });
      }
      return groups;
    }
    default:
      return [];
  }
}

function isItemActive(item: NavItem, pathname: string): boolean {
  const prefixes = item.matches ?? [item.href];
  return prefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

export function AppSidebar(props: React.ComponentProps<typeof Sidebar>) {
  const pathname = usePathname();
  const { currentUser } = useUser();
  const { setOpenMobile } = useSidebar();
  const cycleName = useActiveCycle()?.name ?? null;
  const groups = currentUser ? navFor(currentUser.role) : [];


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
          const items = group.items;
          if (items.length === 0) return null;
          return (
            <SidebarGroup key={group.label}>
              <SidebarGroupLabel>
                {group.directorate && <span className="mr-1.5 size-1.5 rounded-full bg-brand-gold" aria-hidden="true" />}
                {group.label}
              </SidebarGroupLabel>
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
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}
