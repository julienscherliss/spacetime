import { useRef, useEffect, useState, useCallback, type ClipboardEventHandler } from 'react';
import { splitInlineLinks, inlineLinkLabel } from '@/lib/inlineLinks';
import { ExternalLink } from 'lucide-react';

interface DescriptionWithLinksProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  onPasteCapture?: ClipboardEventHandler<HTMLTextAreaElement>;
}

/**
 * Textarea that keeps URLs inline but renders a read-mode overlay
 * showing shortened, clickable links when not focused.
 */
export function DescriptionWithLinks({ value, onChange, placeholder, onPasteCapture }: DescriptionWithLinksProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [isFocused, setIsFocused] = useState(false);

  const autoResize = useCallback(() => {
    const el = textareaRef.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = el.scrollHeight + 'px';
    }
  }, []);

  useEffect(() => { autoResize(); }, [value, autoResize]);

  const renderSegments = () => splitInlineLinks(value).map((part, index) => part.href ? (
    <a key={index} href={part.href} target="_blank" rel="noopener noreferrer" title={part.href}
      onMouseDown={event => { event.preventDefault(); event.stopPropagation(); }}
      onClick={event => event.stopPropagation()} onDragStart={event => event.stopPropagation()}
      className="inline-flex items-center gap-0.5 px-1 py-0.5 text-primary/70 hover:text-primary underline underline-offset-2 [overflow-wrap:anywhere]">
      <ExternalLink size={10} strokeWidth={1.5} className="shrink-0 opacity-50" />
      {inlineLinkLabel(part.href)}
    </a>
  ) : <span key={index} className="whitespace-pre-wrap">{part.text}</span>);

  return (
    <div className="relative mb-2" data-description>
      {/* Read mode: shows shortened links */}
      {!isFocused && (
        <div
          onClick={() => {
            setIsFocused(true);
            setTimeout(() => textareaRef.current?.focus(), 0);
          }}
          className="w-full text-[13px] font-mono text-foreground/60 leading-relaxed cursor-text min-h-[2.6em]"
        >
          {value ? renderSegments() : <span className="text-[#c2c2c2]" data-placeholder>{placeholder}</span>}
        </div>
      )}

      {/* Edit mode: raw textarea */}
      <textarea
        ref={textareaRef}
        value={value}
        onPasteCapture={onPasteCapture}
        onChange={(e) => {
          onChange(e.target.value);
        }}
        onFocus={() => setIsFocused(true)}
        onBlur={() => setIsFocused(false)}
        placeholder={placeholder}
        rows={2}
        className={`w-full bg-transparent text-[13px] font-mono text-foreground/60 placeholder:text-[#c2c2c2] focus:outline-none resize-none leading-relaxed ${
          isFocused ? '' : 'absolute inset-0 opacity-0 pointer-events-none'
        }`}
      />
    </div>
  );
}
