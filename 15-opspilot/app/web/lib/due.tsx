import { OrderSummary } from "./api";

/** Due date with late (promised date passed) or soon (within 2 days) marked, for orders not yet dispatched. */
export function DueCell({ o }: { o: OrderSummary }) {
  if (!o.due_date) return null;
  return (
    <span className={o.late ? "neg" : o.due_soon ? "warn" : ""} title={o.late ? "Promised date passed" : o.due_soon ? "Due within 2 days" : undefined}>
      {o.due_date}{o.late ? " · late" : o.due_soon ? " · soon" : ""}
    </span>
  );
}
