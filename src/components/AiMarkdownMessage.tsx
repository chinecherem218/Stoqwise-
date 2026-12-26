import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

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

function CodeBlock({ language, code }: { language: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted environments
    }
  };

  return (
    <div className="my-2.5 rounded-xl overflow-hidden border border-[#1E2E52] bg-[#0B152A] text-slate-100">
      <div className="flex items-center justify-between px-3.5 py-1.5 bg-[#101C36] border-b border-white/10 text-[11px] text-slate-300">
        <span className="font-mono uppercase tracking-wide">{language || 'code'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md hover:bg-white/10 text-slate-200 cursor-pointer"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="p-3.5 overflow-x-auto text-xs leading-relaxed font-mono">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderInlineNodes(line: string, keyPrefix: string): React.ReactNode[] {
  const regex =
    /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\((https?:\/\/[^\s)]+)\)|\*[^*\n]+\*|https?:\/\/[^\s<>"')\]]+)/g;
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let i = 0;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(line.slice(lastIndex, match.index));
    }
    const token = match[0];

    if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
      nodes.push(
        <code
          key={`${keyPrefix}-c-${i++}`}
          className="px-1.5 py-0.5 rounded-md bg-[#EEF4FF] border border-[#DCE6FA] text-[#101C36] font-mono text-[0.88em]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
      nodes.push(
        <strong key={`${keyPrefix}-b-${i++}`} className="font-bold text-[#101C36]">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('[') && token.includes('](')) {
      const mdLinkMatch = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(token);
      if (mdLinkMatch) {
        const safeUrl = isSafeHttpUrl(mdLinkMatch[2]);
        if (safeUrl) {
          nodes.push(
            <a
              key={`${keyPrefix}-l-${i++}`}
              href={safeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#2457D6] font-semibold underline decoration-[#2457D6]/40 hover:decoration-[#2457D6] break-words"
            >
              {mdLinkMatch[1]}
            </a>
          );
        } else {
          nodes.push(mdLinkMatch[1]);
        }
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
      nodes.push(
        <em key={`${keyPrefix}-i-${i++}`} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    } else if (/^https?:\/\//i.test(token)) {
      let candidate = token;
      let trailing = '';
      while (/[.,;:!?]$/.test(candidate)) {
        trailing = candidate.slice(-1) + trailing;
        candidate = candidate.slice(0, -1);
      }
      const safeUrl = isSafeHttpUrl(candidate);
      if (safeUrl) {
        nodes.push(
          <a
            key={`${keyPrefix}-u-${i++}`}
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#2457D6] font-semibold underline decoration-[#2457D6]/40 hover:decoration-[#2457D6] break-all"
          >
            {candidate}
          </a>
        );
        if (trailing) nodes.push(trailing);
      } else {
        nodes.push(token);
      }
    } else {
      nodes.push(token);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < line.length) {
    nodes.push(line.slice(lastIndex));
  }

  return nodes;
}

function isTableSeparator(line: string): boolean {
  return /^\s*\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?\s*$/.test(line);
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

/**
 * Pure React safe Markdown renderer (zero dangerouslySetInnerHTML).
 * Supports headings, bold/italic, inline/fenced code, lists, tables, blockquotes, and safe http(s) links.
 */
export const AiMarkdownMessage: React.FC<{ content: string }> = ({ content }) => {
  if (!content) return null;

  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    const fenceMatch = /^```([A-Za-z0-9_+-]*)\s*$/.exec(line.trim());
    if (fenceMatch) {
      const lang = fenceMatch[1] || '';
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // skip closing fence
      blocks.push(<CodeBlock key={`cb-${i}`} language={lang} code={codeLines.join('\n')} />);
      continue;
    }

    // Blank line
    if (!line.trim()) {
      i++;
      continue;
    }

    // Horizontal rule
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      blocks.push(<hr key={`hr-${i}`} className="my-3 border-slate-200" />);
      i++;
      continue;
    }

    // Headings
    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const text = headingMatch[2];
      const cls =
        level === 1
          ? 'text-base sm:text-lg font-extrabold text-[#101C36] mt-3 mb-1.5'
          : level === 2
          ? 'text-sm sm:text-base font-bold text-[#101C36] mt-3 mb-1'
          : 'text-sm font-bold text-[#101C36] mt-2.5 mb-1';
      blocks.push(
        <div key={`h-${i}`} className={cls}>
          {renderInlineNodes(text, `h-${i}`)}
        </div>
      );
      i++;
      continue;
    }

    // Markdown Table
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      blocks.push(
        <div key={`tbl-${i}`} className="my-2.5 overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead className="bg-[#EEF4FF] border-b border-slate-200">
              <tr>
                {headers.map((h, idx) => (
                  <th key={idx} className="px-3 py-2 font-bold text-[#101C36] whitespace-nowrap">
                    {renderInlineNodes(h, `th-${i}-${idx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {rows.map((row, rIdx) => (
                <tr key={rIdx}>
                  {headers.map((_, cIdx) => (
                    <td key={cIdx} className="px-3 py-2 text-[#2D3B55] align-top">
                      {renderInlineNodes(row[cIdx] || '', `td-${i}-${rIdx}-${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Blockquote
    if (line.trim().startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push(
        <blockquote
          key={`bq-${i}`}
          className="my-2 pl-3.5 border-l-3 border-[#2457D6] bg-[#F8FAFF] py-2 pr-3 rounded-r-lg text-xs sm:text-sm text-[#2D3B55]"
        >
          {quoteLines.map((ql, idx) => (
            <React.Fragment key={idx}>
              {renderInlineNodes(ql, `bq-${i}-${idx}`)}
              {idx < quoteLines.length - 1 && <br />}
            </React.Fragment>
          ))}
        </blockquote>
      );
      continue;
    }

    // Unordered list
    if (/^\s*[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, ''));
        i++;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="my-2 space-y-1 pl-5 list-disc text-xs sm:text-sm text-[#2D3B55]">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInlineNodes(item, `ul-${i}-${idx}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ''));
        i++;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="my-2 space-y-1 pl-5 list-decimal text-xs sm:text-sm text-[#2D3B55]">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInlineNodes(item, `ol-${i}-${idx}`)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Normal paragraph
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('```') &&
      !/^(#{1,4})\s+/.test(lines[i]) &&
      !lines[i].trim().startsWith('>') &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i]) &&
      !/^\s*([-*_])\1{2,}\s*$/.test(lines[i]) &&
      !(lines[i].includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
    ) {
      paraLines.push(lines[i]);
      i++;
    }

    blocks.push(
      <p key={`p-${i}`} className="text-xs sm:text-sm text-[#2D3B55] leading-relaxed whitespace-pre-wrap">
        {paraLines.map((pl, idx) => (
          <React.Fragment key={idx}>
            {renderInlineNodes(pl, `p-${i}-${idx}`)}
            {idx < paraLines.length - 1 && <br />}
          </React.Fragment>
        ))}
      </p>
    );
  }

  return <div className="space-y-2 break-words">{blocks}</div>;
};
