export {};

declare global {
  interface Window {
    renderEmail: (renderer: "cockpit" | "companion", body: string) => void;
  }
}
