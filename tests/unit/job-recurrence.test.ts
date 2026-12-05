import test from "node:test";
import assert from "node:assert/strict";

import {
  applyJobSchedule,
  asJobRecurrence,
  buildNextDemoJob,
  clearJobSchedule,
  dateKeyToIso,
  describeJobUpdate,
  formatBrisbaneSchedule,
  nextScheduledIso,
  recurrenceToDb,
  scheduledStartPayload,
} from "../../src/features/console/data/job-recurrence";
import type { Job } from "../../src/features/console/domain";

test("asJobRecurrence: unknown values become one-off", () => {
  assert.equal(asJobRecurrence("Weekly"), "Weekly");
  assert.equal(asJobRecurrence("Whenever"), "One-off");
});

test("recurrenceToDb: maps console labels onto frequency rows", () => {
  assert.deepEqual(recurrenceToDb("Weekly"), {
    frequency: "weekly",
    intervalCount: 1,
  });
  assert.deepEqual(recurrenceToDb("Fortnightly"), {
    frequency: "weekly",
    intervalCount: 2,
  });
  assert.deepEqual(recurrenceToDb("Four-weekly"), {
    frequency: "weekly",
    intervalCount: 4,
  });
  assert.deepEqual(recurrenceToDb("Monthly"), {
    frequency: "monthly",
    intervalCount: 1,
  });
});

test("nextScheduledIso: weekly and monthly keep Brisbane local time", () => {
  const start = dateKeyToIso("2026-09-11T09:00");
  assert.ok(start);
  const week = nextScheduledIso(start, "Weekly");
  const month = nextScheduledIso(start, "Monthly");
  const fortnight = nextScheduledIso(start, "Fortnightly");
  assert.ok(week && month && fortnight);
  assert.equal(dateKeyToIso("2026-09-18T09:00"), week);
  assert.equal(dateKeyToIso("2026-09-25T09:00"), fortnight);
  assert.equal(dateKeyToIso("2026-10-11T09:00"), month);
  assert.equal(nextScheduledIso(start, "One-off"), null);
});

test("monthly recurrence clamps a Brisbane month-end visit to the next month's final day", () => {
  const start = dateKeyToIso("2026-01-31T09:00");
  assert.ok(start);
  assert.equal(nextScheduledIso(start, "Monthly"), dateKeyToIso("2026-02-28T09:00"));
});

function sampleJob(overrides: Partial<Job> = {}): Job {
  return {
    id: "job-1",
    displayName: "Harper · 11 Sep 2026",
    client: "Harper & Co",
    property: "Office",
    address: "1 Paperbark Street, Toowoomba",
    category: "Cleaning Services",
    scope: "Weekly tidy",
    date: "11 Sep 2026",
    time: "9:00 am",
    dateKey: "2026-09-11T09:00",
    status: "scheduled",
    notes: "Gate code 1234",
    recurrence: "Weekly",
    assigneeIds: ["member-1"],
    assignees: ["Jodie"],
    photos: [],
    ...overrides,
  };
}

test("buildNextDemoJob: completion of a weekly job creates the next visit", () => {
  const job = sampleJob({ status: "completed" });
  const next = buildNextDemoJob(job, "job-2");
  assert.ok(next);
  assert.equal(next.id, "job-2");
  assert.equal(next.status, "scheduled");
  assert.equal(next.dateKey, "2026-09-18T09:00");
  assert.equal(next.recurrence, "Weekly");
  assert.equal(next.assigneeIds[0], "member-1");
  assert.equal(buildNextDemoJob({ ...job, status: "scheduled" }, "job-3"), null);
  assert.equal(buildNextDemoJob({ ...job, recurrence: "One-off" }, "job-3"), null);
});

test("the next visit retains intake and leaves earlier field notes and quote with the completed visit", () => {
  const job = sampleJob({ status: "completed", jobRequestId: "intake", quoteId: "quote", fieldNotes: [
    { id: "note-1", body: "Finished edging", author: "Worker", created: "11 Sep 2026" },
  ] });
  const next = buildNextDemoJob(job, "job-2");
  assert.equal(next?.jobRequestId, "intake");
  assert.equal(next?.quoteId, undefined);
  assert.deepEqual(next?.fieldNotes, []);
});

test("clearJobSchedule: parks the job without wiping notes or team", () => {
  const cleared = clearJobSchedule(sampleJob());
  assert.equal(cleared.status, "unscheduled");
  assert.equal(cleared.dateKey, "");
  assert.equal(cleared.date, "Unscheduled");
  assert.equal(cleared.time, "");
  assert.equal(cleared.notes, "Gate code 1234");
  assert.deepEqual(cleared.assigneeIds, ["member-1"]);
  assert.match(cleared.displayName, /Harper/);
});

test("applyJobSchedule: moves a job to another Brisbane day", () => {
  const moved = applyJobSchedule(sampleJob({ status: "unscheduled", dateKey: "" }), "2026-09-14T13:30");
  const expected = formatBrisbaneSchedule(dateKeyToIso("2026-09-14T13:30") || "");
  assert.equal(moved.status, "scheduled");
  assert.equal(moved.dateKey, "2026-09-14T13:30");
  assert.equal(moved.date, expected.date);
  assert.equal(moved.time, expected.time);
});

test("scheduledStartPayload: unscheduled jobs send a null start", () => {
  assert.equal(scheduledStartPayload(sampleJob({ status: "unscheduled", dateKey: "" })), null);
  assert.equal(
    scheduledStartPayload(sampleJob()),
    dateKeyToIso("2026-09-11T09:00"),
  );
});

test("describeJobUpdate: names reschedule vs clear vs status", () => {
  const current = sampleJob();
  assert.equal(
    describeJobUpdate(current, clearJobSchedule(current)),
    "Job cleared from the calendar.",
  );
  assert.match(
    describeJobUpdate(current, applyJobSchedule(current, "2026-09-15T08:00")),
    /Job moved to 15 Sep/,
  );
  assert.equal(
    describeJobUpdate(current, { ...current, status: "on-hold" }),
    "Job moved to on hold.",
  );
});

test("monthly recurring slots recover their original Brisbane day after February", () => {
  const january = "2027-01-30T23:00:00.000Z";
  assert.equal(nextScheduledIso(january, "Monthly", 1), "2027-02-27T23:00:00.000Z");
  assert.equal(nextScheduledIso(january, "Monthly", 2), "2027-03-30T23:00:00.000Z");
});
