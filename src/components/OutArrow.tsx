/**
 * The small "goes somewhere" arrow after a link or label ("View all ↗").
 *
 * Drawn as an SVG on purpose: the text character ↗ turns into a blue emoji
 * on iPhones and some Android phones. This one follows the text's size and
 * colour everywhere. src/test/noEmojiGlyphs.test.ts keeps the character out.
 */
export function OutArrow({ className = '' }: { className?: string }) {
  return (
    <svg className={`out-arrow ${className}`.trim()} viewBox="0 0 12 12" width="0.78em" height="0.78em" aria-hidden="true" focusable="false"
      fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round"
      style={{ display: 'inline-block', verticalAlign: '0.05em', marginLeft: '0.12em', flex: 'none' }}>
      <path d="M3.5 8.5 8.5 3.5M4.5 3.5h4v4" />
    </svg>
  );
}
