"use client";

/**
 * Task K7: searches that found nothing, most asked first, so DAP can add
 * synonyms (words that mean the same). Nobody's name is kept with a search.
 */
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Check, Loader2, Plus, X } from "lucide-react";
import { useUser } from "@/contexts/user-context";
import { PageHeader } from "@/components/shared/page-header";
import { PwaSwitchCard } from "@/components/pwa/pwa-switch-card";
import { EmailGuardCard } from "@/components/email/email-guard-card";
import { TableCard } from "@/components/shared/table-toolbar";
import { ErrorState, TableSkeleton } from "@/components/shared/states";
import { DELETE_WORD, useConfirmDelete } from "@/components/shared/typed-delete-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDate } from "@/lib/dates/format";
import { TRY_AGAIN } from "@/lib/messages";

type Miss = { id: string; query: string; count: number; firstSeenAt: string; lastSeenAt: string; handledAt: string | null };
type Data = { misses: Miss[]; synonyms: { id: string; words: string[]; createdAt: string }[]; builtIn: string[][] };

export default function SearchMissesPage() {
  const router = useRouter();
  const { currentUser, isLoading: userLoading } = useUser();
  // Site restructure, Stage 2 (December 2, 2026): site settings are the Super Administrator's.
  const allowed = currentUser?.role === "SUPER_ADMIN";
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [showHandled, setShowHandled] = useState(false);
  const [adding, setAdding] = useState<{ missId: string | null; words: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const { confirmDelete, dialog } = useConfirmDelete();

  useEffect(() => {
    if (!userLoading && currentUser && !allowed) router.push("/dashboard");
  }, [userLoading, currentUser, allowed, router]);

  const load = useCallback(async () => {
    const res = await fetch(`/api/search/misses${showHandled ? "?handled=1" : ""}`).catch(() => null);
    if (!res?.ok) {
      setFailed(true);
      return;
    }
    setFailed(false);
    setData(await res.json());
  }, [showHandled]);
  useEffect(() => {
    if (!allowed) return;
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [allowed, load]);

  const send = async (url: string, init: RequestInit, failure: string) => {
    setBusy(true);
    try {
      const res = await fetch(url, { ...init, headers: { "Content-Type": "application/json" } });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(failure, { description: body.error ?? TRY_AGAIN });
        return false;
      }
      return true;
    } finally {
      setBusy(false);
    }
  };

  const mark = async (miss: Miss, handled: boolean) => {
    if (await send(`/api/search/misses/${miss.id}`, { method: "PATCH", body: JSON.stringify({ handled }) }, handled ? "Couldn't mark it" : "Couldn't reopen it")) {
      void load();
    }
  };

  const saveSynonyms = async () => {
    if (!adding) return;
    const words = adding.words.split(",").map((word) => word.trim()).filter(Boolean);
    if (await send("/api/search/synonyms", { method: "POST", body: JSON.stringify({ words, missId: adding.missId }) }, "Couldn't add the synonyms")) {
      toast.success(`A search for any of ${words.join(", ")} now finds the others.`);
      setAdding(null);
      void load();
    }
  };

  const removeGroup = async (group: { id: string; words: string[] }) => {
    const confirmed = await confirmDelete({
      title: `Remove the synonyms ${group.words.join(", ")}?`,
      description: "Searches for one of these words stop finding the others. You can add them again.",
      actionLabel: "Remove synonyms",
    });
    if (!confirmed) return;
    if (await send(`/api/search/synonyms/${group.id}`, { method: "DELETE", body: JSON.stringify({ confirm: DELETE_WORD }) }, "Couldn't remove them")) {
      void load();
    }
  };

  if (!allowed) return null;
  if (failed) return <ErrorState title="Couldn't load the failed searches." onRetry={() => void load()} />;
  if (!data) return <TableSkeleton columns={4} rows={6} />;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Site Settings"
        description="The installable app, and the searches people made that found nothing. Add words that mean the same so the next search finds it; nobody's name is kept with a search."
      />
      <PwaSwitchCard />
      {/* DAP, December 3, 2026: hold live email during the simulation. */}
      <EmailGuardCard />
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0">
          <div>
            <CardTitle className="text-base">Searches that found nothing ({data.misses.length})</CardTitle>
            <CardDescription>Email addresses and long numbers are never kept.</CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Switch id="show-handled" checked={showHandled} onCheckedChange={setShowHandled} />
            <Label htmlFor="show-handled" className="text-sm font-normal">
              Show ones dealt with
            </Label>
          </div>
        </CardHeader>
        <CardContent>
          {data.misses.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing waiting: every search found something.</p>
          ) : (
            <TableCard>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Searched for</TableHead>
                    <TableHead className="text-right">Times</TableHead>
                    <TableHead>Last</TableHead>
                    <TableHead className="text-right">What to do</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.misses.map((miss) => (
                    <TableRow key={miss.id} className={miss.handledAt ? "opacity-60" : ""}>
                      <TableCell className="font-medium">{miss.query}</TableCell>
                      <TableCell className="text-right">{miss.count}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">{formatDate(miss.lastSeenAt)}</TableCell>
                      <TableCell className="text-right">
                        {miss.handledAt ? (
                          <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void mark(miss, false)}>
                            Reopen
                          </Button>
                        ) : (
                          <span className="inline-flex gap-1">
                            <Button type="button" size="sm" variant="outline" onClick={() => setAdding({ missId: miss.id, words: `${miss.query}, ` })}>
                              <Plus className="size-4" /> Add synonyms
                            </Button>
                            <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void mark(miss, true)}>
                              <Check className="size-4" /> Nothing to add
                            </Button>
                          </span>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableCard>
          )}
        </CardContent>
      </Card>

      {adding && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Add words that mean the same</CardTitle>
            <CardDescription>Separate them with commas, for example: GNS, general studies, GST.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            <Label htmlFor="synonym-words">Words or phrases</Label>
            <Input id="synonym-words" value={adding.words} onChange={(event) => setAdding({ ...adding, words: event.target.value })} />
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                disabled={busy || adding.words.split(",").filter((word) => word.trim()).length < 2}
                onClick={() => void saveSynonyms()}
              >
                {busy && <Loader2 className="animate-spin" />} Add synonyms
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(null)}>
                Cancel
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-2 space-y-0">
          <div>
            <CardTitle className="text-base">Synonyms in use</CardTitle>
            <CardDescription>A search for any word in a group also finds the others.</CardDescription>
          </div>
          <Button type="button" size="sm" variant="outline" onClick={() => setAdding({ missId: null, words: "" })}>
            <Plus className="size-4" /> New group
          </Button>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {data.synonyms.map((group) => (
            <p key={group.id} className="flex items-center justify-between gap-2 rounded border p-2">
              <span>{group.words.join(", ")}</span>
              <Button type="button" size="sm" variant="ghost" aria-label={`Remove the synonyms ${group.words.join(", ")}`} onClick={() => void removeGroup(group)}>
                <X className="size-4" />
              </Button>
            </p>
          ))}
          {data.builtIn.map((group) => (
            <p key={group.join("|")} className="rounded border bg-muted/40 p-2 text-muted-foreground">
              {group.join(", ")} <span className="text-xs">(built in)</span>
            </p>
          ))}
        </CardContent>
      </Card>
      {dialog}
    </div>
  );
}
