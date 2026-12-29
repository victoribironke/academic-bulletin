"use client";

/**
 * The draft Academic Policy 2027-2031 on the New policy tab (DAP, December 2,
 * 2026; lib/policy/draft.ts). The Super Administrator writes it section by
 * section (or from a whole markdown file); Academic Planning reads it
 * throughout; Heads and Deans read it, comment on any section and suggest
 * changes from the midpoint of drafting.
 */
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { FilePlus2, FileUp, Loader2, MessageSquare, PencilLine, Plus, Search, Trash2 } from "lucide-react";
import { PolicyBlocks } from "@/components/policy/policy-text";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState } from "@/components/shared/states";
import { useConfirmDelete } from "@/components/shared/typed-delete-dialog";
import { parseBlocks } from "@/lib/policy/markdown";
import { formatDate, formatDateWithDay } from "@/lib/dates/format";
import { cn } from "@/lib/utils";
import type { CommentView, DraftView } from "@/lib/policy/draft";

type Section = NonNullable<DraftView["draft"]>["sections"][number];

async function post(url: string, method: string, body: unknown, failure: string): Promise<boolean> {
  const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  if (res?.ok) return true;
  const data = (await res?.json().catch(() => ({}))) as { error?: string } | undefined;
  toast.error(failure, { description: data?.error ?? "Check your connection and try again." });
  return false;
}

const saveDraft = (body: Record<string, unknown>) => post("/api/policy/draft", "POST", body, "Couldn't save the draft");

export function PolicyDraftPanel({
  view,
  canSuggest,
  onSuggest,
  onChanged,
}: {
  view: DraftView;
  canSuggest: boolean;
  onSuggest: (sectionId: string) => void;
  onChanged: () => void;
}) {
  const { access, draft, window, comments } = view;
  const [search, setSearch] = useState("");
  const [onlyCommented, setOnlyCommented] = useState(false);
  const [editing, setEditing] = useState<{ mode: "edit" | "add"; section: Section | null } | null>(null);
  const [commenting, setCommenting] = useState<Section | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  // Q7: removing a section asks for DELETE first.
  const { confirmDelete, dialog: deleteDialog } = useConfirmDelete();

  const bySection = useMemo(() => {
    const map = new Map<string, CommentView[]>();
    for (const comment of comments) map.set(comment.sectionId, [...(map.get(comment.sectionId) ?? []), comment]);
    return map;
  }, [comments]);
  const shown = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (draft?.sections ?? []).filter(
      (section) =>
        (!onlyCommented || bySection.has(section.id)) &&
        (!term || section.title.toLowerCase().includes(term) || section.body.toLowerCase().includes(term)),
    );
  }, [draft, search, onlyCommented, bySection]);

  const uploadFile = async (file: File) => {
    const content = await file.text();
    setBusy(true);
    try {
      if (await saveDraft({ action: "REPLACE_ALL", content, note: `From ${file.name}.` })) {
        toast.success("The draft is replaced with the file");
        onChanged();
      }
    } finally {
      setBusy(false);
    }
  };
  const fileButton = access.edit && (
    <>
      <input
        ref={fileInput}
        type="file"
        accept=".md,.markdown,.txt,text/markdown,text/plain"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void uploadFile(file);
        }}
      />
      <Button type="button" size="sm" variant="outline" className="gap-1.5" disabled={busy} onClick={() => fileInput.current?.click()}>
        <FileUp className="size-4" /> {draft ? "Replace with a file" : "Upload a markdown file"}
      </Button>
    </>
  );

  if (!access.read) {
    return (
      <EmptyState
        icon={MessageSquare}
        title="The draft policy isn't open yet"
        description={`The Super Administrator is drafting the Academic Policy 2027-2031. It opens for your comments and suggestions on ${formatDateWithDay(window.opens)}, until ${formatDateWithDay(window.closes)}.`}
      />
    );
  }

  if (!draft) {
    return access.edit ? (
      <div className="space-y-3 rounded-lg border bg-card p-4">
        <p className="text-sm font-medium">Begin the draft Academic Policy 2027-2031</p>
        <p className="text-sm text-muted-foreground">
          Start from the current policy and change it section by section, or upload the whole draft as a markdown file (with
          &quot;#&quot; and &quot;##&quot; headings). Heads and Deans read it, comment and suggest from {formatDateWithDay(window.opens)} to{" "}
          {formatDateWithDay(window.closes)}; Academic Planning reads it throughout.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            size="sm"
            className="gap-1.5"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                if (await saveDraft({ action: "START_FROM_CURRENT" })) {
                  toast.success("The draft begins from the current policy");
                  onChanged();
                }
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : <PencilLine className="size-4" />} Start from the current policy
          </Button>
          {fileButton}
        </div>
      </div>
    ) : (
      <EmptyState title="The draft hasn't begun yet" description="The Super Administrator's draft of the Academic Policy 2027-2031 appears here once it begins." />
    );
  }

  return (
    <div className="space-y-3">
      <div className="space-y-2 rounded-lg border bg-card p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="font-medium">{draft.title}</p>
            <p className="text-xs text-muted-foreground">
              Saved {formatDate(draft.savedAt)}
              {draft.savedBy ? ` by ${draft.savedBy}` : ""} · {draft.sections.length} sections · {draft.revisions} revision
              {draft.revisions === 1 ? "" : "s"} · {comments.length} comment{comments.length === 1 ? "" : "s"}
            </p>
          </div>
          {access.edit && (
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={() => setEditing({ mode: "add", section: null })}>
                <Plus className="size-4" /> Add a section at the end
              </Button>
              {fileButton}
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-muted-foreground" aria-hidden="true" />
            <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search the draft" className="pl-8" aria-label="Search the draft" />
          </div>
          <Button type="button" size="sm" variant={onlyCommented ? "secondary" : "ghost"} onClick={() => setOnlyCommented((value) => !value)}>
            {onlyCommented ? "Show every section" : "Only sections with comments"}
          </Button>
        </div>
      </div>

      {shown.length === 0 ? (
        <EmptyState title="No sections match" description="Try another search, or show every section." />
      ) : (
        <article className="space-y-5 rounded-lg border bg-card p-4 text-sm sm:p-6">
          {shown.map((section) => {
            const sectionComments = bySection.get(section.id) ?? [];
            return (
              <section key={section.id} id={`draft-${section.id}`} className="space-y-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h3 className={cn("font-semibold", section.level === 1 ? "border-b pb-1 text-base" : "text-sm")}>
                    {section.title}
                    {sectionComments.length > 0 && (
                      <Badge variant="outline" className="ml-2 align-middle">
                        {sectionComments.length} comment{sectionComments.length === 1 ? "" : "s"}
                      </Badge>
                    )}
                  </h3>
                  <div className="flex flex-wrap gap-1">
                    {access.comment && (
                      <Button type="button" size="sm" variant="ghost" className="h-7 gap-1 px-2" onClick={() => setCommenting(section)}>
                        <MessageSquare className="size-3.5" /> Comment
                      </Button>
                    )}
                    {canSuggest && (
                      <Button type="button" size="sm" variant="ghost" className="h-7 gap-1 px-2" onClick={() => onSuggest(section.id)}>
                        <FilePlus2 className="size-3.5" /> Suggest a change
                      </Button>
                    )}
                    {access.edit && (
                      <>
                        <Button type="button" size="sm" variant="ghost" className="h-7 gap-1 px-2" onClick={() => setEditing({ mode: "edit", section })}>
                          <PencilLine className="size-3.5" /> Edit
                        </Button>
                        <Button type="button" size="sm" variant="ghost" className="h-7 gap-1 px-2" onClick={() => setEditing({ mode: "add", section })}>
                          <Plus className="size-3.5" /> Add after
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 gap-1 px-2 text-destructive hover:text-destructive"
                          onClick={async () => {
                            const confirmed = await confirmDelete({
                              title: `Remove "${section.title}" from the draft?`,
                              description:
                                "Its heading and text leave the draft; the sections under it stay. Its comments stay on the record, and the revision before this one keeps the text.",
                              actionLabel: "Remove section",
                            });
                            if (!confirmed) return;
                            if (await saveDraft({ action: "REMOVE_SECTION", sectionId: section.id })) {
                              toast.success("Section removed");
                              onChanged();
                            }
                          }}
                        >
                          <Trash2 className="size-3.5" /> Remove
                        </Button>
                      </>
                    )}
                  </div>
                </div>
                {section.body ? <PolicyBlocks blocks={parseBlocks(section.body)} /> : <p className="text-muted-foreground">No text yet.</p>}
                {sectionComments.length > 0 && (
                  <ol className="space-y-2 border-l-2 pl-3">
                    {sectionComments.map((comment) => (
                      <CommentItem key={comment.id} comment={comment} onChanged={onChanged} />
                    ))}
                  </ol>
                )}
              </section>
            );
          })}
        </article>
      )}

      {editing && <SectionDialog editing={editing} onClose={() => setEditing(null)} onSaved={onChanged} />}
      {deleteDialog}
      {commenting && <CommentDialog section={commenting} onClose={() => setCommenting(null)} onSaved={onChanged} />}
    </div>
  );
}


function CommentItem({ comment, onChanged }: { comment: CommentView; onChanged: () => void }) {
  const [replying, setReplying] = useState(false);
  const [reply, setReply] = useState(comment.reply?.text ?? "");
  const [busy, setBusy] = useState(false);
  return (
    <li className="space-y-1 rounded-md bg-muted/40 p-2">
      <p className="text-xs text-muted-foreground">
        {comment.author}
        {comment.from ? `, ${comment.from}` : ""} · {formatDate(comment.createdAt)}
      </p>
      <p className="whitespace-pre-line">{comment.body}</p>
      {comment.reply && !replying && (
        <p className="whitespace-pre-line rounded border-l-2 border-primary/50 bg-background p-2 text-sm">
          <span className="font-medium">Reply{comment.reply.by ? ` from ${comment.reply.by}` : ""}:</span> {comment.reply.text}
        </p>
      )}
      {replying ? (
        <div className="space-y-2">
          <Textarea value={reply} onChange={(event) => setReply(event.target.value)} aria-label="Your reply" maxLength={4000} />
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              disabled={busy || reply.trim().length < 2}
              onClick={async () => {
                setBusy(true);
                try {
                  if (await post(`/api/policy/comments/${comment.id}`, "PATCH", { reply }, "Couldn't save the reply")) {
                    setReplying(false);
                    onChanged();
                  }
                } finally {
                  setBusy(false);
                }
              }}
            >
              Save the reply
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setReplying(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex gap-1">
          {comment.can.reply && (
            <Button type="button" size="sm" variant="ghost" className="h-7 px-2" onClick={() => setReplying(true)}>
              {comment.reply ? "Change the reply" : "Reply"}
            </Button>
          )}
          {comment.can.remove && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2"
              onClick={async () => {
                if (await post(`/api/policy/comments/${comment.id}`, "DELETE", {}, "Couldn't take the comment back")) onChanged();
              }}
            >
              Take back
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

function CommentDialog({ section, onClose, onSaved }: { section: Section; onClose: () => void; onSaved: () => void }) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Comment on &quot;{section.title}&quot;</DialogTitle>
          <DialogDescription>
            Your Dean, Academic Planning and the Super Administrator see it. To propose new wording, use Suggest a change instead.
          </DialogDescription>
        </DialogHeader>
        <Textarea value={body} onChange={(event) => setBody(event.target.value)} rows={6} maxLength={4000} aria-label="Your comment" />
        <p className="text-xs text-muted-foreground">{body.trim().length} of at least 10 characters</p>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={busy || body.trim().length < 10}
            onClick={async () => {
              setBusy(true);
              try {
                if (await post("/api/policy/comments", "POST", { sectionId: section.id, body }, "Couldn't save the comment")) {
                  toast.success("Comment saved");
                  onSaved();
                  onClose();
                }
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy && <Loader2 className="mr-2 size-4 animate-spin" />} Save the comment
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SectionDialog({
  editing,
  onClose,
  onSaved,
}: {
  editing: { mode: "edit" | "add"; section: Section | null };
  onClose: () => void;
  onSaved: () => void;
}) {
  const isEdit = editing.mode === "edit" && editing.section;
  const [title, setTitle] = useState(isEdit ? editing.section!.title : "");
  const [body, setBody] = useState(isEdit ? editing.section!.body : "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] sm:max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {isEdit ? `Edit "${editing.section!.title}"` : editing.section ? `Add a section after "${editing.section.title}"` : "Add a section at the end"}
          </DialogTitle>
          <DialogDescription>
            Markdown: a blank line between paragraphs, &quot;- &quot; for a list, **bold**. Each save is a revision, kept with who saved it.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor="draft-section-title">Title</Label>
          <Input id="draft-section-title" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={200} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="draft-section-body">Text</Label>
          <Textarea id="draft-section-body" value={body} onChange={(event) => setBody(event.target.value)} rows={16} className="font-mono text-xs" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="draft-section-note">What changed (optional)</Label>
          <Input id="draft-section-note" value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} />
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={busy || title.trim().length < 2}
            onClick={async () => {
              setBusy(true);
              try {
                const ok = await saveDraft(
                  isEdit
                    ? { action: "EDIT_SECTION", sectionId: editing.section!.id, title, body, note }
                    : { action: "ADD_SECTION", afterId: editing.section?.id ?? null, title, body, note },
                );
                if (ok) {
                  toast.success(isEdit ? "Section saved" : "Section added");
                  onSaved();
                  onClose();
                }
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy && <Loader2 className="mr-2 size-4 animate-spin" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
