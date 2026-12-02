"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { ShieldAlert } from "lucide-react";
import { useUser } from "@/contexts/user-context";
import { MasterCourseManager } from "@/components/forms/MasterCourseManager";
import { PageHeader } from "@/components/shared/page-header";
import { WorkspaceTabs } from "@/components/navigation/section-tabs";
import { EmptyState, TableSkeleton } from "@/components/shared/states";

export default function MasterCoursesPage() {
  const { currentUser, isLoading } = useUser();
  const router = useRouter();

  useEffect(() => {
    if (!isLoading && !currentUser) router.push("/");
  }, [currentUser, isLoading, router]);

  if (isLoading) return <TableSkeleton columns={5} />;

  // Academic Planning's alone since December 2, 2026: Heads and Deans keep
  // their own courses on Courses we own.
  const canAccess = currentUser?.role === "ADMIN" || currentUser?.role === "SUPER_ADMIN";

  if (!canAccess) {
    return (
      <EmptyState
        icon={ShieldAlert}
        title="You don't have access to this page"
        description="The Course Catalogue is Academic Planning's. To change a course in your programme, use Course Structure in your draft, or Courses We Own; for anything else, use Ask DAP."
        className="mt-8"
      />
    );
  }

  return (
    <div>
      <WorkspaceTabs area="catalogue" />
      <PageHeader
        title="Course Catalogue"
        description="The central course catalogue. University-wide GST courses are automatically preloaded into programme submissions, and their hosting departments can maintain the shared learning details."
      />
      <MasterCourseManager departmentId={currentUser?.departmentId || undefined} />
    </div>
  );
}
