type PhonePreviewProps = { src: string; alt: string };

// A 430 × 932 screen. The sample capture covers the content between
// the 56-point status area and the 32-point home indicator area.
export function PhonePreview({ src, alt }: PhonePreviewProps) {
  return (
    <svg className="lp-phone" role="img" aria-label={alt} viewBox="0 0 456 958" fill="currentColor">
      <rect width="456" height="958" rx="76" fill="var(--panel)" />
      <image x="13" y="69" width="430" height="844" href={src} />
      <rect x="6.5" y="6.5" width="443" height="945" rx="69.5" fill="none" stroke="currentColor" strokeWidth="13" />
      <rect x="165" y="26" width="126" height="36" rx="18" />
      <text x="89" y="51" fontSize="17" fontWeight="600" textAnchor="middle">10:50</text>
      <path d="M331 50v-5h3v5zm5 0v-8h3v8zm5 0V39h3v11zm5 0V36h3v14z" />
      <path d="M354 40a14 14 0 0 1 20 0l-2 2a11 11 0 0 0-16 0zm4 4a8.5 8.5 0 0 1 12 0l-2 2a6 6 0 0 0-8 0zm3.5 3.5a3.5 3.5 0 0 1 5 0L364 51z" />
      <rect x="379" y="37" width="24" height="12" rx="3" stroke="currentColor" fill="none" opacity=".55" />
      <rect x="381" y="39" width="19" height="8" rx="1.5" />
      <path d="M405 41q4 2 0 4z" />
      <rect x="154" y="929" width="148" height="5" rx="2.5" />
    </svg>
  );
}
