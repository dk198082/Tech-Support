import { useEffect, useId, useRef, useState, type ReactNode, type PointerEvent, type KeyboardEvent } from "react";

const DEFAULT_THREAD_SHARE = 40;
const clampShare = (value: number) => Math.min(80, Math.max(20, value));

/** Resize the two scrolling regions without unmounting either conversation or draft. */
export function EmailSplitPane({ thread, composer }: { thread: ReactNode; composer?: ReactNode }) {
  const [threadShare, setThreadShare] = useState(DEFAULT_THREAD_SHARE);
  const [dragging, setDragging] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ pointerId: number; startY: number; share: number; height: number } | null>(null);
  const id = useId();
  const hasComposer = Boolean(composer);

  useEffect(() => {
    if (!hasComposer) {
      dragRef.current = null;
      setDragging(false);
    }
  }, [hasComposer]);

  function startDrag(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !rootRef.current) return;
    const height = rootRef.current.getBoundingClientRect().height - event.currentTarget.getBoundingClientRect().height;
    if (height <= 0) return;
    event.preventDefault();
    event.currentTarget.focus();
    dragRef.current = { pointerId: event.pointerId, startY: event.clientY, share: threadShare, height };
    event.currentTarget.setPointerCapture?.(event.pointerId);
    setDragging(true);
  }

  function moveDrag(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || event.pointerId !== drag.pointerId) return;
    setThreadShare(clampShare(drag.share + (event.clientY - drag.startY) / drag.height * 100));
  }

  function finishDrag(event: PointerEvent<HTMLDivElement>) {
    if (dragRef.current?.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDragging(false);
  }

  function resizeWithKeyboard(event: KeyboardEvent<HTMLDivElement>) {
    if (!["ArrowUp", "ArrowDown", "Home", "End", "Enter"].includes(event.key)) return;
    event.preventDefault();
    if (event.key === "Home") setThreadShare(20);
    else if (event.key === "End") setThreadShare(80);
    else if (event.key === "Enter") setThreadShare(DEFAULT_THREAD_SHARE);
    else setThreadShare(value => clampShare(value + (event.key === "ArrowDown" ? 5 : -5)));
  }

  return (
    <div ref={rootRef} className="flex h-full min-h-0 flex-col" data-testid="right-email-workspace">
      <div id={`${id}-thread`} className="min-h-0" style={{ flexGrow: composer ? threadShare : 1, flexShrink: 1, flexBasis: 0 }} data-testid="email-thread-region">
        {thread}
      </div>
      {composer && (
        <>
          <div
            role="separator"
            aria-label="Resize email thread and composer"
            aria-orientation="horizontal"
            aria-controls={`${id}-thread ${id}-composer`}
            aria-valuemin={20}
            aria-valuemax={80}
            aria-valuenow={Math.round(threadShare)}
            aria-valuetext={`${Math.round(threadShare)}% conversation, ${Math.round(100 - threadShare)}% composer`}
            tabIndex={0}
            onPointerDown={startDrag}
            onPointerMove={moveDrag}
            onPointerUp={finishDrag}
            onPointerCancel={finishDrag}
            onLostPointerCapture={() => { dragRef.current = null; setDragging(false); }}
            onKeyDown={resizeWithKeyboard}
            onDoubleClick={() => setThreadShare(DEFAULT_THREAD_SHARE)}
            title="Drag up or down to resize. Use arrow keys when focused. Double-click or press Enter to reset."
            data-testid="email-thread-composer-divider"
            className={`flex h-3 shrink-0 cursor-row-resize touch-none select-none items-center justify-center border-y border-[#DFE6F0] outline-none hover:bg-blue-100 focus-visible:bg-blue-100 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 ${dragging ? "bg-blue-100" : "bg-[#F5F7FA]"}`}
          >
            <span className="h-1 w-10 rounded-full bg-[#94A3B8]" aria-hidden="true" />
          </div>
          <div id={`${id}-composer`} className="min-h-0 overflow-y-auto" style={{ flexGrow: 100 - threadShare, flexShrink: 1, flexBasis: 0 }} data-testid="email-composer-region">
            {composer}
          </div>
        </>
      )}
    </div>
  );
}
