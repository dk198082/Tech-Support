import { useLayoutEffect, useState, type RefObject, type CSSProperties } from "react";

/** Keep portaled case pickers reachable inside an Outlook iframe or desktop window. */
export function useAnchoredPicker(
  open: boolean,
  trigger: RefObject<HTMLButtonElement | null>,
  panel: RefObject<HTMLDivElement | null>,
  preferredWidth: number,
  close: () => void,
): CSSProperties {
  const [style, setStyle] = useState<CSSProperties>({});
  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      if (!trigger.current || !panel.current) return;
      const viewport = window.visualViewport;
      const leftEdge = viewport?.offsetLeft ?? 0;
      const topEdge = viewport?.offsetTop ?? 0;
      const width = viewport?.width ?? window.innerWidth;
      const height = viewport?.height ?? window.innerHeight;
      const gap = 8;
      const availableHeight = Math.max(0, height - gap * 2);
      const panelWidth = Math.max(0, Math.min(preferredWidth, width - gap * 2));
      const bounds = trigger.current.getBoundingClientRect();
      const panelHeight = Math.min(panel.current.scrollHeight, availableHeight);
      setStyle({
        width: panelWidth,
        maxHeight: availableHeight,
        left: Math.max(leftEdge + gap, Math.min(bounds.left, leftEdge + width - panelWidth - gap)),
        top: Math.max(topEdge + gap, Math.min(bounds.bottom + gap, topEdge + height - panelHeight - gap)),
      });
    };
    const onScroll = (event: Event) => {
      // Scrolling the popup itself must not reposition it or interrupt selection.
      if (event.target instanceof Node && panel.current?.contains(event.target)) return;
      update();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      close();
      trigger.current?.focus();
    };
    update();
    panel.current?.querySelector<HTMLInputElement>("input")?.focus({ preventScroll: true });
    const observer = new ResizeObserver(update);
    if (panel.current) observer.observe(panel.current);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", onScroll, true);
    window.visualViewport?.addEventListener("resize", update);
    window.visualViewport?.addEventListener("scroll", update);
    document.addEventListener("keydown", onKey);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", onScroll, true);
      window.visualViewport?.removeEventListener("resize", update);
      window.visualViewport?.removeEventListener("scroll", update);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, trigger, panel, preferredWidth, close]);
  return style;
}
