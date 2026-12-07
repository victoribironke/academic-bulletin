"use client";
import { COURSE_STATUS_LABELS, courseTypeLabel } from "@/lib/plain-words";
import { STATUS_LABELS } from "@/lib/submissions/phases";
import type { CourseStatus, SubmissionStatus } from "@prisma/client";

import React, { useState, useEffect, useCallback, useRef, useMemo } from "react";
import { DynamicTable, Column } from "./dynamic-table";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Loader2, BookOpen, Import, History, Upload, Lock } from "lucide-react";
import { GENERAL_EDUCATION_LABEL } from "@/lib/courses/general-education";
import { ColumnToggleMenu, type ToggleColumn, useColumnPreferences } from "@/components/shared/column-toggle";
import {
  MAX_COURSE_UNITS,
  MIN_COURSE_UNITS,
  courseSemesterShortLabel,
  parseCourseSemester,
} from "@/lib/courses/course-rules";
import { courseRefusalLine, courseRowPrint } from "@/lib/courses/course-row-save";

/** How the semester picker shows a sessional course with no semester. */
const SESSIONAL_VALUE = "S";
import { toast } from "sonner";
import { BulkImportDialog } from "@/components/imports/bulk-import-dialog";
import { DELETE_WORD, useConfirmDelete } from "@/components/shared/typed-delete-dialog";
import { useUser } from "@/contexts/user-context";
import { CourseListConfirmation } from "@/components/forms/course-list-confirmation";
import { OptionFamilyNotice, announceOptionsChanged, type OptionFamilySummary } from "@/components/courses/option-family-notice";
import { ElectiveGroupsPanel, type ElectiveGroupView } from "@/components/courses/elective-groups-panel";
import { SpecialisationsPanel, type SpecialisationView } from "@/components/courses/specialisations-panel";
import { specialisationPaths } from "@/lib/courses/specialisations";
import { CreditSummaryTable } from "@/components/courses/credit-summary-table";
import { NationalShareCard } from "@/components/courses/national-share-card";
import { isOrdinaryCourseNamedSiwes } from "@/lib/checks/national-share";
import { SaveStatus, type SaveState } from "@/components/shared/save-status";
import { offerUndo } from "@/lib/undo-toast";
import { creditSummary, hoursHint, unitsFromHours } from "@/lib/courses/credit-summary";
import { deleteNeedsReason } from "@/lib/delete-reason";
import { TableToolbar } from "@/components/shared/table-toolbar";
import { TablePagination, usePageSize } from "@/components/shared/table-pagination";
import { useDebouncedValue } from "@/hooks/use-debounced-value";
import type { PageResult } from "@/lib/pagination";
import {
  COURSE_TEMPLATE_COLUMNS,
  COURSE_TEMPLATE_EXAMPLES,
  courseDuplicateKeys,
  validateCourseImportRows,
  type CourseImportData,
} from "@/lib/imports/courses";
import {
  courseFromPreviousBulletin,
  courseFromRegistry,
} from "@/lib/courses/import";

// Updated Course interface - removed lecturerId, added prerequisites
// interface Course {
//   [key: string]: unknown;
//   id?: string;
//   code: string;
//   title: string;
//   units: number;
//   status: "CORE" | "ELECTIVE";
//   semester: number;
//   level: number;
//   prerequisites: string; // Text field for prerequisites
//   masterCourseId?: string;
//   isNew?: boolean;
// }

// Master course from registry
interface MasterCourse {
  id: string;
  code: string;
  title: string;
  units: number;
  type: string;
  level: number;
  semester: number | null;
  ownership: string;
  ownerDepartment?: { code: string; name: string };
  ownerSchool?: { code: string; name: string };
  description?: string;
  learningOutcomes?: string[];
  courseContent?: string;
  labWork?: string;
  entrepreneurialAspect?: string;
  /** B5: offered at Babcock, not only in the national curriculum. */
  offered?: boolean;
}

interface PreviousSubmission {
  id: string;
  title: string;
  status: string;
  createdAt: string;
  cycle: { id: string; name: string } | null;
  _count: { courses: number };
}

interface PreviousCourse {
  id: string;
  code: string;
  title: string;
  units: number;
  status: "CORE" | "ELECTIVE";
  semester: number | null;
  level: number;
  prerequisites?: string;
  description?: {
    learningOutcomes?: string[];
    courseContent?: string;
    labWork?: string;
    entrepreneurialAspect?: string;
  };
}

interface CourseTableProps {
  submissionId: string;
  departmentId: string;
  programmeDuration?: number;
  disabled?: boolean;
  onValidationChange?: (isValid: boolean, errors: string[]) => void;
}

// Add mandatory property to Course interface
interface Course {
  [key: string]: unknown;
  id?: string;
  code: string;
  title: string;
  units: number;
  status: "CORE" | "ELECTIVE";
  /** 1, 2, or "S" in the table for a sessional course with no semester (B13). */
  semester: number | string | null;
  level: number;
  prerequisites: string;
  masterCourseId?: string;
  isNew?: boolean;
  isMandatory?: boolean; // New flag for locking
  importedDescription?: PreviousCourse["description"];
  /** W2: contact hours a semester (empty until entered). */
  lectureHours?: number | null;
  practicalHours?: number | null;
  /** W3: the elective group, or NO_GROUP in the table. */
  electiveGroupId?: string | null;
  /** DAP, December 3, 2026: the specialisation, or COMMON in the table. */
  specialisationId?: string | null;
  isGeneralEducation?: boolean;
  /** W4: taught by another department (a non-departmental credit). */
  ownedElsewhere?: boolean;
}

/** The "Elective group" column's "no group" choice (a select item can't be empty). */
const NO_GROUP = "none";
/** The "Specialisation" column's "common to the programme" choice. */
const COMMON = "common";
const specialisationOf = (course: { specialisationId?: string | null }) =>
  course.specialisationId && course.specialisationId !== COMMON ? course.specialisationId : null;

// DAP, December 2, 2026: the columns a person may hide (code and title always show).
const COURSE_TABLE_COLUMNS: ToggleColumn[] = [
  { key: "code", label: "Course Code", required: true },
  { key: "title", label: "Course Title", required: true },
  { key: "status", label: "Status" },
  { key: "semester", label: "Semester" },
  { key: "units", label: "Units" },
  { key: "lectureHours", label: "Lecture hrs" },
  { key: "practicalHours", label: "Practical hrs" },
  { key: "electiveGroupId", label: "Elective group" },
  { key: "specialisationId", label: "Specialisation" },
  { key: "prerequisites", label: "Prerequisites" },
];

export function CourseTable({
  submissionId,
  departmentId,
  programmeDuration = 4,
  disabled = false,
  onValidationChange,
}: CourseTableProps) {
  const LEVELS = useMemo(() => Array.from({ length: programmeDuration }, (_, i) => (i + 1) * 100), [programmeDuration]);

  const [coursesByLevel, setCoursesByLevel] = useState<Record<number, Course[]>>(() => {
    const initial: Record<number, Course[]> = {};
    LEVELS.forEach(level => initial[level] = []);
    return initial;
  });
  const [originalCourseIds, setOriginalCourseIds] = useState<Set<string>>(
    new Set(),
  );
  const [isLoading, setIsLoading] = useState(true);
  const [, setIsSaving] = useState(false);
  const [activeLevel, setActiveLevel] = useState("100");
  const columnPreferences = useColumnPreferences("course-structure", COURSE_TABLE_COLUMNS);
  // G3 and U2: where the saving stands.
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  // W3: the draft's named elective groups.
  const [electiveGroups, setElectiveGroups] = useState<ElectiveGroupView[]>([]);
  const loadElectiveGroups = useCallback(async () => {
    const res = await fetch(`/api/submissions/${submissionId}/elective-groups`).catch(() => null);
    if (res?.ok) setElectiveGroups(((await res.json()) as { groups: ElectiveGroupView[] }).groups);
  }, [submissionId]);
  useEffect(() => {
    const timeoutId = window.setTimeout(() => void loadElectiveGroups(), 0);
    return () => window.clearTimeout(timeoutId);
  }, [loadElectiveGroups]);
  // DAP, December 3, 2026: the programme's specialisations.
  const [specialisations, setSpecialisations] = useState<SpecialisationView[]>([]);
  const loadSpecialisations = useCallback(async () => {
    const res = await fetch(`/api/submissions/${submissionId}/specialisations`).catch(() => null);
    if (res?.ok) setSpecialisations(((await res.json()) as { specialisations: SpecialisationView[] }).specialisations);
  }, [submissionId]);
  useEffect(() => {
    const timeoutId = window.setTimeout(() => void loadSpecialisations(), 0);
    return () => window.clearTimeout(timeoutId);
  }, [loadSpecialisations]);

  // Import from registry state
  const [importDialogOpen, setImportDialogOpen] = useState(false);
  const [masterCourses, setMasterCourses] = useState<MasterCourse[]>([]);
  // Selected Catalogue courses, kept across pages and searches.
  const [selectedMasterCourses, setSelectedMasterCourses] = useState<
    Map<string, MasterCourse>
  >(new Map());
  const [isLoadingMasterCourses, setIsLoadingMasterCourses] = useState(false);
  const [registrySearch, setRegistrySearch] = useState("");
  const [registryLevel, setRegistryLevel] = useState("all");
  // B5: the picker shows the courses Babcock offers; the national curriculum
  // is one switch away.
  const [includeNational, setIncludeNational] = useState(false);
  const [registryPage, setRegistryPage] = useState(1);
  // DAP, December 3, 2026: rows per page in the picker (the server sends up to 100).
  const [savedPickerSize, setPickerSize] = usePageSize("course-picker");
  const pickerSize = Math.min(savedPickerSize, 100);
  const [registryTotal, setRegistryTotal] = useState(0);
  const debouncedRegistrySearch = useDebouncedValue(registrySearch.trim(), 300);
  const [allMasterCourses, setAllMasterCourses] = useState<MasterCourse[]>([]);
  const [bulkImportOpen, setBulkImportOpen] = useState(false);

  // Import from previous bulletin state
  const [bulletinDialogOpen, setBulletinDialogOpen] = useState(false);
  const [previousSubmissions, setPreviousSubmissions] = useState<PreviousSubmission[]>([]);
  const [selectedSourceId, setSelectedSourceId] = useState<string>("");
  const [previousCourses, setPreviousCourses] = useState<PreviousCourse[]>([]);
  const [selectedPrevCourses, setSelectedPrevCourses] = useState<Set<string>>(new Set());
  const [isLoadingPrevious, setIsLoadingPrevious] = useState(false);

  // Autosave state
  const [isDirty, setIsDirty] = useState(false);
  // Q7: removing a saved course row asks for DELETE first, and for a reason
  // when the draft belongs to another unit (Appendix D).
  const { confirmDelete, dialog: deleteDialog } = useConfirmDelete();
  const { currentUser } = useUser();
  const askReason = currentUser ? deleteNeedsReason(currentUser, departmentId) : false;
  // Reasons given since the last save, sent with the deletes.
  const deleteReasons = useRef<string[]>([]);
  // Each saved row as last loaded or saved: a save sends only the rows that changed.
  const savedPrints = useRef<Map<string, string>>(new Map());
  const noteReason = (reason: string) => {
    deleteReasons.current.push(reason);
  };
  const isSaved = (course: Course) => Boolean(course.id) && !course.isNew;
  // W18: a B.Agric. option shares its lower levels with the other options.
  const [optionFamily, setOptionFamily] = useState<OptionFamilySummary | null>(null);
  const alsoInOptions = (courses: Course[]) =>
    optionFamily && courses.some((course) => isSaved(course) && course.level <= optionFamily.sharedUpToLevel)
      ? ` At ${optionFamily.sharedLevels} it's deleted from the ${optionFamily.others.join(" and ")} drafts too.`
      : "";
  const confirmRemoveCourse = (course: Course) =>
    !isSaved(course)
      ? Promise.resolve(true)
      : confirmDelete({
          title: `Delete ${course.code || "this course"} from this programme's course structure?`,
          description:
            "Its course description and learning outcomes go with it. It goes when the course structure next saves, and an administrator can restore it from the Archive." +
            alsoInOptions([course]),
          actionLabel: "Delete row",
          askReason,
          onReason: noteReason,
        });
  // Several ticked rows: one confirmation that lists them (Q7).
  const confirmRemoveCourses = (courses: Course[]) =>
    courses.length === 1
      ? confirmRemoveCourse(courses[0])
      : !courses.some(isSaved)
        ? Promise.resolve(true)
        : confirmDelete({
            title: `Delete ${courses.length} course rows?`,
            description:
              "Their course descriptions and learning outcomes go with them. They go when the course structure next saves, and an administrator can restore them from the Archive." +
              alsoInOptions(courses),
            items: courses.map((course) => [course.code, course.title].filter(Boolean).join(" ") || "A row with no code yet"),
            actionLabel: `Delete ${courses.length} rows`,
            askReason,
            onReason: noteReason,
          });
  const autoSaveTimerRef = useRef<NodeJS.Timeout | null>(null);
  const isSavingRef = useRef(false);

  const fetchData = useCallback(async () => {
    try {
      setIsLoading(true);

      const coursesRes = await fetch(
        `/api/courses?submissionId=${submissionId}`,
      );

      if (!coursesRes.ok) throw new Error("Failed to fetch courses");

      const courses = await coursesRes.json();

      const grouped: Record<number, Course[]> = {};
      LEVELS.forEach(level => grouped[level] = []);
      const ids = new Set<string>();
      courses.forEach((course: Course) => {
        if (grouped[course.level]) {
          // The semester picker shows a sessional course (no semester) as "S".
          grouped[course.level].push({
            ...course,
            semester: course.semester ?? SESSIONAL_VALUE,
            electiveGroupId: course.electiveGroupId ?? NO_GROUP,
            specialisationId: course.specialisationId ?? COMMON,
          });
        }
        if (course.id) {
          ids.add(course.id);
        }
      });

      setCoursesByLevel(grouped);
      setOriginalCourseIds(ids);
      savedPrints.current = new Map(
        courses
          .filter((course: Course) => course.id)
          .map((course: Course) => [course.id as string, courseRowPrint(course)]),
      );

      const allMasterRes = await fetch(
        `/api/master-courses?departmentId=${departmentId}&fields=summary`,
      );
      if (allMasterRes.ok) {
        setAllMasterCourses(await allMasterRes.json());
      }

    } catch (error) {
      console.error("Failed to fetch data:", error);
    } finally {
      setIsLoading(false);
    }
  }, [submissionId, departmentId, LEVELS]);

  useEffect(() => {
    if (!submissionId || !departmentId) return;
    const timeoutId = window.setTimeout(() => void fetchData(), 0);
    return () => window.clearTimeout(timeoutId);
  }, [submissionId, departmentId, fetchData]);

  // Validate courses - basic and uniqueness validation
  useEffect(() => {
    const errors: string[] = [];
    let hasIncompleteCourses = false;

    const seenCodes = new Set<string>();
    const seenTitles = new Set<string>();
    const duplicateCodes = new Set<string>();
    const duplicateTitles = new Set<string>();

    LEVELS.forEach((level) => {
      const courses = coursesByLevel[level] || [];
      courses.forEach((course) => {
        const code = course.code?.trim().toUpperCase();
        const title = course.title?.trim().toLowerCase();

        if (code && !course.title?.trim()) hasIncompleteCourses = true;

        if (code) {
          if (seenCodes.has(code)) duplicateCodes.add(code);
          seenCodes.add(code);
        }

        if (title) {
          if (seenTitles.has(title)) duplicateTitles.add(title);
          seenTitles.add(title);
        }
      });
    });

    if (hasIncompleteCourses) {
      errors.push("All courses must have both code and title");
    }

    if (duplicateCodes.size > 0) {
      errors.push(
        `Duplicate course codes found: ${Array.from(duplicateCodes).join(", ")}`,
      );
    }

    if (duplicateTitles.size > 0) {
      errors.push(
        `Duplicate course titles found. Each course must have a unique title.`,
      );
    }

    onValidationChange?.(errors.length === 0, errors);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coursesByLevel]);

  const createEmptyCourse = (level: number): Course => ({
    code: "",
    title: "",
    units: 2,
    status: "CORE",
    semester: 1,
    level,
    prerequisites: "",
    isNew: true,
  });

  // One page of the Course Catalogue picker at a time; search runs on the server.
  useEffect(() => {
    if (!importDialogOpen || !departmentId) return;
    const controller = new AbortController();
    const params = new URLSearchParams({
      discoverable: "true",
      departmentId,
      page: String(registryPage),
      pageSize: String(pickerSize),
    });
    if (debouncedRegistrySearch) params.set("q", debouncedRegistrySearch);
    if (registryLevel !== "all") params.set("level", registryLevel);
    params.set("offered", includeNational ? "first" : "only");
    params.set("submissionId", submissionId);

    fetch(`/api/master-courses?${params}`, { signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: PageResult<MasterCourse> | null) => {
        if (!data) return;
        setMasterCourses(data.items);
        setRegistryTotal(data.total);
      })
      .catch((error) => {
        if (error?.name !== "AbortError") console.error("Failed to fetch master courses:", error);
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoadingMasterCourses(false);
      });
    return () => controller.abort();
  }, [importDialogOpen, departmentId, submissionId, registryPage, pickerSize, debouncedRegistrySearch, registryLevel, includeNational]);

  // Open import dialog and load courses
  const openImportDialog = () => {
    setIsLoadingMasterCourses(true);
    setSelectedMasterCourses(new Map());
    setRegistrySearch("");
    setRegistryLevel("all");
    setRegistryPage(1);
    setImportDialogOpen(true);
  };

  // Toggle master course selection
  const toggleMasterCourseSelection = (course: MasterCourse) => {
    setSelectedMasterCourses((prev) => {
      const next = new Map(prev);
      if (next.has(course.id)) {
        next.delete(course.id);
      } else {
        next.set(course.id, course);
      }
      return next;
    });
  };

  // Import selected master courses
  const importSelectedCourses = () => {
    const selectedCourses = [...selectedMasterCourses.values()];

    // Get existing course codes to avoid duplicates
    const existingCodes = new Set<string>();
    LEVELS.forEach((level) => {
      (coursesByLevel[level] || []).forEach((c) => {
        existingCodes.add(c.code);
      });
    });

    // Add each selected course to the appropriate level
    const newCoursesByLevel = { ...coursesByLevel };

    selectedCourses.forEach((mc) => {
      // Skip if already exists
      if (existingCodes.has(mc.code)) return;

      const level = mc.level as 100 | 200 | 300 | 400 | 500 | 600;
      if (!newCoursesByLevel[level]) newCoursesByLevel[level] = [];

      const newCourse: Course = courseFromRegistry(mc);

      newCoursesByLevel[level] = [...newCoursesByLevel[level], newCourse];
    });

    setCoursesByLevel(newCoursesByLevel);
    setImportDialogOpen(false);
    setSelectedMasterCourses(new Map());
    setIsDirty(true);
  };

  const existingCourseCodes = useMemo(() => {
    const codes = new Set<string>();
    LEVELS.forEach((level) => {
      (coursesByLevel[level] || []).forEach((c) => codes.add(c.code));
    });
    return codes;
  }, [LEVELS, coursesByLevel]);
  const selectablePageCourses = masterCourses.filter(
    (mc) => !existingCourseCodes.has(mc.code),
  );
  const pageFullySelected =
    selectablePageCourses.length > 0 &&
    selectablePageCourses.every((mc) => selectedMasterCourses.has(mc.id));

  // Select or clear every course on the current page.
  const toggleSelectAll = () => {
    setSelectedMasterCourses((prev) => {
      const next = new Map(prev);
      selectablePageCourses.forEach((mc) => {
        if (pageFullySelected) next.delete(mc.id);
        else next.set(mc.id, mc);
      });
      return next;
    });
  };

  // Bulletin import functions
  const openBulletinDialog = async () => {
    setBulletinDialogOpen(true);
    setSelectedSourceId("");
    setPreviousCourses([]);
    setSelectedPrevCourses(new Set());
    setIsLoadingPrevious(true);
    try {
      const res = await fetch(`/api/submissions/${submissionId}/importable-courses`);
      if (res.ok) {
        setPreviousSubmissions(await res.json());
      }
    } catch (error) {
      console.error("Failed to fetch previous submissions:", error);
    } finally {
      setIsLoadingPrevious(false);
    }
  };

  const loadSourceCourses = async (sourceId: string) => {
    setSelectedSourceId(sourceId);
    setSelectedPrevCourses(new Set());
    if (!sourceId) {
      setPreviousCourses([]);
      return;
    }
    setIsLoadingPrevious(true);
    try {
      const res = await fetch(
        `/api/submissions/${submissionId}/importable-courses?sourceSubmissionId=${sourceId}`,
      );
      if (res.ok) {
        setPreviousCourses(await res.json());
      }
    } catch (error) {
      console.error("Failed to load source courses:", error);
    } finally {
      setIsLoadingPrevious(false);
    }
  };

  const togglePrevCourseSelection = (courseId: string) => {
    setSelectedPrevCourses((prev) => {
      const next = new Set(prev);
      if (next.has(courseId)) next.delete(courseId);
      else next.add(courseId);
      return next;
    });
  };

  const toggleSelectAllPrev = () => {
    const existingCodes = new Set<string>();
    LEVELS.forEach((level) => {
      (coursesByLevel[level] || []).forEach((c) => existingCodes.add(c.code));
    });
    const importable = previousCourses.filter((c) => !existingCodes.has(c.code));
    if (selectedPrevCourses.size === importable.length) {
      setSelectedPrevCourses(new Set());
    } else {
      setSelectedPrevCourses(new Set(importable.map((c) => c.id)));
    }
  };

  const importPreviousCourses = () => {
    const selected = previousCourses.filter((c) => selectedPrevCourses.has(c.id));

    const existingCodes = new Set<string>();
    LEVELS.forEach((level) => {
      (coursesByLevel[level] || []).forEach((c) => existingCodes.add(c.code));
    });

    const newCoursesByLevel = { ...coursesByLevel };

    selected.forEach((pc) => {
      if (existingCodes.has(pc.code)) return;

      const level = pc.level;
      if (!newCoursesByLevel[level]) newCoursesByLevel[level] = [];

      newCoursesByLevel[level] = [
        ...newCoursesByLevel[level],
        courseFromPreviousBulletin(pc),
      ];
    });

    setCoursesByLevel(newCoursesByLevel);
    setBulletinDialogOpen(false);
    setIsDirty(true);
    toast.success(`Imported ${selected.filter((c) => !existingCodes.has(c.code)).length} courses`);
  };

  // Build columns - removed lecturer, added prerequisites
  const getColumns = (): Column<Course>[] => [
    {
      key: "code",
      header: "Course Code",
      type: "combobox",
      placeholder: "Search course code...",
      options: allMasterCourses.map((mc) => ({
        value: mc.code,
        label: mc.code,
      })),
      required: true,
      width: "150px",
    },
    {
      key: "title",
      header: "Course Title",
      type: "text",
      placeholder: "e.g., Introduction to computing sciences",
      required: true,
    },
    {
      key: "status",
      header: "Status",
      type: "select",
      options: [
        { value: "CORE", label: "Core (C)" },
        { value: "ELECTIVE", label: "Elective (E)" },
      ],
      required: true,
      width: "100px",
    },
    {
      key: "semester",
      header: "Semester",
      type: "select",
      options: [
        { value: "1", label: "1st" },
        { value: "2", label: "2nd" },
        { value: SESSIONAL_VALUE, label: "Sessional" },
      ],
      required: true,
      width: "110px",
    },
    {
      key: "units",
      header: "Units",
      type: "number",
      min: MIN_COURSE_UNITS,
      max: MAX_COURSE_UNITS,
      required: true,
      width: "70px",
    },
    {
      // W2: units = lecture hours / 15 + practical hours / 45.
      key: "lectureHours",
      header: "Lecture hrs",
      type: "number",
      min: 0,
      max: 600,
      optional: true,
      alwaysEditable: true,
      width: "80px",
    },
    {
      key: "practicalHours",
      header: "Practical hrs",
      type: "number",
      min: 0,
      max: 600,
      optional: true,
      alwaysEditable: true,
      width: "80px",
    },
    {
      // W3: an elective's named group.
      key: "electiveGroupId",
      header: "Elective group",
      type: "select",
      options: [
        { value: NO_GROUP, label: "None" },
        ...electiveGroups.map((group) => ({ value: group.id, label: group.name })),
      ],
      alwaysEditable: true,
      width: "150px",
    },
    // DAP, December 3, 2026: shown once the programme has specialisations.
    ...(specialisations.length > 0
      ? [
          {
            key: "specialisationId" as const,
            header: "Specialisation",
            type: "select" as const,
            options: [{ value: COMMON, label: "Common" }, ...specialisations.map((item) => ({ value: item.id, label: item.name }))],
            alwaysEditable: true,
            width: "170px",
          },
        ]
      : []),
    {
      key: "prerequisites",
      header: "Prerequisites",
      type: "text",
      placeholder: "e.g., COS 101, MTH 101",
      width: "200px",
    },
  ];

  const handleLevelChange = (level: number, courses: Course[]) => {
    setCoursesByLevel((prev) => ({ ...prev, [level]: courses }));
    setIsDirty(true);
  };

  // SIWES (DAP, December 1, 2026): a course moved out of the SIWES semester, from the 70/30 card.
  const moveCourse = (code: string, level: number, semester: 1 | 2) => {
    setCoursesByLevel((prev) => {
      const next = { ...prev };
      let moved: Course | null = null;
      for (const from of Object.keys(next).map(Number)) {
        const index = (next[from] ?? []).findIndex((course) => course.code === code);
        if (index >= 0) {
          moved = { ...next[from][index], level, semester };
          next[from] = next[from].filter((_, position) => position !== index);
          break;
        }
      }
      if (moved) next[level] = [...(next[level] ?? []), moved];
      return next;
    });
    setIsDirty(true);
  };

  const saveCourses = async (silent = false) => {
    if (isSavingRef.current) return;
    // U2: offline, the rows wait here and are sent when the connection returns.
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      setSaveState("offline");
      return;
    }
    isSavingRef.current = true;
    setSaveState("saving");
    if (!silent) setIsSaving(true);
    const errors: string[] = [];
    // W18: where a change was also made in the other B.Agric. options.
    const optionNotes = new Set<string>();
    // V15: titles the save tidied (acronyms, Roman numerals, a code typed inside).
    const fixedNotes = new Set<string>();
    // Track newly-created course IDs so we can patch local state without refetching
    const createdMap = new Map<string, { id: string; code: string; level: number }>();
    try {
      const currentCourseIds = new Set<string>();

      for (const level of LEVELS) {
        const courses = coursesByLevel[level] || [];

        for (const course of courses) {
          if (!course.code.trim() || !course.title.trim()) continue;

          if (course.id && !course.isNew) {
            currentCourseIds.add(course.id);
          }

          const courseData = {
            ...course,
            // 1, 2, or null for a sessional course (B13)
            semester: parseCourseSemester(course.semester) ?? null,
            electiveGroupId: course.electiveGroupId && course.electiveGroupId !== NO_GROUP ? course.electiveGroupId : null,
            specialisationId: specialisationOf(course),
            lectureHours: course.lectureHours ?? null,
            practicalHours: course.practicalHours ?? null,
            submissionId,
          };
          // Innovation and national links are saved from Course Details; a
          // structure save must never send the copy this table loaded.
          for (const key of ["innovationTypes", "innovationStatement", "nationalCode", "nationalLinkConfirmedAt", "nationalLinkConfirmedById"]) {
            delete (courseData as Record<string, unknown>)[key];
          }

          if (course.isNew || !course.id) {
            const match = allMasterCourses.find(
              (m) => m.code === course.code,
            );
            const masterCourseId = match?.id ?? undefined;

            const res = await fetch("/api/courses", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ...courseData, masterCourseId }),
            });
            if (!res.ok) {
              errors.push(await courseRefusalLine(res, course.code, true));
            } else {
              const created = await res.json();
              savedPrints.current.set(created.id, courseRowPrint({ ...courseData, masterCourseId }));
              if (created.optionsNote) optionNotes.add(created.optionsNote);
              if (created.fixedForYou) fixedNotes.add(created.fixedForYou);
              createdMap.set(course.code, { id: created.id, code: course.code, level });
              currentCourseIds.add(created.id);

              // W16: a Catalogue course already starts with its shared text.
              if (course.importedDescription && !created.description) {
                const descriptionRes = await fetch(
                  `/api/courses/${created.id}/description`,
                  {
                    method: "PUT",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({
                      learningOutcomes:
                        course.importedDescription.learningOutcomes || [],
                      courseContent:
                        course.importedDescription.courseContent || "",
                      labWork: course.importedDescription.labWork || "",
                      entrepreneurialAspect:
                        course.importedDescription.entrepreneurialAspect || "",
                    }),
                  },
                );
                // Another department writes this course's text (W16): not an error.
                const refusal = descriptionRes.ok
                  ? null
                  : await descriptionRes.json().catch(() => ({}));
                if (refusal && refusal.code !== "SHARED_COURSE_LOCKED") {
                  errors.push(
                    `Created ${course.code} but failed to import its details`,
                  );
                }
              }
            }
          } else if (course.isMandatory) {
            // W1: General Education rows are locked; nothing to save.
            continue;
          } else {
            // Unchanged since it was loaded or last saved: nothing to send.
            const print = courseRowPrint(courseData);
            if (savedPrints.current.get(course.id) === print) continue;
            const res = await fetch(`/api/courses/${course.id}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(courseData),
            });
            if (!res.ok) {
              errors.push(await courseRefusalLine(res, course.code, false));
            } else {
              savedPrints.current.set(course.id, print);
              const updated = await res.json().catch(() => ({}));
              if (updated.optionsNote) optionNotes.add(updated.optionsNote);
              if (updated.fixedForYou) fixedNotes.add(updated.fixedForYou);
            }
          }
        }
      }

      const removedIds = [...originalCourseIds].filter((originalId) => !currentCourseIds.has(originalId));
      if (removedIds.length > 0) {
        // The person typed DELETE when they removed the rows (Q7): one request,
        // one log entry, and each row goes to the Archive.
        const res = await fetch("/api/courses/bulk", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            submissionId,
            ids: removedIds,
            confirm: DELETE_WORD,
            ...(deleteReasons.current.length > 0 && { reason: deleteReasons.current.join("; ") }),
          }),
        });
        if (res.ok) {
          deleteReasons.current = [];
          const removed = await res.json().catch(() => ({}));
          if (removed.optionsNote) optionNotes.add(removed.optionsNote);
          // U3: an "Undo" link for 10 seconds puts the rows back.
          offerUndo(
            removedIds.length === 1 ? "Deleted 1 course row" : `Deleted ${removedIds.length} course rows`,
            "COURSE_ROW",
            removedIds,
            () => {
              void fetchData();
              window.dispatchEvent(new CustomEvent("bulletin:courses-changed", { detail: { submissionId } }));
            },
          );
        } else {
          const data = await res.json().catch(() => ({}));
          errors.push(data.error ?? `Failed to delete ${removedIds.length === 1 ? "a removed course" : `${removedIds.length} removed courses`}`);
        }
      }

      if (fixedNotes.size > 0) {
        toast.info("Fixed for you", { description: [...fixedNotes].join(" ") });
        void fetchData();
      }
      if (optionNotes.size > 0) {
        // Shown even for an autosave: the change reached other drafts.
        toast.info("Shared with the other options", { description: [...optionNotes].join(" ") });
        announceOptionsChanged(submissionId);
      }
      if (errors.length > 0) {
        setSaveState("error");
        // The server's reason for each row it refused (UAT simulation, December 4, 2026).
        toast.error(errors.length === 1 ? "A course wasn't saved" : "Some courses weren't saved", {
          description: errors.join(" "),
          duration: 15000,
        });
      } else {
        setIsDirty(false);
        setSaveState("saved");
        setSavedAt(new Date());
        void loadElectiveGroups();
        if (!silent) toast.success("All courses saved successfully");
        window.dispatchEvent(
          new CustomEvent("bulletin:courses-changed", {
            detail: { submissionId },
          }),
        );

        // Patch local state: assign server IDs to newly created courses, clear isNew flags
        if (createdMap.size > 0) {
          setCoursesByLevel((prev) => {
            const next = { ...prev };
            for (const level of LEVELS) {
              next[level] = (prev[level] || []).map((c) => {
                const created = createdMap.get(c.code);
                if (created && (c.isNew || !c.id)) {
                  return { ...c, id: created.id, isNew: false };
                }
                return c.isNew ? { ...c, isNew: false } : c;
              });
            }
            return next;
          });
        } else {
          setCoursesByLevel((prev) => {
            const next = { ...prev };
            for (const level of LEVELS) {
              next[level] = (prev[level] || []).map((c) =>
                c.isNew ? { ...c, isNew: false } : c,
              );
            }
            return next;
          });
        }

        // Sync originalCourseIds so deleted courses stay deleted
        setOriginalCourseIds(currentCourseIds);
      }
    } catch (error) {
      console.error("Failed to save courses:", error);
      setSaveState(typeof navigator !== "undefined" && !navigator.onLine ? "offline" : "error");
      if (!silent) toast.error("Failed to save courses. Your changes are still in the editor.");
    } finally {
      setIsSaving(false);
      isSavingRef.current = false;
    }
  };

  // Autosave: debounced save 5 seconds after last change
  useEffect(() => {
    if (!isDirty || disabled || isLoading) return;

    if (autoSaveTimerRef.current) {
      clearTimeout(autoSaveTimerRef.current);
    }

    autoSaveTimerRef.current = setTimeout(() => {
      saveCourses(true);
    }, 3000);

    return () => {
      if (autoSaveTimerRef.current) {
        clearTimeout(autoSaveTimerRef.current);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDirty, coursesByLevel, disabled, isLoading]);

  // U2: unsent rows go when the connection returns, and a failed save is tried again.
  const retrySaveRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    retrySaveRef.current = () => {
      if (isDirty && !disabled) void saveCourses(true);
    };
  });
  useEffect(() => {
    const retry = () => retrySaveRef.current();
    window.addEventListener("online", retry);
    return () => window.removeEventListener("online", retry);
  }, []);
  useEffect(() => {
    if (saveState !== "error") return;
    const timer = window.setTimeout(() => retrySaveRef.current(), 15_000);
    return () => window.clearTimeout(timer);
  }, [saveState]);

  // Calculate totals
  // W4: the credit summary, built from the rows as they stand (saved or not).
  const allRows = useMemo(() => LEVELS.flatMap((level) => coursesByLevel[level] || []), [LEVELS, coursesByLevel]);
  const summary = useMemo(
    () =>
      creditSummary(
        allRows
          .filter((course) => course.code?.trim())
          .map((course) => ({
            code: course.code,
            level: course.level,
            units: Number(course.units) || 0,
            status: course.status,
            generalEducation: !!(course.isGeneralEducation || course.isMandatory),
            owned: !course.ownedElsewhere,
            electiveGroupId: course.electiveGroupId && course.electiveGroupId !== NO_GROUP ? course.electiveGroupId : null,
          })),
        electiveGroups,
      ),
    [allRows, electiveGroups],
  );
  // DAP, December 3, 2026: each specialisation's total (the common courses and its own).
  const specialisationTotals = useMemo(() => {
    const rows = allRows
      .filter((course) => course.code?.trim())
      .map((course) => ({
        code: course.code,
        level: course.level,
        units: Number(course.units) || 0,
        status: course.status,
        generalEducation: !!(course.isGeneralEducation || course.isMandatory),
        owned: !course.ownedElsewhere,
        electiveGroupId: course.electiveGroupId && course.electiveGroupId !== NO_GROUP ? course.electiveGroupId : null,
        specialisationId: specialisationOf(course),
      }));
    const totals: Record<string, number> = {};
    for (const path of specialisationPaths(rows, specialisations)) {
      if (path.id) totals[path.id] = creditSummary(path.courses, electiveGroups).totals.total;
    }
    return totals;
  }, [allRows, electiveGroups, specialisations]);
  // The 70/30 card's rows: the same rows, as the checks count them.
  const shareRows = useMemo(
    () =>
      allRows
        .filter((course) => course.code?.trim())
        .map((course) => ({
          code: course.code,
          title: course.title ?? "",
          units: Number(course.units) || 0,
          level: course.level,
          semester: parseCourseSemester(course.semester) ?? null,
          status: course.status,
          electiveGroupId: course.electiveGroupId && course.electiveGroupId !== NO_GROUP ? course.electiveGroupId : null,
          generalEducation: !!(course.isGeneralEducation || course.isMandatory),
          id: course.id,
          owned: !course.ownedElsewhere,
          nationalCode: (course.nationalCode as string | null | undefined) ?? null,
          nationalLinkConfirmed: Boolean(course.nationalLinkConfirmedAt),
          innovationTypes: (course.innovationTypes as string[] | undefined) ?? [],
          innovationStatement: (course.innovationStatement as string | null | undefined) ?? null,
          specialisationId: specialisationOf(course),
        })),
    [allRows],
  );
  // W2: a gentle note when the hours don't give the units.
  const hoursMismatches = useMemo(
    () =>
      allRows.filter((course) => {
        if (course.isMandatory || (!isOrdinaryCourseNamedSiwes(course.code) && /project|siwes|internship|industrial|practicum|dissertation/i.test(course.title ?? ""))) return false;
        const fromHours = unitsFromHours(course.lectureHours, course.practicalHours);
        return fromHours !== null && Math.abs(fromHours - (Number(course.units) || 0)) > 0.01;
      }),
    [allRows],
  );

  const getTotals = (level: number) => {
    const courses = coursesByLevel[level] || [];
    const sem1 = courses.filter((c) => parseCourseSemester(c.semester) === 1);
    const sem2 = courses.filter((c) => parseCourseSemester(c.semester) === 2);
    const sessional = courses.filter((c) => parseCourseSemester(c.semester) === null);

    return {
      sem1Units: sem1.reduce((sum, c) => sum + (c.units || 0), 0),
      sem2Units: sem2.reduce((sum, c) => sum + (c.units || 0), 0),
      sessionalUnits: sessional.reduce((sum, c) => sum + (c.units || 0), 0),
      total: courses.reduce((sum, c) => sum + (c.units || 0), 0),
    };
  };

  if (isLoading) {
    return (
      <Card>
        <CardContent className="flex items-center justify-center h-48">
          <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-2">
          <BookOpen className="h-5 w-5" />
          <CardTitle>Course Structure</CardTitle>
        </div>
        {!disabled && (
          <div className="flex w-full flex-wrap items-center gap-2 lg:w-auto lg:justify-end">
            <Button variant="outline" onClick={openBulletinDialog}>
              <History className="h-4 w-4 mr-2" />
              Previous Bulletin
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                if (isDirty) {
                  toast.error(
                    "Save the current course changes before starting a bulk upload.",
                  );
                  return;
                }
                setBulkImportOpen(true);
              }}
            >
              <Upload className="h-4 w-4 mr-2" />
              Bulk Upload Courses
            </Button>
            <Button variant="outline" onClick={openImportDialog}>
              <Import className="h-4 w-4 mr-2" />
              Select from Catalogue
            </Button>
            {/* G3: the courses save as you type. */}
            <SaveStatus state={isDirty && saveState !== "saving" && saveState !== "offline" && saveState !== "error" ? "pending" : saveState} savedAt={savedAt} />
          </div>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {/* W18: a B.Agric. option's shared levels. */}
        <OptionFamilyNotice submissionId={submissionId} canEdit={!disabled} onFamily={setOptionFamily} />
        {/* B10: the Head confirms the list, or asks DAP for a change. */}
        <CourseListConfirmation
          submissionId={submissionId}
          canConfirm={
            !disabled &&
            (currentUser?.role === "SUPER_ADMIN" ||
              (currentUser?.role === "HOD" && currentUser.departmentId === departmentId))
          }
          canAsk={!disabled}
        />
        <Tabs value={activeLevel} onValueChange={setActiveLevel}>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="overflow-x-auto">
            <TabsList className="w-max">
              {LEVELS.map((level) => (
                <TabsTrigger
                  key={level}
                  value={level.toString()}
                  className="flex items-center gap-2"
                >
                  {level} Level
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          <ColumnToggleMenu preferences={columnPreferences} />
          </div>

          {LEVELS.map((level) => {
            const totals = getTotals(level);

            const handleRowUpdate = (
              row: Course,
              key: keyof Course,
              value: unknown,
            ) => {
              if (key === "code") {
                const match = allMasterCourses.find((mc) => mc.code === value);
                if (match) {
                  return {
                    ...row,
                    code: match.code,
                    title: match.title,
                    units: match.units,
                    status: (match.type === "ELECTIVE"
                      ? "ELECTIVE"
                      : "CORE") as "CORE" | "ELECTIVE",
                    semester: match.semester,
                    masterCourseId: match.id,
                  };
                }
              }
              return row;
            };

            return (
              <TabsContent key={level} value={level.toString()}>
                <div className="overflow-x-auto">
                  <DynamicTable<Course>
                    columns={getColumns()}
                    hiddenColumns={columnPreferences.hidden}
                    data={coursesByLevel[level] || []}
                    onChange={(courses) =>
                      handleLevelChange(level, courses as Course[])
                    }
                    createEmptyRow={() => createEmptyCourse(level)}
                    disabled={disabled}
                    isRowLocked={(row) => !!row.isMandatory} // W1: the General Education block
                    lockedRowLabel={GENERAL_EDUCATION_LABEL}
                    // Catalogue courses and the General Education block are read-only
                    isRowEditable={(row) => !row.masterCourseId && !row.isMandatory}
                    onRowUpdate={handleRowUpdate}
                    confirmRemove={confirmRemoveCourse}
                    confirmRemoveMany={confirmRemoveCourses}
                  />
                </div>

                {(coursesByLevel[level] || []).some((course) => course.isMandatory) && (
                  <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground">
                    <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                    Grey rows are the General Education block: every student takes them, and only
                    the General Education desk can change them. Their units count in the totals.
                  </p>
                )}

                <div className="mt-4 flex justify-end gap-4 text-sm text-muted-foreground">
                  <span>
                    1st Semester: <strong>{totals.sem1Units}</strong> units
                  </span>
                  <span>
                    2nd Semester: <strong>{totals.sem2Units}</strong> units
                  </span>
                  {totals.sessionalUnits > 0 && (
                    <span>
                      Sessional: <strong>{totals.sessionalUnits}</strong> units
                    </span>
                  )}
                  <span>
                    Total: <strong>{totals.total}</strong> units
                  </span>
                </div>
              </TabsContent>
            );
          })}
        </Tabs>

        {/* W3: named elective groups; W4: the credit summary the app builds. */}
        <ElectiveGroupsPanel
          submissionId={submissionId}
          groups={electiveGroups}
          disabled={disabled}
          onChanged={() => {
            void loadElectiveGroups();
            window.dispatchEvent(new CustomEvent("bulletin:courses-changed", { detail: { submissionId } }));
          }}
        />
        <SpecialisationsPanel
          submissionId={submissionId}
          specialisations={specialisations}
          totals={specialisationTotals}
          disabled={disabled}
          onChanged={() => {
            void loadSpecialisations();
            window.dispatchEvent(new CustomEvent("bulletin:courses-changed", { detail: { submissionId } }));
          }}
        />
        <NationalShareCard
          submissionId={submissionId}
          rows={shareRows}
          groups={electiveGroups}
          levels={LEVELS}
          disabled={disabled}
          onMove={moveCourse}
          specialisations={specialisations}
        />
        <section aria-labelledby={`${submissionId}-credit-summary`} className="space-y-2">
          <h3 id={`${submissionId}-credit-summary`} className="text-sm font-semibold">
            Credit summary
          </h3>
          <p className="text-xs text-muted-foreground">
            Built by the app from the courses above, as the bulletin prints it (rule W4). Non-departmental means courses taught by other
            departments; an elective group counts as the units a student chooses from it.
          </p>
          <CreditSummaryTable summary={summary} />
          {hoursMismatches.length > 0 && (
            <p className="text-xs text-amber-700 dark:text-amber-400">
              Please check the contact hours of {hoursMismatches.map((course) => course.code).join(", ")}: {hoursHint(hoursMismatches[0].units)}
            </p>
          )}
        </section>
      </CardContent>

      {/* Import from Catalogue Dialog */}
      <Dialog open={importDialogOpen} onOpenChange={setImportDialogOpen}>
        <DialogContent className="max-w-3xl max-h-[85vh] flex flex-col overflow-hidden">
          <DialogHeader className="shrink-0">
            <DialogTitle>Select Courses from Catalogue</DialogTitle>
          </DialogHeader>

          <Alert className="mx-1">
            <AlertDescription>
              Select centrally maintained courses that apply to this department,
              including school-wide courses. University-wide GST courses are
              preloaded automatically and remain editable in this submission. This
              does not upload a spreadsheet.
            </AlertDescription>
          </Alert>

          <TableToolbar
            className="mx-1"
            search={registrySearch}
            onSearchChange={(value) => {
              setRegistrySearch(value);
              setRegistryPage(1);
            }}
            searchPlaceholder="Search code or title"
            filters={
              <>
              <label className="flex items-center gap-2 whitespace-nowrap text-sm">
                <Switch
                  checked={includeNational}
                  onCheckedChange={(on) => {
                    setIncludeNational(on);
                    setRegistryPage(1);
                  }}
                />
                Include the national curriculum
              </label>
              <Select
                value={registryLevel}
                onValueChange={(value) => {
                  setRegistryLevel(value);
                  setRegistryPage(1);
                }}
              >
                <SelectTrigger className="w-full bg-card sm:w-36" aria-label="Level">
                  <SelectValue placeholder="All levels" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All levels</SelectItem>
                  {LEVELS.map((level) => (
                    <SelectItem key={level} value={String(level)}>
                      {level} level
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              </>
            }
          />

          <div className="flex-1 min-h-0 overflow-hidden">
            {isLoadingMasterCourses && masterCourses.length === 0 ? (
              <div className="flex items-center justify-center h-48">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
              </div>
            ) : masterCourses.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                {registrySearch || registryLevel !== "all"
                  ? "No Catalogue courses match this search."
                  : "No Catalogue courses are shown in course search yet."}
                <br />
                <span className="text-sm">
                  {includeNational
                    ? "A course appears here once the Course Catalogue has \u201cShow in course search\u201d on for it."
                    : "Only courses Babcock offers are shown. Turn on \u201cInclude the national curriculum\u201d to search it too."}
                </span>
              </div>
            ) : (
              <ScrollArea className="h-full max-h-[50vh]">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-12">
                        <Checkbox
                          aria-label="Select every course on this page"
                          checked={pageFullySelected}
                          onCheckedChange={toggleSelectAll}
                        />
                      </TableHead>
                      <TableHead className="whitespace-nowrap">Code</TableHead>
                      <TableHead>Title</TableHead>
                      <TableHead className="whitespace-nowrap">Units</TableHead>
                      <TableHead className="whitespace-nowrap">Level</TableHead>
                      <TableHead className="whitespace-nowrap">Sem</TableHead>
                      <TableHead className="whitespace-nowrap">Type</TableHead>
                      <TableHead className="whitespace-nowrap">Source</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {masterCourses.map((mc) => {
                      const isAlreadyAdded = existingCourseCodes.has(mc.code);

                      return (
                        <TableRow
                          key={mc.id}
                          className={isAlreadyAdded ? "opacity-50" : ""}
                        >
                          <TableCell className="p-2">
                            <Checkbox
                              checked={selectedMasterCourses.has(mc.id)}
                              onCheckedChange={() =>
                                toggleMasterCourseSelection(mc)
                              }
                              disabled={isAlreadyAdded}
                            />
                          </TableCell>
                          <TableCell className="font-mono whitespace-nowrap p-2">
                            {mc.code}
                          </TableCell>
                          <TableCell className="p-2">{mc.title}</TableCell>
                          <TableCell className="p-2">{mc.units}</TableCell>
                          <TableCell className="p-2">{mc.level}</TableCell>
                          <TableCell className="p-2">{courseSemesterShortLabel(mc.semester)}</TableCell>
                          <TableCell className="p-2">
                            <Badge
                              variant="outline"
                              className={
                                mc.type === "CORE"
                                  ? "bg-blue-50"
                                  : mc.type === "ELECTIVE"
                                    ? "bg-purple-50"
                                    : mc.type === "GENERAL"
                                      ? "bg-green-50"
                                      : ""
                              }
                            >
                              {courseTypeLabel(mc.type)}
                            </Badge>
                          </TableCell>
                          <TableCell className="whitespace-nowrap p-2 text-xs text-muted-foreground">
                            {includeNational && (
                              <Badge variant={mc.offered ? "secondary" : "outline"} className="mr-1">
                                {mc.offered ? "Babcock" : "National curriculum"}
                              </Badge>
                            )}
                            {mc.ownership === "INSTITUTIONAL"
                              ? "University-wide"
                              : mc.ownership === "SCHOOL"
                                ? mc.ownerSchool?.code || "School-wide"
                                : mc.ownerDepartment?.code || "Department"}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </ScrollArea>
            )}
          </div>

          <TablePagination
            className="mx-1 shrink-0"
            page={registryPage}
            pageSize={pickerSize}
            total={registryTotal}
            onPageChange={setRegistryPage}
            onPageSizeChange={setPickerSize}
            noun="courses"
          />

          <DialogFooter className="shrink-0 border-t pt-4">
            <div className="flex items-center justify-between w-full">
              <span className="text-sm text-muted-foreground">
                {selectedMasterCourses.size} course(s) selected
              </span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  onClick={() => setImportDialogOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  onClick={importSelectedCourses}
                  disabled={selectedMasterCourses.size === 0}
                >
                  Import Selected
                </Button>
              </div>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <BulkImportDialog<CourseImportData>
        open={bulkImportOpen}
        onOpenChange={setBulkImportOpen}
        title="Bulk Upload Departmental Courses"
        description="Download the Excel template and enter courses on its Upload sheet. Course structure, learning outcomes, and course content are validated before import."
        templateFilename="course-structure-bulk-upload-template.xlsx"
        templateColumns={COURSE_TEMPLATE_COLUMNS}
        templateRows={COURSE_TEMPLATE_EXAMPLES}
        previewColumns={[
          { label: "Code", value: (row) => row.code },
          { label: "Title", value: (row) => row.title },
          { label: "Level", value: (row) => row.level },
          { label: "Semester", value: (row) => courseSemesterShortLabel(row.semester) },
          { label: "Units", value: (row) => row.units },
        ]}
        validateRows={(rows) => {
          const existing = LEVELS.flatMap(
            (level) => coursesByLevel[level] || [],
          );
          return validateCourseImportRows(rows, {
            allowedLevels: LEVELS,
            existingCodes: existing.map(
              (course) => courseDuplicateKeys(course).code,
            ),
            existingTitles: existing.map(
              (course) => courseDuplicateKeys(course).title,
            ),
          });
        }}
        onImport={async (rows) => {
          const response = await fetch("/api/courses/bulk", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ submissionId, rows }),
          });
          const data = await response.json();
          if (!response.ok) {
            throw new Error(data.error || "Failed to import courses.");
          }
          toast.success(`${data.imported} course(s) imported successfully.`, {
            description:
              [
                data.graceQueued > 0
                  ? `${data.graceQueued} course description(s) were queued for automatic GRACE checks.`
                  : null,
                data.optionsNote ?? null,
              ]
                .filter(Boolean)
                .join(" ") || undefined,
          });
          await fetchData();
          window.dispatchEvent(
            new CustomEvent("bulletin:courses-changed", {
              detail: { submissionId },
            }),
          );
        }}
      />

      {/* Import from Previous Bulletin Dialog */}
      <Dialog open={bulletinDialogOpen} onOpenChange={setBulletinDialogOpen}>
        <DialogContent className="max-w-3xl max-h-[85vh] flex flex-col overflow-hidden">
          <DialogHeader className="shrink-0">
            <DialogTitle>Import from Previous Bulletin</DialogTitle>
          </DialogHeader>

          <div className="px-6 py-2 border-b shrink-0">
            <Select value={selectedSourceId} onValueChange={loadSourceCourses}>
              <SelectTrigger>
                <SelectValue placeholder="Select a previous submission..." />
              </SelectTrigger>
              <SelectContent>
                {previousSubmissions.map((sub) => (
                  <SelectItem key={sub.id} value={sub.id}>
                    {sub.cycle?.name || sub.title} ({sub._count.courses} courses) — {STATUS_LABELS[sub.status as SubmissionStatus] ?? sub.status}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex-1 min-h-0 overflow-hidden">
            {isLoadingPrevious ? (
              <div className="flex items-center justify-center h-48">
                <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
              </div>
            ) : !selectedSourceId ? (
              <div className="text-center py-8 text-muted-foreground">
                {previousSubmissions.length === 0
                  ? "No previous submissions found for this programme."
                  : "Select a previous submission to view its courses."}
              </div>
            ) : previousCourses.length === 0 ? (
              <div className="text-center py-8 text-muted-foreground">
                No courses found in the selected submission.
              </div>
            ) : (
              <ScrollArea className="h-full max-h-[50vh]">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-12">
                        <Checkbox
                          checked={
                            previousCourses.length > 0 &&
                            selectedPrevCourses.size > 0
                          }
                          onCheckedChange={toggleSelectAllPrev}
                        />
                      </TableHead>
                      <TableHead className="whitespace-nowrap">Code</TableHead>
                      <TableHead>Title</TableHead>
                      <TableHead className="whitespace-nowrap">Units</TableHead>
                      <TableHead className="whitespace-nowrap">Level</TableHead>
                      <TableHead className="whitespace-nowrap">Sem</TableHead>
                      <TableHead className="whitespace-nowrap">Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {previousCourses.map((pc) => {
                      const existingCodes = new Set<string>();
                      LEVELS.forEach((level) => {
                        (coursesByLevel[level] || []).forEach((c) =>
                          existingCodes.add(c.code),
                        );
                      });
                      const isAlreadyAdded = existingCodes.has(pc.code);

                      return (
                        <TableRow
                          key={pc.id}
                          className={isAlreadyAdded ? "opacity-50" : ""}
                        >
                          <TableCell className="p-2">
                            <Checkbox
                              checked={selectedPrevCourses.has(pc.id)}
                              onCheckedChange={() => togglePrevCourseSelection(pc.id)}
                              disabled={isAlreadyAdded}
                            />
                          </TableCell>
                          <TableCell className="font-mono whitespace-nowrap p-2">
                            {pc.code}
                          </TableCell>
                          <TableCell className="p-2">{pc.title}</TableCell>
                          <TableCell className="p-2">{pc.units}</TableCell>
                          <TableCell className="p-2">{pc.level}</TableCell>
                          <TableCell className="p-2">{courseSemesterShortLabel(pc.semester)}</TableCell>
                          <TableCell className="p-2">
                            <Badge variant="outline">{COURSE_STATUS_LABELS[pc.status as CourseStatus] ?? pc.status}</Badge>
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </ScrollArea>
            )}
          </div>

          <DialogFooter className="shrink-0 border-t pt-4">
            <div className="flex items-center justify-between w-full">
              <span className="text-sm text-muted-foreground">
                {selectedPrevCourses.size} course(s) selected
              </span>
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  onClick={() => setBulletinDialogOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  onClick={importPreviousCourses}
                  disabled={selectedPrevCourses.size === 0}
                >
                  Import Selected
                </Button>
              </div>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {deleteDialog}
    </Card>
  );
}

export default CourseTable;
