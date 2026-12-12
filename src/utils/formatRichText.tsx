import React from 'react';

function isSafeHttpUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Safely renders multi-paragraph text with **bold** spans and validated http(s) links
 * using pure React nodes (never dangerouslySetInnerHTML).
 */
export function renderFormattedRichText(text: string): React.ReactNode {
  if (!text) return null;
  const paragraphs = text.split(/\n{2,}/);

  const renderInline = (line: string, lineKey: string) => {
    // Match **bold** or bare http(s):// URLs
    const tokenRegex = /(\*\*[^*]+\*\*|https?:\/\/[^\s<>"')\]]+)/g;
    const parts: React.ReactNode[] = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    let idx = 0;

    while ((match = tokenRegex.exec(line)) !== null) {
      if (match.index > lastIndex) {
        parts.push(line.slice(lastIndex, match.index));
      }
      const token = match[0];
      if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
        parts.push(
          <strong key={`${lineKey}-b-${idx++}`} className="font-bold text-[#101C36]">
            {token.slice(2, -2)}
          </strong>
        );
      } else {
        // Strip trailing sentence punctuation cleanly if not part of URL
        let candidate = token;
        let trailing = '';
        while (/[.,;:!?]$/.test(candidate)) {
          trailing = candidate.slice(-1) + trailing;
          candidate = candidate.slice(0, -1);
        }
        const safeUrl = isSafeHttpUrl(candidate);
        if (safeUrl) {
          parts.push(
            <a
              key={`${lineKey}-a-${idx++}`}
              href={safeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#2457D6] font-semibold underline hover:text-[#1D46B8] break-all"
            >
              {candidate}
            </a>
          );
          if (trailing) parts.push(trailing);
        } else {
          parts.push(token);
        }
      }
      lastIndex = match.index + token.length;
    }

    if (lastIndex < line.length) {
      parts.push(line.slice(lastIndex));
    }
    return parts;
  };

  return (
    <div className="space-y-2.5 leading-relaxed">
      {paragraphs.map((para, pIdx) => {
        const lines = para.split('\n');
        return (
          <p key={`p-${pIdx}`} className="text-xs sm:text-sm text-[#2D3B55] whitespace-pre-wrap">
            {lines.map((line, lIdx) => (
              <React.Fragment key={`l-${pIdx}-${lIdx}`}>
                {renderInline(line, `${pIdx}-${lIdx}`)}
                {lIdx < lines.length - 1 && <br />}
              </React.Fragment>
            ))}
          </p>
        );
      })}
    </div>
  );
}
