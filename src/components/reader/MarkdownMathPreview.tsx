'use client';

import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkMath from 'remark-math';
import 'katex/dist/katex.min.css';
import { cn } from '@/lib/utils';

interface MarkdownMathPreviewProps {
  markdown: string;
  className?: string;
}

export function MarkdownMathPreview({
  markdown,
  className,
}: MarkdownMathPreviewProps) {
  return (
    <div className={cn('lumina-markdown text-xs leading-relaxed', className)}>
      <ReactMarkdown
        remarkPlugins={[remarkMath]}
        rehypePlugins={[rehypeKatex]}
      >
        {markdown}
      </ReactMarkdown>
    </div>
  );
}
