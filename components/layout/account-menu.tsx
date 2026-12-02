"use client";

/**
 * The account menu (site restructure, Stage 3: the premium pass, December 2,
 * 2026). At the top right of every page: who is signed in, two-step
 * verification, Low data, Appearance, the welcome tour and Sign out, in one
 * place instead of scattered across the header and the side menu.
 */
import { useState } from "react";
import { useTheme } from "next-themes";
import { EyeOff, ImageOff, LogOut, Palette, ShieldCheck, Sparkles } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { TwoStepSettingsDialog } from "@/components/auth/two-step-settings-dialog";
import { openWelcomeTour } from "@/components/help/welcome-tour";
import { setLowData, useLowData } from "@/components/layout/low-data-toggle";
import { stopViewing } from "@/components/layout/view-as";
import { useUser } from "@/contexts/user-context";
import { logOut } from "@/app/actions/auth";
import { getRoleDisplayName } from "@/lib/auth";
import { welcomeTourFor } from "@/lib/help/welcome-tour";

const initials = (firstName?: string, lastName?: string) => `${firstName?.[0] ?? ""}${lastName?.[0] ?? ""}`.toUpperCase() || "?";

export function AccountMenu() {
  const { currentUser, isLoading } = useUser();
  const lowData = useLowData();
  const { theme, setTheme } = useTheme();
  const [twoStepOpen, setTwoStepOpen] = useState(false);

  if (isLoading || !currentUser) return <Skeleton className="size-8 rounded-full" />;

  const fullName = `${currentUser.firstName} ${currentUser.lastName}`;
  const unit = currentUser.department?.name ?? currentUser.school?.name ?? null;
  const viewing = Boolean(currentUser.viewAs);
  const admin = currentUser.role === "ADMIN" || currentUser.role === "SUPER_ADMIN";
  const hasTour = Boolean(welcomeTourFor(currentUser.role));

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="ghost" size="icon" className="size-8 rounded-full" aria-label={`Your account: ${fullName}`}>
            <Avatar className="size-8">
              <AvatarFallback className="bg-primary text-xs font-semibold text-primary-foreground">
                {initials(currentUser.firstName, currentUser.lastName)}
              </AvatarFallback>
            </Avatar>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" sideOffset={6} className="w-72">
          <DropdownMenuLabel className="font-normal">
            <div className="grid gap-0.5 text-sm leading-tight">
              <span className="truncate font-medium">{fullName}</span>
              <span className="truncate text-xs text-muted-foreground">{currentUser.email}</span>
              <span className="truncate text-xs text-muted-foreground">
                {getRoleDisplayName(currentUser.role)}
                {unit ? ` · ${unit}` : ""}
              </span>
            </div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {admin && !viewing && (
            <DropdownMenuItem onSelect={() => setTwoStepOpen(true)}>
              <ShieldCheck className="size-4" />
              Two-step verification
            </DropdownMenuItem>
          )}
          <DropdownMenuItem
            role="menuitemcheckbox"
            aria-checked={lowData}
            onSelect={(event) => {
              event.preventDefault();
              setLowData(!lowData);
            }}
          >
            <ImageOff className="size-4" />
            Low data: hide photos
            <DropdownMenuShortcut className="tracking-normal">{lowData ? "On" : "Off"}</DropdownMenuShortcut>
          </DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <Palette className="size-4" />
              Appearance
            </DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuRadioGroup value={theme ?? "system"} onValueChange={setTheme}>
                <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
                <DropdownMenuRadioItem value="system">Match this device</DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </DropdownMenuSubContent>
          </DropdownMenuSub>
          {hasTour && (
            <DropdownMenuItem onSelect={() => openWelcomeTour()}>
              <Sparkles className="size-4" />
              Show the welcome tour
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          {viewing && (
            <DropdownMenuItem onSelect={() => void stopViewing()}>
              <EyeOff className="size-4" />
              Stop viewing as {currentUser.firstName}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => void logOut()} className="text-destructive focus:text-destructive">
            <LogOut className="size-4" />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {admin && !viewing && <TwoStepSettingsDialog open={twoStepOpen} onOpenChange={setTwoStepOpen} email={currentUser.email} />}
    </>
  );
}
