"use client";

import { useState } from "react";
import { JobCard, type JobCardActions } from "../components/job-card";
import { Badge, FilterGroup, PageHeader } from "../components/ui-elements";
import { brisbaneDateKey } from "../data/work-identity";
import { statusColumns, type Job, type JobStatus, type TeamMember } from "../domain";

export function JobBoardView({
  jobs, teamMembers = [], preferMine = false, phone = false, error, ...actions
}: JobCardActions & {
  jobs: Job[];
  error?: string;
  teamMembers?: TeamMember[];
  preferMine?: boolean;
  phone?: boolean;
}) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [board, setBoard] = useState<"active" | "done">("active");
  const [period, setPeriod] = useState("today");
  const [assignee, setAssignee] = useState(preferMine && actions.currentMemberId ? "mine" : "all");
  const terminal = (jobStatus: JobStatus) => jobStatus === "completed" || jobStatus === "cancelled";
  const belongsTo = (job: Job, filter: string) =>
    filter === "all" || (filter === "unassigned"
      ? !job.assigneeIds.length
      : job.assigneeIds.includes(filter === "mine" ? actions.currentMemberId ?? "" : filter));
  const filtered = jobs.filter((job) => belongsTo(job, assignee));
  const doneCount = filtered.filter((job) => terminal(job.status)).length;
  const today = brisbaneDateKey();
  const periods = [
    { id: "today", label: "Today", matches: (job: Job) => !terminal(job.status) && Boolean(job.dateKey) && job.dateKey.slice(0, 10) <= today },
    { id: "upcoming", label: "Upcoming", matches: (job: Job) => !terminal(job.status) && job.dateKey.slice(0, 10) > today },
    { id: "unscheduled", label: "Unscheduled", matches: (job: Job) => !terminal(job.status) && !job.dateKey },
    { id: "history", label: "History", matches: (job: Job) => terminal(job.status) },
  ].map((entry) => ({
    ...entry, jobs: filtered.filter(entry.matches).sort((left, right) => entry.id === "history"
      ? right.dateKey.localeCompare(left.dateKey) : left.dateKey.localeCompare(right.dateKey)),
  }));
  const periodJobs = periods.find((entry) => entry.id === period)?.jobs ?? [];
  const assigneeOptions = [
    { id: "all", label: "All" },
    ...(actions.currentMemberId ? [{ id: "mine", label: "My jobs" }] : []),
    { id: "unassigned", label: "Unassigned" },
    ...teamMembers.filter((member) => member.isActive && member.id !== actions.currentMemberId)
      .map((member) => ({ id: member.id, label: member.name })),
  ].map((option) => ({ ...option, count: jobs.filter((job) => belongsTo(job, option.id)).length }));

  return (
    <>
      <PageHeader eyebrow="" title={phone ? "Jobs" : "Job Board"}>
        {!phone ? (
          <FilterGroup label="Board view" value={board} onChange={setBoard} options={[
            { id: "active", label: "Active", count: filtered.length - doneCount },
            { id: "done", label: "Done", count: doneCount },
          ]} />
        ) : null}
      </PageHeader>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {phone ? (
        <>
          <div className="job-period-filters" role="group" aria-label="Filter jobs by date">
            {periods.map((entry) => (
              <button key={entry.id} type="button" aria-pressed={entry.id === period}
                className={`filter-chip${entry.id === period ? " filter-chip--active" : ""}`}
                onClick={() => setPeriod(entry.id)}>
                {entry.label}<span className="filter-chip__count">{entry.jobs.length}</span>
              </button>
            ))}
          </div>
          <label className="job-status-filter">
          <span>Assigned to</span>
          <select value={assignee} onChange={(event) => setAssignee(event.target.value)}>
            {assigneeOptions.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
          </select>
          </label>
        </>
      ) : assigneeOptions.length > 2 ? (
        <section className="list-filters" aria-label="Assigned team filter">
          <FilterGroup label="Assigned to" value={assignee} onChange={setAssignee} options={assigneeOptions} />
        </section>
      ) : null}
      {phone ? (
        <section className="field-job-list" aria-label="Jobs list">
          {periodJobs.length
            ? periodJobs.map((job) => <JobCard key={job.id} job={job} {...actions} />)
            : <p role="status">No jobs in this view.</p>}
        </section>
      ) : (
        <section className={`job-board job-board--${board}`} aria-label="Job board">
          {statusColumns.filter((column) => terminal(column.id) === (board === "done")).map((column) => {
            const columnJobs = filtered.filter((job) => job.status === column.id);
            return (
              <div
                className={`job-column job-column--${column.id}${dragging ? " job-column--droppable" : ""}`}
                key={column.id}
                onDragOver={(event) => { if (dragging && !terminal(column.id)) event.preventDefault(); }}
                onDrop={() => { if (dragging && !terminal(column.id)) actions.onMove(dragging, column.id); }}
              >
                <div className="job-column__header"><h2>{column.label}</h2><Badge>{columnJobs.length}</Badge></div>
                {columnJobs.map((job) => (
                  <JobCard
                    key={job.id}
                    job={job}
                    dragging={dragging === job.id}
                    onDragStart={actions.canManage && !terminal(job.status) ? () => setDragging(job.id) : undefined}
                    onDragEnd={() => setDragging(null)}
                    {...actions}
                  />
                ))}
                {!columnJobs.length ? <div className="job-column__empty">No jobs</div> : null}
              </div>
            );
          })}
        </section>
      )}
    </>
  );
}
