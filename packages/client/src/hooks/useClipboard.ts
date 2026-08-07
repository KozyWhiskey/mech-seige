import { useCallback, useState } from 'react';

/** Copy-to-clipboard with a short "Copied" acknowledgement, and a manual fallback. */
export function useClipboard(resetMs = 1600): [boolean, (text: string) => Promise<boolean>] {
  const [copied, setCopied] = useState(false);

  const copy = useCallback(
    async (text: string) => {
      let ok = false;
      try {
        await navigator.clipboard.writeText(text);
        ok = true;
      } catch {
        // Clipboard API is blocked outside secure contexts; fall back to a
        // hidden textarea so the code is still copyable on a LAN dev host.
        try {
          const el = document.createElement('textarea');
          el.value = text;
          el.setAttribute('readonly', '');
          el.style.position = 'fixed';
          el.style.opacity = '0';
          document.body.appendChild(el);
          el.select();
          ok = document.execCommand('copy');
          document.body.removeChild(el);
        } catch {
          ok = false;
        }
      }
      if (ok) {
        setCopied(true);
        window.setTimeout(() => setCopied(false), resetMs);
      }
      return ok;
    },
    [resetMs],
  );

  return [copied, copy];
}
