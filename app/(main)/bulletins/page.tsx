"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { useUser } from "@/contexts/user-context";
import { BulletinGenerator } from "@/components/forms/bulletin-generator";
import { PageHeader } from "@/components/shared/page-header";
import { CardGridSkeleton, EmptyState } from "@/components/shared/states";

export default function BulletinsPage() {
  const { currentUser, isLoading } = useUser();
  const router = useRouter();

  useEffect(() => {
    if (!isLoading && !currentUser) router.push("/");
  }, [currentUser, isLoading, router]);

  if (isLoading) return <CardGridSkeleton count={3} />;

  // DAP, December 2, 2026: Heads generate their programmes and department too.
  const canAccess =
    currentUser?.role === "ADMIN" ||
    currentUser?.role === "SUPER_ADMIN" ||
    currentUser?.role === "DEAN" ||
    currentUser?.role === "HOD";

  if (!canAccess) {
    return (
      <EmptyState
        icon={ShieldAlert}
        title="You don't have access to this page"
        description="Heads of Department, Deans and Academic Planning generate copies of the curriculum."
        className="mt-8"
      />
    );
  }

  return (
    <div>
      <PageHeader
        className="print:hidden"
        title="Bulletins and copies"
        description="Generate the curriculum at your level, as Word or PDF. Copies carry a DRAFT mark on every page unless the Super Administrator makes or authorises an official copy."
      />
      <BulletinGenerator />
    </div>
  );
}
