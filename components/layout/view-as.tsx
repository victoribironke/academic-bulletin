"use client";

/**
 * "View as" (DAP, December 2, 2026; lib/view-as.ts): the Super
 * Administrator opens the site exactly as another person sees it, read-only.
 * The header's View as button picks the person; while viewing, a banner across
 * the top says whose view it is, with Switch person and Stop viewing.
 */
import { useEffect, useMemo, useState } from "react";
import { Eye, EyeOff, Loader2, Repeat } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useUser } from "@/contexts/user-context";
import { getRoleDisplayName } from "@/lib/auth";
import { formatTime } from "@/lib/dates/format";

type Person = { id: string; name: string; role: string; roleLabel: string; unit: string | null };

/** The picker's group headings. */
const GROUP_NAMES: Record<string, string> = {
  HOD: "Heads of Department",
  PROGRAMME_COORDINATOR: "Programme Coordinators",
  DEAN: "Deans",
  ADMIN: "Academic Planning officers",
  LECTURER: "Lecturers",
  COMMITTEE_MEMBER: "Committee Members",
  PRESS: "Babcock Press",
  REGISTRY: "Registry",
};

/** The order roles are listed in the picker. */
const ROLE_ORDER = ["HOD", "PROGRAMME_COORDINATOR", "DEAN", "ADMIN", "LECTURER", "COMMITTEE_MEMBER", "PRESS", "REGISTRY"];

async function changeView(userId: string | null): Promise<boolean> {
  const res = await fetch("/api/view-as", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId }),
  }).catch(() => null);
  if (!res?.ok) {
    const data = await res?.json().catch(() => null);
    toast.error(data?.error ?? "Couldn't change the view. Try again.");
    return false;
  }
  // A full reload, so every page, menu and cached list is built afresh for the person.
  window.location.assign("/dashboard");
  return true;
}

/** Ends the view and returns to the Super Administrator's own Home. */
export function stopViewing(): Promise<boolean> {
  return changeView(null);
}

function ViewAsPicker({ open, onOpenChange, currentId }: { open: boolean; onOpenChange: (open: boolean) => void; currentId: string | null }) {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  useEffect(() => {
    if (!open || people) return;
    let cancelled = false;
    fetch("/api/view-as", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { people: Person[] } | null) => {
        if (!cancelled) setPeople(data?.people ?? []);
      })
      .catch(() => {
        if (!cancelled) setPeople([]);
      });
    return () => {
      cancelled = true;
    };
  }, [open, people]);

  const groups = useMemo(() => {
    const byRole = new Map<string, Person[]>();
    for (const person of people ?? []) byRole.set(person.role, [...(byRole.get(person.role) ?? []), person]);
    return [...byRole.entries()].sort(([a], [b]) => ROLE_ORDER.indexOf(a) - ROLE_ORDER.indexOf(b));
  }, [people]);

  const choose = async (person: Person) => {
    setBusy(person.id);
    if (!(await changeView(person.id))) setBusy(null);
  };

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="View the site as"
      description="Choose a person to see the site exactly as they see it, read-only."
    >
      <CommandInput placeholder="Search by name, role, department or school…" />
      <CommandList>
        {people === null ? (
          <div className="flex items-center justify-center gap-2 p-6 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" /> Loading people…
          </div>
        ) : (
          <>
            <CommandEmpty>No one matches that.</CommandEmpty>
            {groups.map(([role, members]) => (
              <CommandGroup key={role} heading={GROUP_NAMES[role] ?? members[0].roleLabel}>
                {members.map((person) => (
                  <CommandItem
                    key={person.id}
                    value={`${person.name} ${person.roleLabel} ${person.unit ?? ""}`}
                    disabled={busy !== null || person.id === currentId}
                    onSelect={() => void choose(person)}
                  >
                    {busy === person.id ? <Loader2 className="animate-spin" /> : <Eye />}
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate font-medium">{person.name}</span>
                      <span className="truncate text-xs text-muted-foreground">
                        {person.roleLabel}
                        {person.unit ? ` · ${person.unit}` : ""}
                        {person.id === currentId ? " · viewing now" : ""}
                      </span>
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </>
        )}
      </CommandList>
      <p className="border-t px-3 py-2 text-xs text-muted-foreground">
        Read-only: nothing can be changed while you view. It ends after two hours, and each view is in the Activity Log.
      </p>
    </CommandDialog>
  );
}

/** In the header, for the Super Administrator: open someone's view. */
export function ViewAsButton() {
  const { currentUser } = useUser();
  const [open, setOpen] = useState(false);
  if (currentUser?.role !== "SUPER_ADMIN" || currentUser.viewAs) return null;
  return (
    <>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={() => setOpen(true)} aria-label="View the site as another person">
            <Eye className="size-4" />
            <span className="hidden lg:inline">View as</span>
          </Button>
        </TooltipTrigger>
        <TooltipContent>See the site as another person sees it</TooltipContent>
      </Tooltip>
      <ViewAsPicker open={open} onOpenChange={setOpen} currentId={null} />
    </>
  );
}

/** On People & Access, for the Super Administrator: open this person's view. */
export function ViewAsPersonButton({ userId, name }: { userId: string; name: string }) {
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    if (!(await changeView(userId))) setBusy(false);
  };
  return (
    <Button type="button" variant="ghost" size="icon" onClick={() => void open()} disabled={busy} aria-label={`View the site as ${name}`} title="View as">
      {busy ? <Loader2 className="animate-spin" /> : <Eye />}
    </Button>
  );
}

/** Across the top while viewing: whose view this is, with Switch person and Stop viewing. */
export function ViewAsBanner() {
  const { currentUser } = useUser();
  const [open, setOpen] = useState(false);
  const [stopping, setStopping] = useState(false);
  const view = currentUser?.viewAs;
  if (!currentUser || !view) return null;
  const unit = currentUser.department?.name ?? currentUser.school?.name ?? null;
  const roleLabel = getRoleDisplayName(currentUser.role);
  const stop = async () => {
    setStopping(true);
    if (!(await changeView(null))) setStopping(false);
  };
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-amber-300 bg-amber-50 px-4 py-2 text-sm text-amber-950 md:rounded-t-xl dark:border-amber-700 dark:bg-amber-950 dark:text-amber-50"
    >
      <Eye className="size-4 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1">
        <span className="font-semibold">
          Viewing as {currentUser.firstName} {currentUser.lastName}
        </span>
        <span>
          {" "}
          · {roleLabel}
          {unit ? `, ${unit}` : ""}
        </span>
        <span className="text-amber-800 dark:text-amber-200"> · read-only until {formatTime(view.expiresAt)}</span>
      </p>
      <div className="flex gap-2">
        <Button type="button" size="sm" variant="outline" className="h-8 gap-1.5 bg-transparent" onClick={() => setOpen(true)}>
          <Repeat className="size-4" /> Switch person
        </Button>
        <Button type="button" size="sm" className="h-8 gap-1.5" onClick={() => void stop()} disabled={stopping}>
          {stopping ? <Loader2 className="size-4 animate-spin" /> : <EyeOff className="size-4" />} Stop viewing
        </Button>
      </div>
      <ViewAsPicker open={open} onOpenChange={setOpen} currentId={currentUser.id} />
    </div>
  );
}
