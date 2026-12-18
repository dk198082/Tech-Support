const SDK_URL = 'https://appsforoffice.microsoft.com/lib/1/hosted/office.js';
let loading: Promise<void> | undefined;

/** The manifest opts into Office; ordinary browser/Preview frames never do. */
export function isOutlookEntry(search: string): boolean {
  return new URLSearchParams(search).get('host') === 'outlook';
}

export function loadOfficeRuntime(): Promise<void> {
  if (window.Office || !isOutlookEntry(window.location.search)) return Promise.resolve();
  return loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = SDK_URL;
    script.async = true;
    const fail = () => {
      window.clearTimeout(timer);
      script.remove();
      loading = undefined;
      reject(new Error('Microsoft Office could not load. Check your connection and retry inside Outlook.'));
    };
    const timer = window.setTimeout(fail, 12000);
    script.onload = () => {
      window.clearTimeout(timer);
      if (window.Office) resolve();
      else fail();
    };
    script.onerror = fail;
    document.head.appendChild(script);
  });
}
