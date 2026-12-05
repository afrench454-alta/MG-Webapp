"use client";

import { useId, useState } from "react";
import { CalendarDays, CheckCircle2, GripVertical, MapPin, MoreHorizontal, Play, ReceiptText } from "lucide-react";
import { statusColumns, type Job, type JobStatus } from "../domain";
import { stripJobOpsSentinel } from "../data/joseph-next-stop";
import { displayServiceCategory, displayServiceDetail } from "../data/service-catalog";
import { formatWhen } from "../data/work-identity";
import { Badge } from "./ui-elements";

export type JobCardActions = {
  canManage: boolean;
  currentMemberId?: string;
  onJob: (job: Job) => void;
  onMove: (id: string, status: JobStatus) => void;
  pending?: boolean;
  hasInvoice?: (job: Job) => boolean;
  onDraftInvoiceForJob?: (job: Job) => void;
  onViewInvoiceForJob?: (job: Job) => void;
};

export function JobCard({
  job, canManage, currentMemberId, onJob, onMove, pending, hasInvoice,
  onDraftInvoiceForJob, onViewInvoiceForJob,
  onDragStart, onDragEnd, dragging,
}: JobCardActions & {
  job: Job;
  onDragStart?: () => void;
  onDragEnd?: () => void;
  dragging?: boolean;
}) {
  const actionId = useId();
  const [actionsOpen, setActionsOpen] = useState(false);
  const canWork = canManage || Boolean(currentMemberId && job.assigneeIds.includes(currentMemberId));
  const active = job.status !== "completed" && job.status !== "cancelled";
  const canComplete = canWork && active && job.status !== "unscheduled";
  const invoice = hasInvoice?.(job);
  const canReschedule = canManage && active;
  const primary = invoice && onViewInvoiceForJob
    ? { label: "Open invoice", icon: ReceiptText, run: () => onViewInvoiceForJob(job) }
    : job.status === "completed" && onDraftInvoiceForJob
      ? { label: "Create invoice", icon: ReceiptText, run: () => onDraftInvoiceForJob(job) }
      : canComplete
        ? { label: "Complete job", icon: CheckCircle2, run: () => onMove(job.id, "completed") }
        : canReschedule
          ? { label: "Schedule", icon: CalendarDays, run: () => onJob(job) }
          : canWork && active
            ? { label: "Start job", icon: Play, run: () => onMove(job.id, "in-progress") }
            : null;
  const scope = job.scope || stripJobOpsSentinel(job.notes);
  const service = displayServiceDetail(job.category);

  return (
    <article
      className={`job-card${dragging ? " job-card--dragging" : ""}`}
      draggable={Boolean(onDragStart)}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
    >
      {onDragStart ? <span className="drag-handle"><GripVertical aria-hidden="true" size={15} /></span> : null}
      <button type="button" className="job-card__open" onClick={() => onJob(job)}>
        <span className="job-card__meta">
          <Badge tone="sage">{displayServiceCategory(job.category)}</Badge>
          <Badge>{statusColumns.find((column) => column.id === job.status)?.label}</Badge>
        </span>
        <strong>{job.client}</strong>
        <span className="job-card__property">{job.address}</span>
        <span className="job-card__when tabular-nums">{formatWhen(job) || job.date || "Unscheduled"}</span>
        {service ? <span className="job-card__detail">{service}</span> : null}
        {scope ? <span className="job-card__scope-preview">{scope}</span> : null}
        <small>{job.assignees.length ? job.assignees.join(", ") : "Unassigned"}</small>
      </button>

      {primary || job.address || canReschedule ? (
        <div className="job-card__field-footer">
          {primary ? (
            <button type="button" className="button button--primary job-card__action-btn" disabled={pending} onClick={primary.run}>
              <primary.icon size={14} aria-hidden="true" /> {primary.label}
            </button>
          ) : null}
          {job.address || (canReschedule && job.dateKey) ? (
            <div className="job-card__menu">
              <button type="button" aria-label={`Actions for ${job.client}`} aria-expanded={actionsOpen}
                aria-controls={actionId} onClick={() => setActionsOpen((open) => !open)}>
                <MoreHorizontal size={18} aria-hidden="true" /> Actions
              </button>
              <div id={actionId} hidden={!actionsOpen}>
                {canReschedule && job.dateKey ? (
                  <button type="button" className="button button--secondary job-card__action-btn" disabled={pending}
                    onClick={() => onJob(job)}>Reschedule</button>
                ) : null}
                {canComplete && ["scheduled", "on-hold"].includes(job.status) ? (
                  <button type="button" className="button button--secondary job-card__action-btn" disabled={pending}
                    onClick={() => onMove(job.id, "in-progress")}>Start</button>
                ) : null}
                {job.address ? (
                  <a className="job-card__map-link" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(job.address)}`}
                    target="_blank" rel="noopener noreferrer">
                    <MapPin size={14} aria-hidden="true" /> Navigate
                  </a>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}
