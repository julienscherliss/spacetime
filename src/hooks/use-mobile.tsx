import * as React from "react";

const MOBILE_BREAKPOINT = 768;
const DESKTOP_QUERY = `(min-width: ${MOBILE_BREAKPOINT}px)`;
const MOBILE_QUERY = `(max-width: ${MOBILE_BREAKPOINT - 0.02}px)`;

function readIsMobile() {
  if (typeof window === 'undefined') return false;
  const desktop = window.matchMedia(DESKTOP_QUERY).matches;
  const mobile = window.matchMedia(MOBILE_QUERY).matches;
  // In real browsers these are exact complements matching CSS @media(min-width:768px).
  // In test environments where matchMedia is stubbed to false, fall back to innerWidth.
  if (desktop !== mobile) return mobile;
  return window.innerWidth < MOBILE_BREAKPOINT;
}

export function useIsMobile() {
  const [isMobile, setIsMobile] = React.useState<boolean>(readIsMobile);

  React.useEffect(() => {
    const desktopMql = window.matchMedia(DESKTOP_QUERY);
    const mobileMql = window.matchMedia(MOBILE_QUERY);
    const onChange = () => setIsMobile(readIsMobile());
    desktopMql.addEventListener("change", onChange);
    mobileMql.addEventListener("change", onChange);
    window.addEventListener("resize", onChange);
    onChange();
    return () => {
      desktopMql.removeEventListener("change", onChange);
      mobileMql.removeEventListener("change", onChange);
      window.removeEventListener("resize", onChange);
    };
  }, []);

  return isMobile;
}
