/**
 * The quick start for each role (work order task H1). Each step is a short
 * line in which **bold** words are the exact words on the screens; a test
 * checks every one of them is still on a screen. Pure, so the help panel and
 * the tests share it.
 */
import { approveActionLabel, REQUEST_REVISION_LABEL, STATUS_LABELS } from "@/lib/submissions/phases";

export type QuickStart = { title: string; steps: string[] };

/** The eight sections of a programme draft, in order, as the page names them. */
export const DRAFT_SECTION_TITLES = [
  "Deans & HODs",
  "Staff Directory",
  "Programme Overview",
  "Admission Requirements",
  "Graduation Requirements",
  "Course Structure",
  "Course Details",
  "Regulations & Changes",
] as const;

export const SIGN_IN_STEP =
  "Sign in with Google using your babcock.edu.ng account, then type the six-digit code from your authenticator app. On your own computer or phone, tick **Remember this device for 30 days**.";

/**
 * Babcock's SIWES rule (DAP, December 1, 2026): one contiguous 6-credit
 * placement of six months, in place of the CCMAS's usual two 3-credit ones.
 */
export const SIWES_STEP =
  "When you first open the draft you say whether the programme runs SIWES. If it does, SIWES is one 6-credit course with a semester to itself: 300 level, second semester in a four-year programme; 400 level, second semester in a five-year programme. No other course can be entered there; move out any already in it. The General Education courses leave it by themselves, and that semester's Citizenship Orientation is dropped. You can change your answer on Course Structure.";

/** The 70/30 rule and Babcock's innovation (DAP, December 1 and 2, 2026; by course code since December 15). */
export const NATIONAL_STEP =
  "At least 70% of the programme's credit units are NUC's compulsory courses, counted over the whole programme; the other 30% are Babcock's innovation courses, whose codes start with BU-. The 70/30 card on **Course Structure** shows the split, how many units to change to reach 70%, and any national core course still missing; under 70%, Submit asks you why.";

export const INNOVATION_STEP =
  "Every Babcock course (code starting BU-) states its innovation under **Babcock innovation** in **Course Details**: choose the kinds and write two to four sentences. A Babcock course that teaches a national course can be linked to it instead, once DAP confirms the link.";

/** Vetting while departments draft (decision 6, December 2, 2026). */
/** Stage 3: DAP decides each suggestion for the new Academic Policy. */
const POLICY_DAP_STEP =
  "Under **Academic Policy**, **New policy**, decide each endorsed suggestion for the new Academic Policy: **Accept**, **Merge** or **Decline**, with a reason the author sees.";

const EARLY_VETTING_STEP =
  "While departments draft, mark a section **Looks right** or **Needs work**; a mark shows **Changed since vetted** once the section changes. Tick **Share with the department as early advice** to show a note on the section, with no email. On the 70/30 card, **Confirm** or **Decline** a Babcock course's link to a national course.";

const list = (items: readonly string[]) =>
  `${items.slice(0, -1).map((item) => `**${item}**`).join(", ")} and **${items[items.length - 1]}**`;

function departmentSteps(submitOpens: string | null, coordinator = false): string[] {
  return [
    "Your **Home** shows **Your deadline** for Departmental Drafting, the next checkpoint and your programmes. Open a programme there or from **My Programmes**.",
    `Work through the eight sections in order: ${list(DRAFT_SECTION_TITLES)}.`,
    "Your work saves as you type, and **Saved at** with the time shows when it has. If two people change the same box, the second is asked which version to keep. If the connection drops, your changes stay on this device and are sent when you're back online.",
    "**Course Structure** starts filled in from the 2023-2027 bulletin: check it level by level. The grey rows with a lock are the General Education block. Every student takes them, and only the General Education desk can change them; outside computing, they include BU-GST 124 Innovating with AI (100 level, second semester).",
    SIWES_STEP,
    NATIONAL_STEP,
    INNOVATION_STEP,
    "Your DAP officer may share early advice on a section while you draft. It shows on the section, with no email, and blocks nothing.",
    ...(coordinator
      ? []
      : ["**Bulletins & Copies** makes a Word or PDF copy of a programme or your department for your own reference. Every page says DRAFT - NOT AN OFFICIAL COPY; official copies come from the Super Administrator once the cycle is complete."]),
    ...(coordinator
      ? []
      : ["While suggestions are open, suggest changes to the new Academic Policy under **Academic Policy**, **New policy**: **Suggest a change** to a section, or **Suggest a new section**, with the wording and the reason."]),
    coordinator
      ? "When every section is complete, tell your Head of Department: only the Head submits the programme to the School. Until then you can keep editing."
      : `When every section is complete, use **Submit to School**${submitOpens ? ` (it opens on ${submitOpens})` : ""}. Your Dean then reviews the programme at School Board Harmonisation.`,
    `If the Dean sends it back, it shows **${STATUS_LABELS.CORRECTIONS_REQUIRED}**, with the Dean's remarks at the top of the programme.`,
    ...(coordinator
      ? []
      : ["To share the drafting, name a **programme coordinator** for a programme under **My Team**, then **Coordinators**. They can edit the whole programme; only you submit it."]),
  ];
}

/** The steps for the person's role; `submitOpens` is the date "Submit to School" opens, in words. */
export function quickStartFor(role: string, submitOpens: string | null = null): QuickStart {
  if (role === "HOD") return { title: "Quick start for Heads of Department", steps: departmentSteps(submitOpens) };
  if (role === "PROGRAMME_COORDINATOR") {
    return { title: "Quick start for programme coordinators", steps: departmentSteps(submitOpens, true) };
  }
  if (role === "DEAN") {
    return {
      title: "Quick start for Deans",
      steps: [
        "Your **Home** shows **Your deadline** for School Board Harmonisation and, under **Action required**, the programmes from your school waiting for you. **My School** lists every programme in your school.",
        "Open a programme and read each section. Leave a comment where something needs to change.",
        `When it is ready, use **${approveActionLabel(2)}**. To send it back to the department, use **${REQUEST_REVISION_LABEL}** and say what to change.`,
        "Your **Home** also lists every department and programme in your school with its Head, its progress, its 70/30 share and whether its SIWES semester is set.",
        "Under **Academic Policy**, **New policy**, endorse or decline each suggestion from your school for the new Academic Policy, with a note, and add the school's own.",
        `Programmes reach you as departments submit them${submitOpens ? `, from ${submitOpens}` : ""}.`,
      ],
    };
  }
  const vetting = `At Academic Planning Vetting, use **${approveActionLabel(3)}** to move a programme on, or **${REQUEST_REVISION_LABEL}** to send it back.`;
  if (role === "SUPER_ADMIN") {
    return {
      title: "Quick start for the Super Administrator",
      steps: [
        "Your **Home** opens with Oversight: **Needs you today**, then a tile for each area, each linking to its detail in **Control Tower**.",
        "**View as**, at the top right, shows the site exactly as another person sees it, read-only, to understand a question or a complaint. Switch person or stop from the banner; each view is in the **Activity Log**.",
        "The **Directorate** menu holds what only you do: **Calendar & Cycles**, **People & Access** (with **Send waiting invitations** and **Reset two-step**), **Academic Units**, **Reminder Agent**, **Activity Log**, **Archive** and **Site Settings**, where the installable app is switched on or off.",
        EARLY_VETTING_STEP,
        vetting,
        POLICY_DAP_STEP,
        "On the **Bulletin Edition**, the Senate, publication and lock steps are yours; so is approving the new Academic Policy for Senate.",
      ],
    };
  }
  return {
    title: "Quick start for Academic Planning",
    steps: [
      "Your **Home** is your desk: the programmes waiting for you and the next phase to close. Questions from departments arrive in your **Inbox**.",
      "**All Programmes** lists every programme, and **Control Tower** shows how each one is moving.",
      EARLY_VETTING_STEP,
      vetting,
      POLICY_DAP_STEP,
      "**Course Catalogue**, **Staff Lists** and **People** hold the records. **People** is a read-only list for you: changes to anyone's record, invitations, calendars, access and the Archive are the Super Administrator's.",
    ],
  };
}

/** Every **bold** label a guide uses, for the test that keeps them true. */
export function quickStartLabels(guide: QuickStart): string[] {
  return [...new Set([...guide.steps, SIGN_IN_STEP].flatMap((step) => [...step.matchAll(/\*\*(.+?)\*\*/g)].map((match) => match[1])))];
}
