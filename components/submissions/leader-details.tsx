"use client";

/**
 * Tasks E4 and Q4: the Dean's or Head of Department's title and full name,
 * kept once on the school or department and printed under their photo on
 * every programme there. DAP, December 3, 2026: the title is chosen from a
 * list, and the appointment is Substantive or Acting ("Acting Dean" prints
 * under the name). The name saves when you leave its box; the lists save when
 * you choose.
 */
import { useState } from "react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  LEADER_CAPACITIES,
  LEADER_ROLE_LABEL,
  LEADER_TITLES,
  MAX_LEADER_NAME,
  type Leader,
  type LeaderCapacity,
  type LeaderRole,
  type Leaders,
  leaderName,
  leaderRoleLabel,
} from "@/lib/leaders";
import { TRY_AGAIN } from "@/lib/messages";

const FIELD_WORD = { title: "title", name: "name", capacity: "appointment" } as const;

export function LeaderDetails({
  submissionId,
  role,
  leader,
  place,
  canEdit,
  onSaved,
}: {
  submissionId: string;
  role: LeaderRole;
  leader: Leader;
  /** "School of Computing" or "Department of Economics": where the record is kept. */
  place: string;
  canEdit: boolean;
  onSaved: (leaders: Leaders) => void;
}) {
  // The page remounts this (key) when the saved record changes.
  const [title, setTitle] = useState(leader.title ?? "");
  const [name, setName] = useState(leader.name ?? "");
  const [capacity, setCapacity] = useState<LeaderCapacity>(leader.capacity);

  const save = async (field: keyof typeof FIELD_WORD, value: string) => {
    if ((leader[field] ?? "") === value.trim()) return;
    const res = await fetch(`/api/submissions/${submissionId}/leaders`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role, [field]: value }),
    }).catch(() => null);
    const body = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok) {
      toast.error(`Couldn't save the ${LEADER_ROLE_LABEL[role]}'s ${FIELD_WORD[field]}`, { description: body.error ?? TRY_AGAIN });
      return;
    }
    onSaved(body.leaders);
    toast.success(`Saved for every programme in ${place}`);
  };

  const printed = leaderName({ title: title || null, name: name || null });
  const office = leaderRoleLabel(role, { capacity });
  return (
    <div className="space-y-2">
      {canEdit ? (
        <div className="grid gap-2 sm:grid-cols-[8rem_1fr_10rem]">
          <div className="space-y-1">
            <Label htmlFor={`${submissionId}-${role}-title`} className="text-xs">
              Title
            </Label>
            <Select
              value={title || undefined}
              onValueChange={(value) => {
                setTitle(value);
                void save("title", value);
              }}
            >
              <SelectTrigger id={`${submissionId}-${role}-title`} aria-label={`${LEADER_ROLE_LABEL[role]}'s title`}>
                <SelectValue placeholder="Choose" />
              </SelectTrigger>
              <SelectContent>
                {LEADER_TITLES.map((item) => (
                  <SelectItem key={item} value={item}>
                    {item}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${submissionId}-${role}-name`} className="text-xs">
              Full name
            </Label>
            <Input
              id={`${submissionId}-${role}-name`}
              value={name}
              maxLength={MAX_LEADER_NAME}
              placeholder="As it should print in the bulletin"
              onChange={(event) => setName(event.target.value)}
              onBlur={() => void save("name", name)}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor={`${submissionId}-${role}-capacity`} className="text-xs">
              Appointment
            </Label>
            <Select
              value={capacity}
              onValueChange={(value) => {
                setCapacity(value as LeaderCapacity);
                void save("capacity", value);
              }}
            >
              <SelectTrigger id={`${submissionId}-${role}-capacity`} aria-label={`${LEADER_ROLE_LABEL[role]}'s appointment`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LEADER_CAPACITIES.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {printed ? (
          <>
            Printed under the photo: <span className="font-medium text-foreground">{printed}</span>, {office}.{" "}
          </>
        ) : (
          `Add the ${LEADER_ROLE_LABEL[role]}'s title and full name; they print under the photo. `
        )}
        Kept once for every programme in {place}
        {canEdit ? "." : `; only the ${LEADER_ROLE_LABEL[role]} of ${place}, Academic Planning or the Super Administrator can change it.`}
      </p>
    </div>
  );
}
