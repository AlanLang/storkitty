import DOMPurify from "dompurify";
import { marked } from "marked";
import { useMemo } from "react";

export function MarkdownPreview({ source }: { source: string }) {
  const html = useMemo(() => {
    const raw = marked.parse(source || "", { async: false });
    return DOMPurify.sanitize(raw);
  }, [source]);

  return (
    <div
      className="prose dark:prose-invert max-w-none p-4"
      // biome-ignore lint/security/noDangerouslySetInnerHtml: sanitized with DOMPurify
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}