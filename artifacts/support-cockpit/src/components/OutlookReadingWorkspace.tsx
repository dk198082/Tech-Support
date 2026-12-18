import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  ReactNode,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

interface OutlookReadingWorkspaceProps {
  folderPane?: ReactNode;
  messagePane: ReactNode;
  readingPane: ReactNode;
  mobileView: "folders" | "messages" | "reading";
  folderLabel?: string;
  messageLabel?: string;
  readingLabel?: string;
}

type ResizablePane = "folders" | "messages";

export function OutlookReadingWorkspace({
  folderPane,
  messagePane,
  readingPane,
  mobileView,
  folderLabel = "Folders",
  messageLabel = "Messages",
  readingLabel = "Reading pane",
}: OutlookReadingWorkspaceProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  const [collapsed, setCollapsed] = useState({
    folders: false,
    messages: false,
    reading: false,
  });
  const [folderWidth, setFolderWidth] = useState(224);
  const [messageWidth, setMessageWidth] = useState(300);
  const [resizingPane, setResizingPane] = useState<ResizablePane | null>(null);
  const resizeStartRef = useRef({ x: 0, width: 0 });
  const defaultWidthsInitializedRef = useRef(false);
  const isDesktop = width >= 800;
  const isTablet = width >= 600;
  const hasFolderPane = Boolean(folderPane);

  function togglePane(pane: keyof typeof collapsed) {
    setCollapsed(previous => ({ ...previous, [pane]: !previous[pane] }));
  }

  function clampPaneWidth(pane: ResizablePane, value: number) {
    if (pane === "folders") return Math.min(Math.max(value, 96), 360);
    const folderSpace = isDesktop && folderPane
      ? (collapsed.folders ? 44 : folderWidth)
      : 0;
    const readingSpace = collapsed.reading ? 44 : 240;
    return Math.min(Math.max(value, 220), Math.max(220, width - folderSpace - readingSpace));
  }

  function startResize(pane: ResizablePane, event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault();
    resizeStartRef.current = {
      x: event.clientX,
      width: pane === "folders" ? folderWidth : messageWidth,
    };
    setCollapsed(previous => ({ ...previous, [pane]: false }));
    setResizingPane(pane);
  }

  function handleResizeKeyDown(pane: ResizablePane, event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const delta = event.key === "ArrowLeft" ? -16 : 16;
    if (pane === "folders") setFolderWidth(previous => clampPaneWidth(pane, previous + delta));
    else setMessageWidth(previous => clampPaneWidth(pane, previous + delta));
  }

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    function applyContainerWidth(nextWidth: number) {
      setWidth(nextWidth);
      if (!defaultWidthsInitializedRef.current && nextWidth > 0) {
        // Inbox: 10% folders / 40% messages / 50% reading.
        // Case Email: 50% messages / 50% reading.
        setFolderWidth(hasFolderPane ? nextWidth * 0.10 : 224);
        setMessageWidth(nextWidth * (hasFolderPane ? 0.40 : 0.50));
        defaultWidthsInitializedRef.current = true;
      }
    }

    applyContainerWidth(el.getBoundingClientRect().width);
    const observer = new ResizeObserver((entries) => {
      applyContainerWidth(entries[0].contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasFolderPane]);

  useEffect(() => {
    if (!resizingPane) return;
    const pane: ResizablePane = resizingPane;
    function handlePointerMove(event: PointerEvent) {
      const nextWidth = clampPaneWidth(
        pane,
        resizeStartRef.current.width + event.clientX - resizeStartRef.current.x,
      );
      if (pane === "folders") setFolderWidth(nextWidth);
      else setMessageWidth(nextWidth);
    }
    function handlePointerUp() {
      setResizingPane(null);
    }
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    window.addEventListener("pointercancel", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };
  }, [resizingPane, width]);

  return (
    <div ref={containerRef} className="flex h-full w-full overflow-hidden bg-white relative text-sm @container">
      {/* Folder Pane */}
      {folderPane && (
        <div
          style={isDesktop ? { width: collapsed.folders ? 44 : folderWidth } : undefined}
          className={`absolute inset-0 z-30 transition-[transform,width] bg-[#F9FAFB] flex flex-col border-r border-[#E5E5EA] ${
            isDesktop && collapsed.folders ? "w-11" : "w-56"
          }
            ${
              isDesktop
                ? "relative translate-x-0 shrink-0"
                : mobileView === "folders"
                ? "translate-x-0"
                : "-translate-x-full"
            }
          `}
        >
          {isDesktop && collapsed.folders ? (
            <button
              type="button"
              aria-label={`Expand ${folderLabel}`}
              aria-expanded={false}
              title={`Expand ${folderLabel}`}
              onClick={() => togglePane("folders")}
              className="flex h-11 w-full shrink-0 items-center justify-center border-b border-[#E5E5EA] text-muted-foreground hover:bg-black/5 hover:text-foreground"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          ) : (
            <div className="relative flex h-full min-h-0 flex-col">
              {folderPane}
              {isDesktop && (
                <button
                  type="button"
                  aria-label={`Collapse ${folderLabel}`}
                  aria-expanded={true}
                  title={`Collapse ${folderLabel}`}
                  onClick={() => togglePane("folders")}
                  className="absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-md border border-[#E5E5EA] bg-white/90 text-muted-foreground shadow-sm hover:bg-white hover:text-foreground"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
              )}
            </div>
          )}
          {isDesktop && !collapsed.folders && (
            <div
              role="separator"
              aria-label={`Resize ${folderLabel}`}
              aria-orientation="vertical"
              aria-valuemin={96}
              aria-valuemax={360}
              aria-valuenow={folderWidth}
              tabIndex={0}
              onPointerDown={event => startResize("folders", event)}
              onKeyDown={event => handleResizeKeyDown("folders", event)}
              title={`Drag to resize ${folderLabel}`}
              className={`absolute right-0 top-0 z-20 h-full w-1.5 cursor-col-resize touch-none ${
                resizingPane === "folders" ? "bg-primary/30" : "hover:bg-primary/20"
              }`}
            />
          )}
        </div>
      )}

      {/* Message Pane */}
      <div
        style={isTablet ? { width: collapsed.messages ? 44 : messageWidth } : undefined}
        className={`absolute inset-0 z-40 transition-[transform,width] bg-white flex flex-col border-r border-[#E5E5EA] ${
          isTablet && collapsed.messages ? "w-11" : "w-[300px]"
        }
          ${
            isTablet
              ? "relative shrink-0 translate-x-0"
              : mobileView === "messages" || (!folderPane && mobileView === "folders")
              ? "translate-x-0"
              : mobileView === "reading"
              ? "-translate-x-full"
              : "translate-x-full"
          }
        `}
      >
        {isTablet && collapsed.messages ? (
          <button
            type="button"
            aria-label={`Expand ${messageLabel}`}
            aria-expanded={false}
            title={`Expand ${messageLabel}`}
            onClick={() => togglePane("messages")}
            className="flex h-11 w-full shrink-0 items-center justify-center border-b border-[#E5E5EA] text-muted-foreground hover:bg-black/5 hover:text-foreground"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        ) : (
          <div className="relative flex h-full min-h-0 flex-col">
            {messagePane}
            {isTablet && (
              <button
                type="button"
                aria-label={`Collapse ${messageLabel}`}
                aria-expanded={true}
                title={`Collapse ${messageLabel}`}
                onClick={() => togglePane("messages")}
                className="absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-md border border-[#E5E5EA] bg-white/90 text-muted-foreground shadow-sm hover:bg-white hover:text-foreground"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
            )}
          </div>
        )}
        {isTablet && !collapsed.messages && (
          <div
            role="separator"
            aria-label={`Resize ${messageLabel}`}
            aria-orientation="vertical"
            aria-valuemin={220}
            aria-valuemax={Math.max(220, width - (isDesktop && folderPane ? (collapsed.folders ? 44 : folderWidth) : 0) - (collapsed.reading ? 44 : 240))}
            aria-valuenow={messageWidth}
            tabIndex={0}
            onPointerDown={event => startResize("messages", event)}
            onKeyDown={event => handleResizeKeyDown("messages", event)}
            title={`Drag to resize ${messageLabel}`}
            className={`absolute right-0 top-0 z-20 h-full w-1.5 cursor-col-resize touch-none ${
              resizingPane === "messages" ? "bg-primary/30" : "hover:bg-primary/20"
            }`}
          />
        )}
      </div>

      {/* Reading Pane */}
      <div
        className={`absolute inset-0 z-50 transition-[transform,width] bg-white flex flex-col min-w-0 ${
          isTablet && collapsed.reading ? "w-11 shrink-0" : "flex-1"
        }
          ${
            isTablet
              ? "relative translate-x-0"
              : mobileView === "reading"
              ? "translate-x-0"
              : "translate-x-full"
          }
        `}
      >
        {isTablet && collapsed.reading ? (
          <button
            type="button"
            aria-label={`Expand ${readingLabel}`}
            aria-expanded={false}
            title={`Expand ${readingLabel}`}
            onClick={() => togglePane("reading")}
            className="flex h-11 w-full shrink-0 items-center justify-center border-b border-[#E5E5EA] text-muted-foreground hover:bg-black/5 hover:text-foreground"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
        ) : (
          <div className="relative flex h-full min-h-0 flex-1 flex-col">
            {readingPane}
            {isTablet && (
              <button
                type="button"
                aria-label={`Collapse ${readingLabel}`}
                aria-expanded={true}
                title={`Collapse ${readingLabel}`}
                onClick={() => togglePane("reading")}
                className="absolute right-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-md border border-[#E5E5EA] bg-white/90 text-muted-foreground shadow-sm hover:bg-white hover:text-foreground"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
