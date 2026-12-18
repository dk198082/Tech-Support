import { AlertTriangle, X } from "lucide-react";
import { InternalDependency, Status } from "../lib/types";

interface Props {
  dependency: InternalDependency;
  onMarkResolved: (newStatus: Status) => void;
}

export function InternalDependencyBanner({ dependency, onMarkResolved }: Props) {
  return (
    <div
      className="mx-6 my-2 flex items-center justify-between gap-3 bg-[#FFF8EE] border border-[#FF9500]/40 rounded-lg px-4 py-2.5 shrink-0"
      data-testid="banner-internal-dependency"
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <AlertTriangle className="w-4 h-4 text-[#FF9500] shrink-0" />
        <div className="text-sm min-w-0">
          <span className="font-semibold text-foreground">Waiting on: {dependency.dept}</span>
          <span className="text-muted-foreground ml-2">— logged {dependency.loggedAt}</span>
        </div>
      </div>
      <button
        onClick={() => onMarkResolved("In Progress")}
        data-testid="btn-mark-dependency-resolved"
        className="flex items-center gap-1.5 text-xs font-semibold text-[#FF9500] border border-[#FF9500]/50 rounded-full px-3 py-1 hover:bg-[#FF9500] hover:text-white transition-colors shrink-0"
      >
        <X className="w-3 h-3" />
        Mark Resolved
      </button>
    </div>
  );
}
